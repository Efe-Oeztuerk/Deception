// Spielablauf einer Runde: Phasen, Rollen, Aktionen, Abstimmung, Siegbedingungen.
// Alles, was entscheidet, passiert hier auf dem Server.

import { MIN_PLAYERS_TO_START } from '../shared/constants';
import {
  BELL_LOCK_AFTER_MEETING, BELL_POS, BELL_RANGE, BREAK_TIME, DEFAULT_SETTINGS, DOOR_RANGE, DOORS,
  KILL_RANGE, MEETING_PHASES, ROLES, autoWolfCount, killsPerNight, meetingSeat, sanitizeSettings,
  type GameSettings, type Phase, type Role,
} from '../shared/game';
import { spawnPoint } from '../shared/map';
import {
  FLAG_GHOST, FLAG_WOLF, type ActionMsg, type Body, type ChatMsg, type GameEvent, type GameOverMsg,
  type PrivateState, type PublicState, type SnapEntry,
} from '../shared/protocol';
import type { Player, Room } from './rooms';
import { tickBots } from './bots';

export interface Outbox {
  room(event: string, data: unknown): void;
  player(id: string, event: string, data: unknown): void;
}

const IN_ROUND: Phase[] = ['reveal', 'day', 'dusk', 'night', 'morning', 'discussion', 'voting', 'result'];

export class Game {
  phase: Phase = 'lobby';
  endsAt = 0;
  round = 0;
  settings: GameSettings = { ...DEFAULT_SETTINGS };
  bodies: Body[] = [];
  nightDeaths: string[] = [];
  meeting: PublicState['meeting'];
  votes = new Map<string, string>();
  result: PublicState['result'];
  guarded = new Set<string>();
  killsLeft = 0;
  lastMeetingEnd = 0;
  private lastTick = Date.now();

  constructor(readonly room: Room, private out: Outbox, readonly testMode = false) {}

  get inRound() { return IN_ROUND.includes(this.phase); }
  get isMeeting() { return MEETING_PHASES.includes(this.phase); }
  private now() { return Date.now(); }
  private players() { return [...this.room.players.values()]; }
  alivePlayers() { return this.players().filter((p) => p.alive); }
  private secs(n: number) { return this.testMode ? Math.min(n, 2) : n; }

