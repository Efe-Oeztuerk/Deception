// Spielablauf einer Runde: Phasen, Rollen, Aufgaben, Sabotagen, Abstimmung, Siegbedingungen.
// Alles, was entscheidet, passiert hier auf dem Server.

import { MIN_PLAYERS_TO_START, PLAYER_COLORS } from '../shared/constants';
import {
  ALARM_RANGE, BELL_LOCK_AFTER_MEETING, BELL_POS, BELL_RANGE, BREAK_TIME, DEFAULT_SETTINGS, DOOR_RANGE, DOORS,
  HUNTER_TIME, INSPECT_RANGE, KILL_RANGE, MEETING_PHASES, ROLES, VANISH_COOLDOWN, VANISH_TIME, autoWolfCount,
  countsTasks, isWolf, killsPerNight, meetingSeat, sanitizeSettings, type GameSettings, type OptionalRole,
  type Phase, type Role,
} from '../shared/game';
import { spawnPoint } from '../shared/map';
import {
  FLAG_GHOST, FLAG_WOLF, type ActionMsg, type Body, type ChatMsg, type GameEvent, type GameOverMsg,
  type PrivateState, type PublicState, type SabotageState, type SnapEntry,
} from '../shared/protocol';
import {
  REPAIR_RANGE, SABOTAGES, SABOTAGE_COOLDOWN, SABOTAGE_FIRST_DELAY, TASKS, TASK_RANGE, assignTasks, type SabotageId,
} from '../shared/tasks';
import type { Player, Room } from './rooms';
import { tickBots } from './bots';

export interface Outbox {
  room(event: string, data: unknown): void;
  player(id: string, event: string, data: unknown): void;
}

const IN_ROUND: Phase[] = ['reveal', 'day', 'dusk', 'night', 'morning', 'discussion', 'voting', 'result'];

interface ActiveSabotage {
  id: SabotageId;
  endsAt: number | null;
  repaired: Set<number>;
  holders: Map<number, { playerId: string; since: number }>;
}

export class Game {
  phase: Phase = 'lobby';
  endsAt = 0;
  round = 0;
  settings: GameSettings = structuredClone(DEFAULT_SETTINGS);
  bodies: Body[] = [];
  private bodyKiller = new Map<string, string>();
  nightDeaths: string[] = [];
  meeting: PublicState['meeting'];
  votes = new Map<string, string>();
  result: PublicState['result'];
  guarded = new Set<string>();
  killsLeft = 0;
  lastMeetingEnd = 0;
  sabotage: ActiveSabotage | null = null;
  sabotageReadyAt = 0;
  private sabotageMult = 1;
  private taskTotal = 0;
  private dayRemainder = 0;
  private lastTick = Date.now();
  private dirty = false;

  constructor(readonly room: Room, private out: Outbox, readonly testMode = false) {}

  get inRound() { return IN_ROUND.includes(this.phase); }
  get isMeeting() { return MEETING_PHASES.includes(this.phase); }
  private now() { return Date.now(); }
  players() { return [...this.room.players.values()]; }
  alivePlayers() { return this.players().filter((p) => p.alive); }
  private secs(n: number) { return this.testMode ? Math.min(n, 2) : n; }

  // ---------- Zustand senden ----------
  taskProgress(): number {
    if (!this.taskTotal) return 0;
    let done = 0;
    for (const p of this.players()) {
      if (!countsTasks(p.role)) continue;
      for (const t of p.tasks) done += Math.min(t.step, TASKS.find((d) => d.id === t.id)?.steps.length ?? 0);
    }
    return Math.min(1, done / this.taskTotal);
  }

  private sabotageState(): SabotageState | null {
    const s = this.sabotage;
    if (!s) return null;
    return { id: s.id, endsAt: s.endsAt, repaired: [...s.repaired], held: [...s.holders.keys()] };
  }

  publicState(): PublicState {
    const bells: Record<string, number> = {};
    for (const p of this.players()) bells[p.id] = p.bellsLeft;
    return {
      phase: this.phase, endsAt: this.endsAt, round: this.round,
      alive: this.alivePlayers().map((p) => p.id),
      settings: this.settings,
      meeting: this.isMeeting || this.phase === 'morning' ? this.meeting : undefined,
      voted: this.phase === 'voting' ? [...this.votes.keys()] : undefined,
      result: this.phase === 'result' ? this.result : undefined,
      bellsLeft: bells,
      taskProgress: this.taskProgress(),
      sabotage: this.sabotageState(),
    };
  }

  privateState(p: Player): PrivateState {
    const wolf = isWolf(p.role);
    return {
      role: p.role, team: p.role ? ROLES[p.role].team : null,
      wolves: wolf ? this.players().filter((o) => isWolf(o.role)).map((o) => o.id) : [],
      alive: p.alive, home: p.home, abilityUsed: p.abilityUsed, lastGuarded: p.lastGuarded,
      killReadyAt: p.killReadyAt, killsLeft: wolf ? this.killsLeft : 0,
      tasks: p.tasks, fakeTasks: !countsTasks(p.role),
      sabotageReadyAt: wolf ? this.sabotageReadyAt : 0,
      charges: p.charges, hunterUntil: p.hunterUntil, vanishedUntil: p.vanishedUntil, vanishReadyAt: p.vanishReadyAt,
      protectedTonight: p.protectedTonight, inspected: p.inspected,
    };
  }

  broadcast() {
    this.dirty = false;
    this.out.room('state', this.publicState());
    for (const p of this.players()) if (!p.isBot) this.out.player(p.id, 'you', this.privateState(p));
  }

  private event(p: Player, kind: GameEvent['kind'], text: string, x?: number, z?: number) {
    if (!p.isBot) this.out.player(p.id, 'event', { kind, text, x, z } satisfies GameEvent);
  }
  private system(text: string) {
    const m: ChatMsg = { id: 'system', name: 'Dorf', colorId: -1, text, t: this.now(), system: true };
    this.out.room('chat', m);
  }
  private teleport(p: Player, x: number, z: number, yaw: number) {
    p.x = x; p.z = z; p.yaw = yaw; p.lastInputAt = this.now();
    this.out.player(p.id, 'teleport', { x, z, yaw });
  }

  // ---------- Lobby ----------
  updateSettings(by: Player, patch: unknown) {
    if (this.phase !== 'lobby' || by.id !== this.room.hostId) return;
    this.settings = sanitizeSettings(this.settings, patch, this.testMode);
    this.broadcast();
  }

  /** Verteilt Rollen passend zur Spielerzahl. */
  dealRoles(n: number): Role[] {
    const r = this.settings.roles;
    const maxWolves = Math.max(1, Math.floor((n - 1) / 2));
    const wolfCount = Math.min(maxWolves, this.settings.wolves || autoWolfCount(n));
    const special = (['alpha', 'shadow', 'saboteur'] as OptionalRole[]).filter((k) => r[k]) as Role[];
    const roles: Role[] = [];
    for (let i = 0; i < wolfCount; i++) roles.push(special[i] ?? 'wolf');
    // mindestens ein normaler Dorfbewohner bleibt übrig
    const slots = n - wolfCount - 1;
    const vq = (['seer', 'guardian', 'detective', 'witch', 'hunter', 'nightwatch'] as OptionalRole[]).filter((k) => r[k]) as Role[];
    const nq = n >= 8 ? ((['jester', 'survivor'] as OptionalRole[]).filter((k) => r[k]) as Role[]) : [];
    const extras: Role[] = [];
    while (extras.length < slots && (vq.length || nq.length)) {
      if (vq.length) extras.push(vq.shift()!);
      if (extras.length < slots && vq.length) extras.push(vq.shift()!);
      if (extras.length < slots && nq.length) extras.push(nq.shift()!);
    }
    roles.push(...extras);
    while (roles.length < n) roles.push('villager');
    return roles;
  }

  start(by: Player): string | null {
    if (by.id !== this.room.hostId) return 'Nur der Host kann die Runde starten.';
    if (this.phase !== 'lobby') return 'Die Runde läuft bereits.';
    const players = this.players().filter((p) => p.disconnectedAt === null);
    const min = this.testMode ? 3 : MIN_PLAYERS_TO_START;
    if (players.length < min) return `Mindestens ${min} Spieler nötig (Bots zählen mit).`;

    const roles = this.dealRoles(players.length).sort(() => Math.random() - 0.5);
    players.forEach((p, i) => {
      p.role = roles[i];
      p.alive = true; p.home = false; p.abilityUsed = false; p.lastGuarded = null;
      p.killReadyAt = 0; p.bellsLeft = 1; p.breaking = null; p.frozen = false;
      p.tasks = assignTasks(Math.random, this.settings.tasksPerPlayer).map((id) => ({ id, step: 0 }));
      p.taskActive = null; p.repairing = null;
      p.hunterUntil = 0; p.vanishedUntil = 0; p.vanishReadyAt = 0; p.protectedTonight = false; p.inspected = [];
      p.charges = p.role === 'witch' ? { heal: 1, poison: 1 } : p.role === 'alpha' ? { bite: 1 } : p.role === 'survivor' ? { vest: 2 } : {};
      const s = spawnPoint(p.houseId);
      this.teleport(p, s.x, s.z, s.yaw);
    });
    this.taskTotal = this.recountTasks();
    this.bodies = [];
    this.bodyKiller.clear();
    this.out.room('bodies', this.bodies);
    this.sabotage = null;
    this.sabotageReadyAt = 0;
    this.round = 1;
    this.lastMeetingEnd = 0;
    const wc = roles.filter((r) => isWolf(r)).length;
    this.system(`Die Runde beginnt! ${wc} ${wc === 1 ? 'Wolf versteckt' : 'Wölfe verstecken'} sich unter euch.`);
    this.setPhase('reveal', this.secs(8));
    return null;
  }

  private recountTasks(): number {
    let total = 0;
    for (const p of this.players()) if (countsTasks(p.role)) for (const t of p.tasks) total += TASKS.find((d) => d.id === t.id)!.steps.length;
    return total;
  }

  // ---------- Phasen ----------
  private setPhase(phase: Phase, seconds: number) {
    this.phase = phase;
    this.endsAt = this.now() + seconds * 1000;
    this.broadcast();
  }

  tick() {
    const now = this.now();
    const dt = Math.min(0.2, (now - this.lastTick) / 1000);
    this.lastTick = now;
    tickBots(this, dt, now);
    if (this.phase === 'night') this.tickBreaking(now);
    if (this.sabotage) this.tickSabotage(now);
    this.tickHunters(now);
    if (this.phase !== 'lobby' && now >= this.endsAt) this.advance();
    if (this.dirty) this.broadcast();
  }