  // ---------- Zustand senden ----------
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
    };
  }

  privateState(p: Player): PrivateState {
    const isWolf = p.role === 'wolf';
    return {
      role: p.role, team: p.role ? ROLES[p.role].team : null,
      wolves: isWolf ? this.players().filter((o) => o.role === 'wolf').map((o) => o.id) : [],
      alive: p.alive, home: p.home, abilityUsed: p.abilityUsed, lastGuarded: p.lastGuarded,
      killReadyAt: p.killReadyAt, killsLeft: isWolf ? this.killsLeft : 0,
    };
  }

  broadcast() {
    this.out.room('state', this.publicState());
    for (const p of this.players()) if (!p.isBot) this.out.player(p.id, 'you', this.privateState(p));
  }

  private event(p: Player, kind: GameEvent['kind'], text: string) {
    if (!p.isBot) this.out.player(p.id, 'event', { kind, text });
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

  start(by: Player): string | null {
    if (by.id !== this.room.hostId) return 'Nur der Host kann die Runde starten.';
    if (this.phase !== 'lobby') return 'Die Runde läuft bereits.';
    const players = this.players().filter((p) => p.disconnectedAt === null);
    const min = this.testMode ? 3 : MIN_PLAYERS_TO_START;
    if (players.length < min) return `Mindestens ${min} Spieler nötig (Bots zählen mit).`;

    // Rollen verteilen
    const shuffled = [...players].sort(() => Math.random() - 0.5);
    const maxWolves = Math.max(1, Math.floor((players.length - 1) / 2));
    const wolfCount = Math.min(maxWolves, this.settings.wolves || autoWolfCount(players.length));
    const roles: Role[] = [];
    for (let i = 0; i < wolfCount; i++) roles.push('wolf');
    if (this.settings.seer && roles.length < players.length) roles.push('seer');
    if (this.settings.guardian && roles.length < players.length) roles.push('guardian');
    while (roles.length < players.length) roles.push('villager');
    shuffled.forEach((p, i) => {
      p.role = roles[i];
      p.alive = true; p.home = false; p.abilityUsed = false; p.lastGuarded = null;
      p.killReadyAt = 0; p.bellsLeft = 1; p.breaking = null; p.frozen = false;
      const s = spawnPoint(p.houseId);
      this.teleport(p, s.x, s.z, s.yaw);
    });
    this.bodies = [];
    this.out.room('bodies', this.bodies);
    this.round = 1;
    this.lastMeetingEnd = 0;
    this.system(`Die Runde beginnt! ${wolfCount} ${wolfCount === 1 ? 'Wolf versteckt' : 'Wölfe verstecken'} sich unter euch.`);
    this.setPhase('reveal', this.secs(8));
    return null;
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
    if (this.phase !== 'lobby' && now >= this.endsAt) this.advance();
  }

  private advance() {
    const s = this.settings;
    switch (this.phase) {
      case 'reveal':
        this.setPhase('day', this.secs(s.dayTime));
        this.system('Der Tag beginnt. Erledigt eure Arbeit – und beobachtet einander.');
        break;
      case 'day':
        this.bodies = [];
        this.out.room('bodies', this.bodies);
        this.setPhase('dusk', this.secs(s.duskTime));
        this.system('Die Sonne geht unter. Geht nach Hause! (E an deiner Haustür)');
        break;
      case 'dusk':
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

  private enterNight() {
    const now = this.now();
    this.killsLeft = killsPerNight(this.alivePlayers().length);
    this.guarded.clear();
    this.nightDeaths = [];
    for (const p of this.players()) {
      p.abilityUsed = false;
      p.breaking = null;
      if (p.role === 'wolf') p.killReadyAt = now + (this.testMode ? 0 : 10_000);
    }
    const outside = this.alivePlayers().filter((p) => !p.home && p.role !== 'wolf').length;
    this.setPhase('night', this.secs(this.settings.nightTime));
    this.system(outside ? 'Die Nacht bricht herein. Nicht alle sind zu Hause …' : 'Die Nacht bricht herein. Das Dorf schläft.');
  }

  private enterMorning() {
    for (const p of this.players()) { p.home = false; p.frozen = false; p.breaking = null; }
    this.meeting = { reason: 'morning', deaths: [...this.nightDeaths] };
    const names = this.nightDeaths.map((id) => this.room.players.get(id)?.name).filter(Boolean);
    this.system(names.length ? `Am Morgen findet das Dorf: ${names.join(', ')}. Tot.` : 'Am Morgen sind alle noch am Leben.');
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
      this.teleport(p, seat.x, seat.z, seat.yaw);
    });
  }

  private startMeeting(reason: 'bell', caller: Player) {
    this.meeting = { reason, caller: caller.id, deaths: [] };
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
    this.broadcast();
    // alle haben abgestimmt → sofort auswerten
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
      const roleText = this.settings.revealOnExile && ex.role ? ` – ${ROLES[ex.role].name === 'Wolf' ? 'ein Wolf!' : `kein Wolf (${ROLES[ex.role].name}).`}` : '.';
      this.system(`${ex.name} wird aus dem Dorf verbannt${roleText}`);
      this.event(ex, 'warn', 'Du wurdest verbannt. Als Geist kannst du weiter zuschauen.');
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
      this.setPhase('day', this.secs(this.settings.dayTime));
      this.system(`Tag ${this.round}. Weiter geht's.`);
    } else {
      // Glocken-Meeting: Tag läuft mit Restzeit weiter (mind. 30 s)
      this.setPhase('day', this.secs(Math.max(30, this.dayRemainder)));
    }
  }
  private dayRemainder = 0;

  checkWin(): boolean {
    if (!this.inRound) return false;
    const alive = this.alivePlayers();
    const wolves = alive.filter((p) => p.role === 'wolf').length;
    const others = alive.length - wolves;
    if (wolves === 0) { this.endGame('village', 'Alle Wölfe wurden gefunden.'); return true; }
    if (wolves >= others) { this.endGame('wolves', 'Die Wölfe sind so viele wie der Rest des Dorfes.'); return true; }
    return false;
  }

  private endGame(winner: 'village' | 'wolves', reason: string) {
    for (const p of this.players()) { p.frozen = false; p.home = false; p.breaking = null; }
    const msg: GameOverMsg = {
      winner, reason,
      roles: this.players().filter((p) => p.role).map((p) => ({ id: p.id, name: p.name, colorId: p.colorId, role: p.role!, alive: p.alive })),
    };
    this.system(winner === 'village' ? `Das Dorf gewinnt! ${reason}` : `Die Wölfe gewinnen! ${reason}`);
    this.setPhase('gameover', this.secs(14));
    this.out.room('gameover', msg);
  }

  resetToLobby() {
    for (const p of this.players()) {
      p.role = null; p.alive = true; p.home = false; p.frozen = false; p.breaking = null;
      p.abilityUsed = false; p.bellsLeft = 1;
      const s = spawnPoint(p.houseId);
      this.teleport(p, s.x, s.z, s.yaw);
    }
    this.bodies = [];
    this.out.room('bodies', this.bodies);
    this.round = 0;
    this.phase = 'lobby';
    this.endsAt = 0;
    this.broadcast();
  }

  /** Spieler hat die Lobby endgültig verlassen. */
  onPlayerRemoved() {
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
      case 'kill': return this.actKill(p, a.target, now);
      case 'break': return this.actBreak(p, a.houseId, now);
      case 'seer': return this.actSeer(p, a.target);
      case 'guard': return this.actGuard(p, a.target);
    }
  }

  private actBell(p: Player, now: number) {
    if (this.phase !== 'day' || !p.alive) return;
    if (dist(p, BELL_POS) > BELL_RANGE) return this.event(p, 'warn', 'Du bist zu weit von der Glocke entfernt.');
    if (p.bellsLeft <= 0) return this.event(p, 'warn', 'Du hast deine Glocke in dieser Runde schon geläutet.');
    if (now - this.lastMeetingEnd < BELL_LOCK_AFTER_MEETING * 1000 && this.lastMeetingEnd) {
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
    if (p.role === 'wolf' && this.phase === 'night') return this.event(p, 'warn', 'Wölfe jagen nachts – zurück ins Haus geht es erst am Morgen.');
    p.home = true;
    p.frozen = true;
    p.breaking = null;
    this.teleport(p, door.x, door.z, p.yaw);
    this.broadcast();
  }

  private actLeaveHome(p: Player) {
    if (!p.home || this.isMeeting) return;
    p.home = false;
    p.frozen = false;
    this.broadcast();
  }

  private actKill(p: Player, targetId: unknown, now: number) {
    if (this.phase !== 'night' || p.role !== 'wolf' || !p.alive || p.home) return;
    if (this.killsLeft <= 0) return this.event(p, 'warn', 'Das Rudel hat heute Nacht schon genug gejagt.');
    if (now < p.killReadyAt) return this.event(p, 'warn', `Noch ${Math.ceil((p.killReadyAt - now) / 1000)} s bis zum nächsten Angriff.`);
    const t = typeof targetId === 'string' ? this.room.players.get(targetId) : undefined;
    if (!t || !t.alive || t.role === 'wolf' || t.home || t.disconnectedAt !== null) return;
    if (dist(p, t) > KILL_RANGE + 0.6) return this.event(p, 'warn', 'Zu weit weg.');
    this.kill(t, t.x, t.z, now);
  }

  private actBreak(p: Player, houseId: unknown, now: number) {
    if (this.phase !== 'night' || p.role !== 'wolf' || !p.alive || p.home || p.breaking) return;
    if (typeof houseId !== 'number') return;
    const door = DOORS[houseId];
    if (!door || dist(p, door) > DOOR_RANGE + 0.6) return;
    if (this.killsLeft <= 0) return this.event(p, 'warn', 'Das Rudel hat heute Nacht schon genug gejagt.');
    if (now < p.killReadyAt) return this.event(p, 'warn', `Noch ${Math.ceil((p.killReadyAt - now) / 1000)} s bis zum nächsten Angriff.`);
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
      if (this.guarded.has(occupant.id)) {
        p.killReadyAt = now + (this.settings.killCooldown * 500);
        this.event(p, 'warn', 'Die Tür ist verbarrikadiert!');
        this.event(occupant, 'good', 'Etwas hat an deiner Tür gekratzt … aber die Barrikade hat gehalten.');
        continue;
      }
      if (this.killsLeft <= 0) continue;
      this.kill(occupant, door.x, door.z, now);
    }
  }

  private kill(t: Player, x: number, z: number, now: number) {
    t.alive = false; t.home = false; t.frozen = false; t.breaking = null;
    this.killsLeft--;
    for (const w of this.players()) if (w.role === 'wolf') w.killReadyAt = now + this.settings.killCooldown * 1000;
    this.bodies.push({ id: t.id, x, z, colorId: t.colorId, yaw: Math.random() * Math.PI * 2 });
    this.nightDeaths.push(t.id);
    this.out.room('bodies', this.bodies);
    this.event(t, 'warn', 'Du wurdest von einem Wolf erwischt. Du bist jetzt ein Geist.');
    this.noise(x, z, 'Ein Schrei hallt durch die Nacht!');
    if (!this.checkWin()) this.broadcast();
  }

  private noise(x: number, z: number, text: string) {
    for (const o of this.players()) {
      if (o.isBot || !o.alive || o.role === 'wolf') continue;
      if (dist(o, { x, z }) < 30) this.out.player(o.id, 'event', { kind: 'noise', text, x, z } satisfies GameEvent);
    }
  }

  private actSeer(p: Player, targetId: unknown) {
    if (this.phase !== 'night' || p.role !== 'seer' || !p.alive || p.abilityUsed) return;
    const t = typeof targetId === 'string' ? this.room.players.get(targetId) : undefined;
    if (!t || !t.alive || t.id === p.id) return;
    p.abilityUsed = true;
    this.event(p, t.role === 'wolf' ? 'warn' : 'good', t.role === 'wolf' ? `Die Kristallkugel zeigt: ${t.name} ist ein WOLF!` : `Die Kristallkugel zeigt: ${t.name} ist kein Wolf.`);
    this.broadcast();
  }

  private actGuard(p: Player, targetId: unknown) {
    if (this.phase !== 'night' || p.role !== 'guardian' || !p.alive || p.abilityUsed) return;
    const t = typeof targetId === 'string' ? this.room.players.get(targetId) : undefined;
    if (!t || !t.alive) return;
    if (t.id === p.lastGuarded) return this.event(p, 'warn', 'Dieses Haus hast du letzte Nacht schon beschützt.');
    p.abilityUsed = true;
    p.lastGuarded = t.id;
    this.guarded.add(t.id);
    this.event(p, 'good', `Du verbarrikadierst Haus ${t.houseId + 1} (${t.name}).`);
    this.broadcast();
  }

  // ---------- Chat ----------
  /** Wer bekommt eine Nachricht von p? null = gerade nicht erlaubt. */
  chatChannel(p: Player): ChatMsg['channel'] | null {
    if (!this.inRound) return 'all';
    if (!p.alive) return 'dead';
    if (this.phase === 'night') return p.role === 'wolf' ? 'wolves' : null;
    if (this.phase === 'reveal') return null;
    return 'all';
  }

  canRead(viewer: Player, channel: ChatMsg['channel']): boolean {
    if (channel === 'all' || !channel) return true;
    if (channel === 'dead') return !viewer.alive;
    if (channel === 'wolves') return viewer.role === 'wolf' || !viewer.alive;
    return false;
  }

  // ---------- Sicht (was darf ein Spieler sehen?) ----------
  snapshotFor(viewer: Player): SnapEntry[] {
    const out: SnapEntry[] = [];
    const night = this.phase === 'night';
    const viewerSeesAll = !this.inRound || !viewer.alive;
    let anon = 0;
    for (const p of this.room.players.values()) {
      if (p.id === viewer.id) continue;
      if (this.inRound && !p.alive && viewer.alive) continue; // Geister sind unsichtbar
      if (this.inRound && p.home && !viewerSeesAll) continue; // im Haus
      let flags = 0;
      let id = p.id;
      if (this.inRound && !p.alive) flags |= FLAG_GHOST;
      if (night && p.role === 'wolf' && p.alive) {
        flags |= FLAG_WOLF;
        if (!viewerSeesAll && viewer.role !== 'wolf') id = `wolf-${anon++}`; // anonym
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