  private advance() {
    const s = this.settings;
    switch (this.phase) {
      case 'reveal':
        this.startDay(s.dayTime);
        this.system('Der Tag beginnt. Erledigt eure Aufgaben – und beobachtet einander.');
        break;
      case 'day':
        this.endSabotage(false);
        for (const p of this.players()) { p.taskActive = null; p.repairing = null; }
        this.setPhase('dusk', this.secs(s.duskTime));
        this.system('Die Sonne geht unter. Geht nach Hause! (E an deiner Haustür)');
        break;
      case 'dusk':
        this.bodies = [];
        this.out.room('bodies', this.bodies);
        this.enterNight();
        break;
      case 'night':
        this.enterMorning();
        break;
      case 'morning':
        this.setPhase('discussion', this.secs(s.discussTime));
        break;
      case 'discussion':
        this.votes.clear();
        for (const p of this.players()) if (p.bot) p.bot.voteAt = this.now() + Math.random() * this.secs(s.voteTime) * 700;
        this.setPhase('voting', this.secs(s.voteTime));
        break;
      case 'voting':
        this.resolveVotes();
        break;
      case 'result':
        this.endMeeting();
        break;
      case 'gameover':
        this.resetToLobby();
        break;
      default:
        break;
    }
  }

  private startDay(seconds: number) {
    this.sabotageReadyAt = Math.max(this.sabotageReadyAt, this.now() + (this.testMode ? 0 : SABOTAGE_FIRST_DELAY * 1000));
    this.setPhase('day', this.secs(seconds));
  }

  private enterNight() {
    const now = this.now();
    this.killsLeft = killsPerNight(this.alivePlayers().length);
    this.guarded.clear();
    this.nightDeaths = [];
    for (const p of this.players()) {
      p.abilityUsed = false;
      p.breaking = null;
      p.protectedTonight = false;
      p.taskActive = null;
      if (isWolf(p.role)) p.killReadyAt = now + (this.testMode ? 0 : 10_000);
    }
    const outside = this.alivePlayers().filter((p) => !p.home && !isWolf(p.role) && p.role !== 'nightwatch').length;
    this.setPhase('night', this.secs(this.settings.nightTime));
    this.system(outside ? 'Die Nacht bricht herein. Nicht alle sind zu Hause …' : 'Die Nacht bricht herein. Das Dorf schläft.');
  }

  private enterMorning() {
    for (const p of this.players()) { p.home = false; p.frozen = false; p.breaking = null; p.protectedTonight = false; }
    this.meeting = { reason: 'morning', deaths: [...this.nightDeaths] };
    const names = this.nightDeaths.map((id) => this.room.players.get(id)?.name).filter(Boolean);
    this.system(names.length ? `Am Morgen findet das Dorf: ${names.join(', ')}. Tot.` : 'Am Morgen sind alle noch am Leben.');
    for (const p of this.players()) {
      if (p.charges.bitten) {
        delete p.charges.bitten;
        this.event(p, 'warn', 'Du wurdest in der Nacht gebissen … Du bist jetzt ein WOLF. Dein Rudel kennt dich.');
      }
    }
    if (this.checkWin()) return;
    this.seatEveryone();
    this.setPhase('morning', this.secs(6));
  }

  private seatEveryone() {
    const alive = this.alivePlayers();
    alive.forEach((p, i) => {
      const seat = meetingSeat(i, alive.length);
      p.frozen = true;
      p.home = false;
      p.taskActive = null;
      p.repairing = null;
      p.vanishedUntil = 0;
      this.teleport(p, seat.x, seat.z, seat.yaw);
    });
  }

  private startMeeting(reason: 'bell', caller: Player) {
    this.meeting = { reason, caller: caller.id, deaths: [] };
    this.endSabotage(false);
    this.seatEveryone();
    this.system(`${caller.name} läutet die Glocke! Alle zum Brunnen.`);
    this.setPhase('discussion', this.secs(this.settings.discussTime));
  }

  vote(p: Player, target: unknown) {
    if (this.phase !== 'voting' || !p.alive || typeof target !== 'string') return;
    if (target !== 'skip') {
      const t = this.room.players.get(target);
      if (!t || !t.alive) return;
    }
    this.votes.set(p.id, target);
    this.dirty = true;
    if (this.alivePlayers().every((pl) => this.votes.has(pl.id) || pl.disconnectedAt !== null)) {
      this.endsAt = Math.min(this.endsAt, this.now() + 1500);
    }
  }

  private resolveVotes() {
    const tally: Record<string, number> = {};
    let skip = 0;
    for (const [voter, target] of this.votes) {
      if (!this.room.players.get(voter)?.alive) continue;
      if (target === 'skip') skip++;
      else tally[target] = (tally[target] ?? 0) + 1;
    }
    let top: string | null = null, topCount = 0, tie = false;
    for (const [id, n] of Object.entries(tally)) {
      if (n > topCount) { top = id; topCount = n; tie = false; }
      else if (n === topCount) tie = true;
    }
    let exiled: string | null = null;
    if (top && !tie && topCount > skip) exiled = top;
    const ex = exiled ? this.room.players.get(exiled) : undefined;
    tally.skip = skip;
    this.result = {
      exiled,
      role: ex && this.settings.revealOnExile ? ex.role ?? undefined : undefined,
      tally,
      votes: this.settings.anonymousVotes ? undefined : Object.fromEntries(this.votes),
    };
    if (ex) {
      ex.alive = false;
      ex.frozen = false;
      const roleText = this.settings.revealOnExile && ex.role
        ? ` – ${isWolf(ex.role) ? `ein Wolf (${ROLES[ex.role].name})!` : `kein Wolf (${ROLES[ex.role].name}).`}` : '.';
      this.system(`${ex.name} wird aus dem Dorf verbannt${roleText}`);
      this.event(ex, 'warn', 'Du wurdest verbannt. Als Geist kannst du weiter zuschauen und Aufgaben erledigen.');
      if (ex.role === 'jester') {
        this.endGame('jester', `${ex.name} war der Narr – und wollte genau das!`);
        return;
      }
      this.onDeath(ex);
    } else {
      this.system(tie ? 'Gleichstand – niemand wird verbannt.' : 'Niemand wird verbannt.');
    }
    this.setPhase('result', this.secs(8));
  }

  private endMeeting() {
    for (const p of this.players()) p.frozen = false;
    this.lastMeetingEnd = this.now();
    if (this.checkWin()) return;
    if (this.meeting?.reason === 'morning') {
      this.round++;
      this.startDay(this.settings.dayTime);
      this.system(`Tag ${this.round}. Weiter geht's.`);
    } else {
      this.startDay(Math.max(30, this.dayRemainder));
    }
  }

  checkWin(): boolean {
    if (!this.inRound) return false;
    const alive = this.alivePlayers();
    const wolves = alive.filter((p) => isWolf(p.role)).length;
    const others = alive.length - wolves;
    if (wolves === 0) { this.endGame('village', 'Alle Wölfe wurden gefunden.'); return true; }
    if (wolves >= others) { this.endGame('wolves', 'Die Wölfe sind so viele wie der Rest des Dorfes.'); return true; }
    if (this.settings.taskWin && this.taskTotal > 0 && this.taskProgress() >= 1) {
      this.endGame('village', 'Alle Aufgaben sind erledigt – das Leuchtfeuer-Ritual schützt das Dorf.');
      return true;
    }
    return false;
  }

  private endGame(winner: GameOverMsg['winner'], reason: string) {
    for (const p of this.players()) { p.frozen = false; p.home = false; p.breaking = null; p.taskActive = null; p.hunterUntil = 0; }
    this.sabotage = null;
    const extra = this.players().filter((p) => p.role === 'survivor' && p.alive).map((p) => p.id);
    const msg: GameOverMsg = {
      winner, reason, extraWinners: extra,
      roles: this.players().filter((p) => p.role).map((p) => ({ id: p.id, name: p.name, colorId: p.colorId, role: p.role!, alive: p.alive })),
    };
    const head = winner === 'village' ? 'Das Dorf gewinnt!' : winner === 'wolves' ? 'Die Wölfe gewinnen!' : 'Der Narr gewinnt!';
    this.system(`${head} ${reason}`);
    this.setPhase('gameover', this.secs(16));
    this.out.room('gameover', msg);
  }

  resetToLobby() {
    for (const p of this.players()) {
      p.role = null; p.alive = true; p.home = false; p.frozen = false; p.breaking = null;
      p.abilityUsed = false; p.bellsLeft = 1; p.tasks = []; p.taskActive = null; p.charges = {};
      p.hunterUntil = 0; p.vanishedUntil = 0; p.repairing = null; p.protectedTonight = false;
      const s = spawnPoint(p.houseId);
      this.teleport(p, s.x, s.z, s.yaw);
    }
    this.bodies = [];
    this.out.room('bodies', this.bodies);
    this.sabotage = null;
    this.round = 0;
    this.phase = 'lobby';
    this.endsAt = 0;
    this.broadcast();
  }

  onPlayerRemoved() {
    if (this.inRound) this.taskTotal = this.recountTasks();
    if (this.inRound) this.checkWin();
    if (this.inRound) this.broadcast();
  }

  // ---------- Aktionen ----------
  action(p: Player, a: ActionMsg) {
    if (!a || typeof a !== 'object') return;
    const now = this.now();
    switch (a.type) {
      case 'bell': return this.actBell(p, now);
      case 'home': return this.actHome(p);
      case 'leaveHome': return this.actLeaveHome(p);
      case 'kill': return this.actKill(p, a.target, now, false);
      case 'bite': return this.actKill(p, a.target, now, true);
      case 'break': return this.actBreak(p, a.houseId, now);
      case 'seer': return this.actSeer(p, a.target);
      case 'guard': return this.actGuard(p, a.target);
      case 'heal': return this.actHeal(p, a.target);
      case 'poison': return this.actPoison(p, a.target);
      case 'shoot': return this.actShoot(p, a.target, now);
      case 'inspect': return this.actInspect(p, a.body);
      case 'alarm': return this.actAlarm(p);
      case 'vanish': return this.actVanish(p, now);
      case 'vest': return this.actVest(p);
      case 'taskStart': return this.actTaskStart(p, a.task, now);
      case 'taskDone': return this.actTaskDone(p, a.task, now);
      case 'sabotage': return this.actSabotage(p, a.id, now);
      case 'repair': return this.actRepair(p, a.station, a.holding, now);
    }
  }

  private actBell(p: Player, now: number) {
    if (this.phase !== 'day' || !p.alive) return;
    if (dist(p, BELL_POS) > BELL_RANGE) return this.event(p, 'warn', 'Du bist zu weit von der Glocke entfernt.');
    if (p.bellsLeft <= 0) return this.event(p, 'warn', 'Du hast deine Glocke in dieser Runde schon geläutet.');
    if (this.sabotage?.id === 'bell') return this.event(p, 'warn', 'Die Glocke ist sabotiert!');
    if (this.sabotage?.id === 'poison') return this.event(p, 'warn', 'Erst den Brunnen retten!');
    if (this.lastMeetingEnd && now - this.lastMeetingEnd < BELL_LOCK_AFTER_MEETING * 1000) {
      return this.event(p, 'warn', 'Die Glocke ist noch gesperrt – kurz nach einem Meeting.');
    }
    p.bellsLeft--;
    this.dayRemainder = Math.max(0, (this.endsAt - now) / 1000);
    this.startMeeting('bell', p);
  }

  private actHome(p: Player) {
    if ((this.phase !== 'dusk' && this.phase !== 'night') || !p.alive || p.home) return;
    const door = DOORS[p.houseId];
    if (!door || dist(p, door) > DOOR_RANGE) return this.event(p, 'warn', `Das ist nicht deine Tür. Dein Haus ist Nr. ${p.houseId + 1}.`);
    if (isWolf(p.role) && this.phase === 'night') return this.event(p, 'warn', 'Wölfe jagen nachts – zurück ins Haus geht es erst am Morgen.');
    p.home = true;
    p.frozen = true;
    p.breaking = null;
    p.taskActive = null;
    this.teleport(p, door.x, door.z, p.yaw);
    this.dirty = true;
  }

  private actLeaveHome(p: Player) {
    if (!p.home || this.isMeeting) return;
    p.home = false;
    p.frozen = false;
    this.dirty = true;
  }

  private wolfReady(p: Player, now: number): boolean {
    if (this.killsLeft <= 0) { this.event(p, 'warn', 'Das Rudel hat heute Nacht schon genug gejagt.'); return false; }
    if (now < p.killReadyAt) { this.event(p, 'warn', `Noch ${Math.ceil((p.killReadyAt - now) / 1000)} s bis zum nächsten Angriff.`); return false; }
    return true;
  }

  private actKill(p: Player, targetId: unknown, now: number, bite: boolean) {
    if (this.phase !== 'night' || !isWolf(p.role) || !p.alive || p.home) return;
    if (bite && (p.role !== 'alpha' || !p.charges.bite)) return;
    const t = typeof targetId === 'string' ? this.room.players.get(targetId) : undefined;
    if (!t || !t.alive || isWolf(t.role) || t.home || t.disconnectedAt !== null) return;
    if (dist(p, t) > KILL_RANGE + 0.6) return this.event(p, 'warn', 'Zu weit weg.');
    if (!this.wolfReady(p, now)) return;
    this.killsLeft--;
    this.setWolfCooldown(now);
    if (bite) p.charges.bite = 0;
    if (this.isProtected(t, false)) return this.blocked(p, t);
    if (bite) {
      t.role = 'wolf';
      t.charges = { bitten: 1 };
      this.taskTotal = this.recountTasks();
      this.event(p, 'good', `${t.name} ist gebissen – ab morgen gehört er zum Rudel.`);
      this.dirty = true;
      return;
    }
    this.kill(t, t.x, t.z, p.id);
    if (!this.checkWin()) this.dirty = true;
  }

  private setWolfCooldown(now: number) {
    for (const w of this.players()) {
      if (!isWolf(w.role)) continue;
      const mult = w.role === 'saboteur' ? 2 : 1;
      w.killReadyAt = now + this.settings.killCooldown * 1000 * mult;
    }
  }

  private isProtected(t: Player, atHome: boolean): boolean {
    if (t.protectedTonight) return true;
    return atHome && this.guarded.has(t.id);
  }

  private blocked(wolf: Player, t: Player) {
    this.event(wolf, 'warn', `${t.name} war geschützt – der Angriff ist gescheitert!`);
    this.event(t, 'good', 'Du wurdest angegriffen … aber etwas hat dich beschützt!');
    this.dirty = true;
  }

  private actBreak(p: Player, houseId: unknown, now: number) {
    if (this.phase !== 'night' || !isWolf(p.role) || !p.alive || p.home || p.breaking) return;
    if (typeof houseId !== 'number') return;
    const door = DOORS[houseId];
    if (!door || dist(p, door) > DOOR_RANGE + 0.6) return;
    if (!this.wolfReady(p, now)) return;
    p.breaking = { houseId, until: now + BREAK_TIME * 1000 };
    this.noise(door.x, door.z, `Lautes Krachen bei Haus ${houseId + 1}!`);
    this.event(p, 'info', 'Du brichst die Tür auf … bleib in der Nähe.');
  }

  private tickBreaking(now: number) {
    for (const p of this.players()) {
      if (!p.breaking) continue;
      const door = DOORS[p.breaking.houseId];
      if (!p.alive || dist(p, door) > DOOR_RANGE + 1.2) {
        p.breaking = null;
        this.event(p, 'warn', 'Du hast dich zu weit von der Tür entfernt.');
        continue;
      }
      if (now < p.breaking.until) continue;
      const houseId = p.breaking.houseId;
      p.breaking = null;
      const occupant = this.players().find((o) => o.houseId === houseId && o.alive && o.home);
      if (!occupant) { this.event(p, 'info', 'Niemand zu Hause.'); continue; }
      if (this.killsLeft <= 0) continue;
      if (this.isProtected(occupant, true)) {
        p.killReadyAt = now + this.settings.killCooldown * 500;
        if (this.guarded.has(occupant.id)) {
          this.event(p, 'warn', 'Die Tür ist verbarrikadiert!');
          this.event(occupant, 'good', 'Etwas hat an deiner Tür gekratzt … aber die Barrikade hat gehalten.');
        } else this.blocked(p, occupant);
        continue;
      }
      this.killsLeft--;
      this.setWolfCooldown(now);
      this.kill(occupant, door.x, door.z, p.id);
      if (!this.checkWin()) this.dirty = true;
    }
  }

  /** Tötet einen Spieler (Wolf, Gift, Jäger). Prüft keinen Sieg. */
  private kill(t: Player, x: number, z: number, killerId: string) {
    t.alive = false; t.home = false; t.frozen = false; t.breaking = null; t.taskActive = null;
    this.bodies.push({ id: t.id, x, z, colorId: t.colorId, yaw: Math.random() * Math.PI * 2 });
    this.bodyKiller.set(t.id, killerId);
    if (this.phase === 'night') this.nightDeaths.push(t.id);
    this.out.room('bodies', this.bodies);
    this.event(t, 'warn', 'Du bist gestorben. Als Geist kannst du weiter Aufgaben erledigen.');
    this.noise(x, z, 'Ein Schrei hallt durch das Dorf!');
    this.onDeath(t);
  }

  private onDeath(t: Player) {
    if (t.role === 'hunter') {
      t.hunterUntil = this.now() + HUNTER_TIME * 1000;
      this.event(t, 'warn', 'Du bist gefallen – aber du hast noch einen Schuss! Wähle in 15 s dein Ziel.');
    }
    this.dirty = true;
  }

  private tickHunters(now: number) {
    for (const p of this.players()) {
      if (p.hunterUntil && now > p.hunterUntil) { p.hunterUntil = 0; this.dirty = true; }
    }
  }

  private noise(x: number, z: number, text: string) {
    for (const o of this.players()) {
      if (o.isBot || !o.alive || isWolf(o.role)) continue;
      if (dist(o, { x, z }) < 30) this.out.player(o.id, 'event', { kind: 'noise', text, x, z } satisfies GameEvent);
    }
  }

  private target(id: unknown): Player | undefined {
    const t = typeof id === 'string' ? this.room.players.get(id) : undefined;
    return t && t.alive ? t : undefined;
  }

  private actSeer(p: Player, targetId: unknown) {
    if (this.phase !== 'night' || p.role !== 'seer' || !p.alive || p.abilityUsed) return;
    const t = this.target(targetId);
    if (!t || t.id === p.id) return;
    p.abilityUsed = true;
    const wolf = isWolf(t.role);
    this.event(p, wolf ? 'warn' : 'good', wolf ? `Die Kristallkugel zeigt: ${t.name} ist ein WOLF!` : `Die Kristallkugel zeigt: ${t.name} ist kein Wolf.`);
    this.dirty = true;
  }

  private actGuard(p: Player, targetId: unknown) {
    if (this.phase !== 'night' || p.role !== 'guardian' || !p.alive || p.abilityUsed) return;
    const t = this.target(targetId);
    if (!t) return;
    if (t.id === p.lastGuarded) return this.event(p, 'warn', 'Dieses Haus hast du letzte Nacht schon beschützt.');
    p.abilityUsed = true;
    p.lastGuarded = t.id;
    this.guarded.add(t.id);
    this.event(p, 'good', `Du verbarrikadierst Haus ${t.houseId + 1} (${t.name}).`);
    this.dirty = true;
  }

  private actHeal(p: Player, targetId: unknown) {
    if (this.phase !== 'night' || p.role !== 'witch' || !p.alive || !p.charges.heal) return;
    const t = this.target(targetId);
    if (!t) return;
    p.charges.heal = 0;
    t.protectedTonight = true;
    this.event(p, 'good', t.id === p.id ? 'Du trinkst den Schutztrank selbst. Diese Nacht bist du sicher.' : `${t.name} bekommt den Schutztrank. Diese Nacht ist er/sie sicher.`);
    this.dirty = true;
  }

  private actPoison(p: Player, targetId: unknown) {
    if (this.phase !== 'night' || p.role !== 'witch' || !p.alive || !p.charges.poison) return;
    const t = this.target(targetId);
    if (!t || t.id === p.id) return;
    p.charges.poison = 0;
    this.event(p, 'info', `Der Gifttrank wirkt. ${t.name} wird den Morgen nicht erleben.`);
    this.kill(t, t.x, t.z, p.id);
    if (!this.checkWin()) this.dirty = true;
  }

  private actShoot(p: Player, targetId: unknown, now: number) {
    if (p.role !== 'hunter' || p.alive || !p.hunterUntil || now > p.hunterUntil) return;
    const t = this.target(targetId);
    if (!t) return;
    p.hunterUntil = 0;
    this.system(`${p.name} reißt mit letzter Kraft die Armbrust hoch – und trifft ${t.name}!`);
    if (this.isMeeting || this.phase === 'morning') {
      t.alive = false; t.frozen = false;
      this.onDeath(t);
    } else this.kill(t, t.x, t.z, p.id);
    if (!this.checkWin()) this.dirty = true;
  }

  private actInspect(p: Player, bodyId: unknown) {
    if (this.phase !== 'day' || p.role !== 'detective' || !p.alive) return;
    const body = this.bodies.find((b) => b.id === bodyId);
    if (!body || dist(p, body) > INSPECT_RANGE) return;
    if (p.inspected.includes(body.id)) return this.event(p, 'info', 'Diese Leiche hast du schon untersucht.');
    p.inspected.push(body.id);
    this.dirty = true;
    const killer = this.room.players.get(this.bodyKiller.get(body.id) ?? '');
    const victim = this.room.players.get(body.id);
    if (!killer) return this.event(p, 'info', 'Keine Spuren zu finden.');
    const decoys = this.players().filter((o) => o.id !== killer.id && o.id !== body.id && o.id !== p.id);
    const decoy = decoys[Math.floor(Math.random() * decoys.length)];
    const colors = [killer, decoy].filter((o): o is Player => !!o).map((o) => PLAYER_COLORS[o.colorId].name).sort(() => Math.random() - 0.5);
    this.event(p, 'warn', `Spuren an ${victim?.name ?? 'der Leiche'}: Der Täter trägt ${colors.join(' oder ')}.`);
  }

  private actAlarm(p: Player) {
    if (this.phase !== 'night' || p.role !== 'nightwatch' || !p.alive || p.abilityUsed || p.home) return;
    p.abilityUsed = true;
    this.dirty = true;
    const wolf = this.alivePlayers().filter((o) => isWolf(o.role))
      .map((o) => ({ o, d: dist(o, p) })).sort((a, b) => a.d - b.d)[0];
    if (!wolf || wolf.d > ALARM_RANGE) return this.event(p, 'info', 'Du schlägst Alarm – aber kein Wolf ist in der Nähe.');
    for (const o of this.players()) {
      if (!o.isBot) this.out.player(o.id, 'event', { kind: 'ping', text: `${p.name} schlägt Alarm! Ein Wolf ist hier!`, x: wolf.o.x, z: wolf.o.z } satisfies GameEvent);
    }
  }

  private actVanish(p: Player, now: number) {
    if (this.phase !== 'day' || p.role !== 'shadow' || !p.alive || now < p.vanishReadyAt) return;
    p.vanishedUntil = now + VANISH_TIME * 1000;
    p.vanishReadyAt = now + VANISH_COOLDOWN * 1000;
    p.taskActive = null;
    this.event(p, 'good', 'Du verschwindest in den Schatten …');
    this.dirty = true;
  }

  private actVest(p: Player) {
    if (this.phase !== 'night' || p.role !== 'survivor' || !p.alive || !p.charges.vest || p.protectedTonight) return;
    p.charges.vest--;
    p.protectedTonight = true;
    this.event(p, 'good', `Schutzweste angelegt. (${p.charges.vest} übrig)`);
    this.dirty = true;
  }

  // ---------- Aufgaben ----------
  private canDoTasks(p: Player): boolean {
    if (!this.inRound || this.isMeeting || this.phase === 'reveal' || this.phase === 'morning') return false;
    if (!p.alive) return true; // Geister immer
    return this.phase === 'day' || this.phase === 'dusk';
  }

  private actTaskStart(p: Player, taskId: unknown, now: number) {
    if (!this.canDoTasks(p)) return;
    const t = p.tasks.find((x) => x.id === taskId);
    const def = TASKS.find((d) => d.id === taskId);
    if (!t || !def || t.step >= def.steps.length) return;
    if (dist(p, def.steps[t.step]) > TASK_RANGE + 0.5) return this.event(p, 'warn', 'Zu weit von der Aufgabe entfernt.');
    p.taskActive = { id: def.id, step: t.step, startedAt: now };
  }

  private actTaskDone(p: Player, taskId: unknown, now: number) {
    const a = p.taskActive;
    if (!a || a.id !== taskId || !this.canDoTasks(p)) return;
    const def = TASKS.find((d) => d.id === a.id)!;
    const t = p.tasks.find((x) => x.id === a.id)!;
    p.taskActive = null;
    if (t.step !== a.step) return;
    if (now - a.startedAt < def.seconds * 1000 * 0.8) return this.event(p, 'warn', 'Zu schnell – nochmal sauber machen.');
    if (dist(p, def.steps[a.step]) > TASK_RANGE + 1) return;
    t.step++;
    if (t.step < def.steps.length) this.event(p, 'info', `${def.name}: weiter zu ${def.steps[t.step].label}.`);
    this.dirty = true;
    this.checkWin();
  }

  // ---------- Sabotage ----------
  private actSabotage(p: Player, id: unknown, now: number) {
    if (this.phase !== 'day' || !isWolf(p.role) || !p.alive || this.sabotage) return;
    const def = SABOTAGES.find((s) => s.id === id);
    if (!def) return;
    if (now < this.sabotageReadyAt) return this.event(p, 'warn', `Sabotage in ${Math.ceil((this.sabotageReadyAt - now) / 1000)} s bereit.`);
    if (def.critical && !this.testMode && (this.endsAt - now) < (def.duration ?? 45) * 1000 + 5000) {
      return this.event(p, 'warn', 'Zu kurz vor Sonnenuntergang für den Brunnen.');
    }
    this.sabotage = { id: def.id, endsAt: def.duration ? now + def.duration * 1000 : null, repaired: new Set(), holders: new Map() };
    this.sabotageMult = p.role === 'saboteur' ? 0.6 : 1;
    this.system(def.critical ? `⚠ ${def.name}! ${def.desc}` : `${def.name}: ${def.desc}`);
    this.dirty = true;
  }

  private actRepair(p: Player, station: unknown, holding: unknown, now: number) {
    const s = this.sabotage;
    if (!s || typeof station !== 'number' || !p.alive) return;
    const def = SABOTAGES.find((d) => d.id === s.id)!;
    const st = def.repair[station];
    if (!st || s.repaired.has(station)) return;
    const cur = s.holders.get(station);
    if (holding) {
      if (dist(p, st) > REPAIR_RANGE + 0.5) return;
      if (cur && cur.playerId !== p.id) return;
      if (!cur) s.holders.set(station, { playerId: p.id, since: now });
      p.repairing = station;
    } else {
      if (cur?.playerId === p.id) s.holders.delete(station);
      p.repairing = null;
    }
    this.dirty = true;
  }

  private tickSabotage(now: number) {
    const s = this.sabotage!;
    const def = SABOTAGES.find((d) => d.id === s.id)!;
    for (const [idx, h] of s.holders) {
      const p = this.room.players.get(h.playerId);
      if (!p || !p.alive || p.repairing !== idx || dist(p, def.repair[idx]) > REPAIR_RANGE + 1) {
        s.holders.delete(idx);
        if (p) p.repairing = null;
        this.dirty = true;
      }
    }
    if (def.simultaneous) {
      if (def.repair.every((_, i) => s.holders.has(i))) {
        const since = Math.max(...[...s.holders.values()].map((h) => h.since));
        if (now - since >= def.holdSeconds * 1000) return this.endSabotage(true);
      }
    } else {
      for (const [idx, h] of s.holders) {
        if (now - h.since >= def.holdSeconds * 1000) {
          s.repaired.add(idx);
          s.holders.delete(idx);
          const p = this.room.players.get(h.playerId);
          if (p) p.repairing = null;
          this.dirty = true;
        }
      }
      if (def.repair.length && s.repaired.size === def.repair.length) return this.endSabotage(true);
    }
    if (s.endsAt && now >= s.endsAt) {
      if (def.critical) { this.endGame('wolves', 'Der Brunnen wurde vergiftet – das Dorf ist verloren.'); return; }
      this.endSabotage(false);
    }
  }

  private endSabotage(repaired: boolean) {
    if (!this.sabotage) return;
    const def = SABOTAGES.find((d) => d.id === this.sabotage!.id)!;
    this.sabotage = null;
    for (const p of this.players()) p.repairing = null;
    this.sabotageReadyAt = this.now() + (this.testMode ? 0 : SABOTAGE_COOLDOWN * 1000 * this.sabotageMult);
    if (repaired) this.system(`${def.name} wurde behoben.`);
    this.dirty = true;
  }

  // ---------- Chat ----------
  chatChannel(p: Player): ChatMsg['channel'] | null {
    if (!this.inRound) return 'all';
    if (!p.alive) return 'dead';
    if (this.phase === 'night') return isWolf(p.role) ? 'wolves' : null;
    if (this.phase === 'reveal') return null;
    if (this.sabotage?.id === 'comms' && !this.isMeeting && !isWolf(p.role)) return null;
    return 'all';
  }

  canRead(viewer: Player, channel: ChatMsg['channel']): boolean {
    if (channel === 'all' || !channel) return true;
    if (channel === 'dead') return !viewer.alive;
    if (channel === 'wolves') return isWolf(viewer.role) || !viewer.alive;
    return false;
  }

  // ---------- Sicht ----------
  snapshotFor(viewer: Player): SnapEntry[] {
    const out: SnapEntry[] = [];
    const night = this.phase === 'night';
    const viewerSeesAll = !this.inRound || !viewer.alive;
    const viewerWolf = isWolf(viewer.role);
    const now = this.now();
    let anon = 0;
    for (const p of this.room.players.values()) {
      if (p.id === viewer.id) continue;
      if (this.inRound && !p.alive && viewer.alive) continue;
      if (this.inRound && p.home && !viewerSeesAll) continue;
      if (p.vanishedUntil > now && !viewerSeesAll && !viewerWolf) continue;
      let flags = 0;
      let id = p.id;
      if (this.inRound && !p.alive) flags |= FLAG_GHOST;
      if (night && isWolf(p.role) && p.alive) {
        flags |= FLAG_WOLF;
        if (!viewerSeesAll && !viewerWolf) id = `wolf-${anon++}`;
      }
      out.push([id, round2(p.x), round2(p.z), round3(p.yaw), round3(p.pitch), p.anim, flags]);
    }
    return out;
  }
}

function dist(a: { x: number; z: number }, b: { x: number; z: number }) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export const BOT_NAMES = ['Anna', 'Ben', 'Cem', 'Dana', 'Emil', 'Fatma', 'Greta', 'Hakan', 'Ida', 'Jonas', 'Kerem', 'Lea', 'Mia', 'Nils', 'Ozan'];
