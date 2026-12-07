// Spielrunde im Client: Phasen-HUD, Rollenkarte, Aufgaben, Sabotagen, Fähigkeiten,
// Meeting, Spielende, Host-Einstellungen.

import type { Socket } from 'socket.io-client';
import { MIN_PLAYERS_TO_START, PLAYER_COLORS } from '../../shared/constants';
import {
  BELL_POS, BELL_RANGE, DOOR_RANGE, DOORS, INSPECT_RANGE, KILL_RANGE, OPTIONAL_ROLES, PHASE_LABEL, PRESETS, ROLES,
  isWolf, type GameSettings, type Phase,
} from '../../shared/game';
import {
  FLAG_GHOST, FLAG_WOLF, type ActionMsg, type Body, type ClientToServer, type GameEvent, type GameOverMsg,
  type PrivateState, type PublicState, type RosterEntry, type ServerToClient,
} from '../../shared/protocol';
import { REPAIR_RANGE, SABOTAGES, TASKS, TASK_RANGE } from '../../shared/tasks';
import type { Game } from './game';
import { MiniGame } from './minigame';
import { MiniMap, type MapMarker } from './minimap';
import { sound } from './sound';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Sock = Socket<ServerToClient, ClientToServer>;
interface Choice { label: string; sub?: string; colorId?: number; disabled?: boolean; onPick: () => void }

export class Play {
  state: PublicState | null = null;
  you: PrivateState | null = null;
  roster: RosterEntry[] = [];
  bodies: Body[] = [];
  selfId = '';
  readonly minigame = new MiniGame();
  readonly map = new MiniMap();
  private lastPhase: Phase | null = null;
  private promptAction: (() => void) | null = null;
  private abilityAction: (() => void) | null = null;
  private biteAction: (() => void) | null = null;
  private holdStation: number | null = null;
  private revealUntil = 0;
  private myVote: string | null = null;
  private hunterPrompted = false;
  private lastAlive: boolean | null = null;
  private lastDone = -1;
  private lastSabotage: string | null = null;

  constructor(private socket: Sock, private game: Game, private toast: (t: string, kind?: string) => void, private onOverlayChange: () => void) {
    socket.on('state', (s) => this.onState(s));
    socket.on('you', (p) => {
      const hadRole = !!this.you?.role;
      this.you = p;
      if (!hadRole && p.role && this.phase === 'reveal') { this.showReveal(this.state ? this.state.endsAt - this.game.serverNow() : 6000); sound.reveal(isWolf(p.role)); }
      if (this.you && p.alive === false && this.lastAlive === true && this.inRound) sound.kill();
      this.lastAlive = p.alive;
      const doneNow = p.tasks.filter((t) => t.step >= (TASKS.find((d) => d.id === t.id)?.steps.length ?? 99)).length;
      if (doneNow > this.lastDone && this.lastDone >= 0) sound.chime();
      this.lastDone = doneNow;
      if (p.hunterUntil > this.game.serverNow() && !this.hunterPrompted) { this.hunterPrompted = true; this.openHunter(); }
      if (!p.hunterUntil) this.hunterPrompted = false;
      this.renderYou();
      this.renderMeeting();
      this.renderTasks();
    });
    socket.on('bodies', (b) => { this.bodies = b; game.setBodies(b, this.roster); });
    socket.on('event', (e) => this.onEvent(e));
    socket.on('gameover', (g) => this.onGameOver(g));
    socket.on('teleport', (t) => { this.minigame.close(); game.teleport(t.x, t.z, t.yaw); });

    $('btn-skip').addEventListener('click', () => this.vote('skip'));
    $('btn-close-picker').addEventListener('click', () => this.closePicker());
    $('btn-leave-home').addEventListener('click', () => this.send({ type: 'leaveHome' }));
    $('btn-role').addEventListener('click', () => this.showReveal(4000));
    $('btn-act').addEventListener('touchstart', (e) => { e.preventDefault(); this.interact(); });
    $('btn-act').addEventListener('touchend', (e) => { e.preventDefault(); this.release(); });
    $('btn-ability').addEventListener('touchstart', (e) => { e.preventDefault(); this.ability(); });
    $('btn-q').addEventListener('touchstart', (e) => { e.preventDefault(); this.openSabotage(); });
    $('btn-map').addEventListener('touchstart', (e) => { e.preventDefault(); this.map.toggle(); });
    setInterval(() => this.frame(), 100);
  }

  private send(a: ActionMsg) { this.socket.emit('action', a); }

  get phase(): Phase { return this.state?.phase ?? 'lobby'; }
  get isHost() { return this.roster.find((r) => r.id === this.selfId)?.isHost ?? false; }
  get inRound() { return !['lobby', 'gameover'].includes(this.phase); }
  get isMeeting() { return ['discussion', 'voting', 'result'].includes(this.phase); }
  private get comms() { return this.state?.sabotage?.id === 'comms' && !!this.you?.alive && !isWolf(this.you?.role); }

  needsCursor(): boolean {
    return this.isMeeting || !$('picker').classList.contains('hidden') || !$('gameover').classList.contains('hidden')
      || !$('players-panel').classList.contains('hidden') || !$('reveal').classList.contains('hidden')
      || !!this.minigame.active;
  }

  reset(selfId: string) {
    this.selfId = selfId;
    this.state = null; this.you = null; this.lastPhase = null;
    this.minigame.close();
    for (const id of ['reveal', 'meeting', 'picker', 'gameover', 'home-overlay', 'map']) $(id).classList.add('hidden');
  }

  onRoster(r: RosterEntry[]) {
    this.roster = r;
    this.renderLobbySettings();
    this.renderMeeting();
  }

  name(id: string) { return this.roster.find((r) => r.id === id)?.name ?? 'Unbekannt'; }
  private myHouse() { return this.roster.find((r) => r.id === this.selfId)?.houseId ?? 0; }

  // ---------- Zustand ----------
  private onState(s: PublicState) {
    const prev = this.lastPhase;
    this.state = s;
    this.lastPhase = s.phase;
    this.game.setPhase(s.phase);
    if (prev !== s.phase) this.onPhaseChange(s.phase);
    const sab = s.sabotage?.id ?? null;
    if (sab && sab !== this.lastSabotage) sound.alarm();
    this.lastSabotage = sab;
    this.renderMeeting();
    this.renderLobbySettings();
    this.renderYou();
    this.renderTasks();
  }

  private onPhaseChange(phase: Phase) {
    this.closePicker();
    if (phase === 'reveal') { this.lastDone = -1; this.lastAlive = null; }
    if (phase === 'dusk' || phase === 'discussion') sound.bell();
    if (phase === 'night') sound.howl();
    sound.setAmbience(phase === 'night' ? 'night' : phase === 'dusk' ? 'dusk' : ['discussion', 'voting', 'result', 'morning'].includes(phase) ? 'meeting' : phase === 'gameover' ? 'off' : 'day');
    if (phase === 'reveal') this.you = null;
    if (phase !== 'day' && phase !== 'dusk' && this.you?.alive) this.minigame.close();
    if (phase === 'lobby') { $('gameover').classList.add('hidden'); $('btn-role').classList.add('hidden'); }
    if (phase === 'night' && isWolf(this.you?.role) && this.you?.alive) this.toast('Die Jagd beginnt. [F] greift an.', 'warn');
    if (phase === 'dusk' && this.you?.alive && !this.you.home) this.toast(`Geh nach Hause – Haus ${this.myHouse() + 1}`, 'noise');
    this.onOverlayChange();
  }

  private renderYou() {
    const y = this.you;
    const chip = $('btn-role');
    if (y?.role && this.phase !== 'lobby') {
      const info = ROLES[y.role];
      chip.textContent = info.name;
      chip.style.color = info.color;
      chip.classList.remove('hidden');
    } else chip.classList.add('hidden');
    this.game.ghost = !!y?.role && !y.alive && this.inRound;
    $('ghost-badge').classList.toggle('hidden', !this.game.ghost);
    const home = !!y?.home && this.inRound;
    $('home-overlay').classList.toggle('hidden', !home);
    this.game.setInside(home);
    if (home) {
      const can = this.phase === 'night' && this.nightAbilityLabel();
      $('home-text').textContent = this.phase === 'night'
        ? `Haus ${this.myHouse() + 1}. Hier bist du sicher – solange niemand die Tür aufbricht.${can ? ` [F] ${can}.` : ''} [E] Haus verlassen.`
        : `Haus ${this.myHouse() + 1}. Warte auf die Nacht …`;
    }
    this.game.frozen = this.isMeeting || this.phase === 'reveal' || this.phase === 'morning';
    $('btn-q').classList.toggle('hidden', !(isWolf(y?.role) && y?.alive && this.phase === 'day'));
    const sab = this.state?.sabotage?.id;
    this.game.visionFar = sab === 'fog' ? 14 : sab === 'lights' && !isWolf(y?.role) ? 9 : 0;
    this.onOverlayChange();
  }

  // ---------- Rollenkarte ----------
  private showReveal(ms: number) {
    const role = this.you?.role;
    if (!role) return;
    const info = ROLES[role];
    const card = $('reveal').querySelector('.role-card') as HTMLElement;
    card.style.setProperty('--role', info.color);
    $('reveal-name').textContent = info.name;
    $('reveal-short').textContent = info.short;
    $('reveal-goal').textContent = info.goal;
    $('reveal-ability').textContent = info.ability ?? '';
    const mates = (this.you?.wolves ?? []).filter((id) => id !== this.selfId).map((id) => this.name(id));
    $('reveal-team').textContent = isWolf(role) ? (mates.length ? `Dein Rudel: ${mates.join(', ')}` : 'Du jagst allein.') : '';
    $('reveal').classList.remove('hidden');
    this.revealUntil = Date.now() + Math.max(2500, ms);
    this.onOverlayChange();
  }

  // ---------- Aufgaben-HUD ----------
  private renderTasks() {
    const y = this.you, s = this.state;
    const show = !!y?.role && this.inRound && this.phase !== 'reveal' && !this.comms;
    $('tasks').classList.toggle('hidden', !show);
    $('tasks').classList.toggle('fake', !!y?.fakeTasks);
    $('progress').classList.toggle('hidden', !s || !this.inRound || this.phase === 'reveal' || !s.settings.taskWin);
    if (s) $('progress-fill').style.width = `${this.comms ? 0 : Math.round(s.taskProgress * 100)}%`;
    if (!show || !y) return;
    const list = $('tasks-list');
    list.innerHTML = '';
    let done = 0;
    for (const t of y.tasks) {
      const def = TASKS.find((d) => d.id === t.id);
      if (!def) continue;
      const finished = t.step >= def.steps.length;
      if (finished) done++;
      const li = document.createElement('li');
      if (finished) li.classList.add('done');
      li.textContent = def.name + (def.steps.length > 1 && !finished ? ` (${t.step}/${def.steps.length})` : '');
      if (!finished) {
        const w = document.createElement('span');
        w.className = 'where';
        w.textContent = ` – ${def.steps[t.step].label}`;
        li.append(w);
      }
      list.append(li);
    }
    $('tasks-count').textContent = `${done}/${y.tasks.length}`;
  }

  private myOpenSteps(): { id: string; x: number; z: number; label: string; step: number }[] {
    const y = this.you;
    if (!y) return [];
    const out = [];
    for (const t of y.tasks) {
      const def = TASKS.find((d) => d.id === t.id);
      if (!def || t.step >= def.steps.length) continue;
      const st = def.steps[t.step];
      out.push({ id: def.id, x: st.x, z: st.z, label: st.label, step: t.step });
    }
    return out;
  }

  private repairStations(): { i: number; x: number; z: number; label: string }[] {
    const sab = this.state?.sabotage;
    if (!sab) return [];
    const def = SABOTAGES.find((d) => d.id === sab.id)!;
    return def.repair.map((r, i) => ({ i, ...r })).filter((r) => !sab.repaired.includes(r.i));
  }

  // ---------- jede 100 ms ----------
  private frame() {
    if (this.revealUntil && Date.now() > this.revealUntil) { this.revealUntil = 0; $('reveal').classList.add('hidden'); this.onOverlayChange(); }
    this.renderTimer();
    this.renderSabotage();
    this.updatePrompt();
    this.updateMarkers();
    const mg = this.minigame.active;
    if (mg) {
      const st = this.myOpenSteps().find((t) => t.id === mg.taskId);
      if (!st || dist(this.game, st) > TASK_RANGE + 1) this.minigame.cancel();
    }
  }

  private updateMarkers() {
    const y = this.you;
    const markers: { x: number; z: number; color: number }[] = [];
    const mapMarkers: MapMarker[] = [];
    const tasksVisible = !!y?.role && this.inRound && !this.comms && (this.phase === 'day' || this.phase === 'dusk' || !y.alive);
    if (tasksVisible) for (const t of this.myOpenSteps()) { markers.push({ x: t.x, z: t.z, color: 0xffd54f }); mapMarkers.push({ x: t.x, z: t.z, color: '#ffd54f' }); }
    for (const r of this.repairStations()) { markers.push({ x: r.x, z: r.z, color: 0xff3b30 }); mapMarkers.push({ x: r.x, z: r.z, color: '#ff3b30', label: r.label }); }
    if (this.inRound && y?.alive && (this.phase === 'dusk' || this.phase === 'night') && !y.home && !isWolf(y.role)) {
      const d = DOORS[this.myHouse()];
      mapMarkers.push({ x: d.x, z: d.z, color: '#7fc4ff', label: 'Zuhause' });
    }
    this.game.setMarkers(markers);
    this.map.draw({ x: this.game.x, z: this.game.z, yaw: this.game.yaw }, mapMarkers, this.comms);
  }

  private renderTimer() {
    const s = this.state;
    if (!s || s.phase === 'lobby') { $('hud-timer').textContent = ''; $('hud-sub').classList.add('hidden'); return; }
    const icon: Partial<Record<Phase, string>> = { day: '☀', dusk: '🌇', night: '🌙', morning: '🌅', discussion: '🔔', voting: '🗳', result: '⚖', gameover: '🏁', reveal: '🃏' };
    $('hud-phase-icon').textContent = icon[s.phase] ?? '☀';
    $('hud-phase').textContent = s.phase === 'day' ? `Tag ${s.round}` : PHASE_LABEL[s.phase];
    const left = Math.max(0, Math.ceil((s.endsAt - this.game.serverNow()) / 1000));
    $('hud-timer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    const sub = $('hud-sub');
    let text = '';
    const y = this.you;
    const now = this.game.serverNow();
    if (y?.alive && isWolf(y.role)) {
      if (s.phase === 'night') {
        const cd = Math.ceil((y.killReadyAt - now) / 1000);
        text = y.killsLeft <= 0 ? 'Genug gejagt für heute Nacht' : cd > 0 ? `Angriff bereit in ${cd} s` : 'Angriff bereit';
      } else if (s.phase === 'day' && !s.sabotage) {
        const cd = Math.ceil((y.sabotageReadyAt - now) / 1000);
        text = cd > 0 ? `Sabotage bereit in ${cd} s` : 'Sabotage bereit [Q]';
      }
      if (y.role === 'shadow' && s.phase === 'day') {
        const v = Math.ceil((y.vanishReadyAt - now) / 1000);
        text += y.vanishedUntil > now ? ' · Unsichtbar!' : v > 0 ? ` · Schatten in ${v} s` : ' · [F] Schatten';
      }
    }
    if (y && !y.alive && y.hunterUntil > now) text = `Jäger: noch ${Math.ceil((y.hunterUntil - now) / 1000)} s für deinen Schuss [F]`;
    sub.textContent = text;
    sub.classList.toggle('hidden', !text);
  }

  private renderSabotage() {
    const sab = this.state?.sabotage;
    const el = $('sabotage');
    if (!sab || !this.inRound) { el.classList.add('hidden'); return; }
    const def = SABOTAGES.find((d) => d.id === sab.id)!;
    const left = sab.endsAt ? Math.max(0, Math.ceil((sab.endsAt - this.game.serverNow()) / 1000)) : null;
    const stations = def.repair.map((r, i) => `${sab.repaired.includes(i) ? '✓' : sab.held.includes(i) ? '⏳' : '•'} ${r.label}`).join(' · ');
    el.innerHTML = `⚠ <b>${def.name}</b>${left !== null ? ` – <b>${left} s</b>` : ''}<br>${def.repair.length ? `${def.simultaneous ? 'Gleichzeitig halten: ' : 'Reparieren: '}${stations}` : def.desc}`;
    el.classList.remove('hidden');
  }

  // ---------- Aktionen ----------
  private nightAbilityLabel(): string {
    const y = this.you;
    if (!y?.alive) return '';
    if (y.role === 'seer' && !y.abilityUsed) return 'Kristallkugel befragen';
    if (y.role === 'guardian' && !y.abilityUsed) return 'Haus verbarrikadieren';
    if (y.role === 'witch' && (y.charges.heal || y.charges.poison)) return 'Tränke';
    if (y.role === 'survivor' && y.charges.vest && !y.protectedTonight) return `Schutzweste (${y.charges.vest})`;
    return '';
  }

  private updatePrompt() {
    const s = this.state, y = this.you;
    this.promptAction = null;
    this.abilityAction = null;
    this.biteAction = null;
    let text = '';
    if (s && y && this.inRound && !this.isMeeting && !this.minigame.active) {
      const pos = { x: this.game.x, z: this.game.z };
      const myDoor = DOORS[this.myHouse()];
      const canTask = (s.phase === 'day' || s.phase === 'dusk' || !y.alive) && !this.comms;
      const task = canTask ? this.myOpenSteps().find((t) => dist(pos, t) < TASK_RANGE) : undefined;
      const repairSt = y.alive && s.phase === 'day' ? this.repairStations().find((r) => dist(pos, r) < REPAIR_RANGE) : undefined;

      if (y.home) {
        if (s.phase === 'night' && this.nightAbilityLabel()) this.abilityAction = () => this.openNightAbility();
        this.promptAction = () => this.send({ type: 'leaveHome' });
      } else if (repairSt) {
        const held = this.holdStation === repairSt.i;
        text = held ? 'Reparieren … halte <kbd>E</kbd>' : `<kbd>E</kbd> halten: ${repairSt.label} reparieren`;
        this.promptAction = () => { this.holdStation = repairSt.i; this.send({ type: 'repair', station: repairSt.i, holding: true }); };
      } else if (task) {
        const def = TASKS.find((d) => d.id === task.id)!;
        text = `<kbd>E</kbd> ${def.name}${y.fakeTasks ? ' (Tarnung)' : ''}`;
        this.promptAction = () => this.startTask(task.id, task.step);
      } else if (y.alive && s.phase === 'day' && dist(pos, BELL_POS) < BELL_RANGE - 0.3 && (s.bellsLeft[this.selfId] ?? 0) > 0) {
        text = '<kbd>E</kbd> Glocke läuten (Notfall-Meeting)';
        this.promptAction = () => this.send({ type: 'bell' });
      } else if (y.alive && (s.phase === 'dusk' || (s.phase === 'night' && !isWolf(y.role))) && myDoor && dist(pos, myDoor) < DOOR_RANGE - 0.2) {
        text = '<kbd>E</kbd> Nach Hause gehen';
        this.promptAction = () => this.send({ type: 'home' });
      }

      if (y.alive && !y.home) {
        if (s.phase === 'night' && isWolf(y.role)) {
          const prey = this.game.visiblePlayers()
            .filter((p) => !(p.flags & (FLAG_WOLF | FLAG_GHOST)) && !y.wolves.includes(p.id))
            .map((p) => ({ p, d: dist(pos, p) }))
            .sort((a, b) => a.d - b.d)[0];
          if (prey && prey.d < KILL_RANGE) {
            text = `<kbd>F</kbd> ${escapeHtml(this.name(prey.p.id))} angreifen`;
            this.abilityAction = () => this.send({ type: 'kill', target: prey.p.id });
            if (y.role === 'alpha' && y.charges.bite) {
              text += ' · <kbd>B</kbd> beißen';
              this.biteAction = () => this.send({ type: 'bite', target: prey.p.id });
            }
          } else {
            const door = DOORS.find((d) => dist(pos, d) < DOOR_RANGE && d.houseId !== this.myHouse());
            if (door) {
              text = `<kbd>F</kbd> Tür von Haus ${door.houseId + 1} aufbrechen`;
              this.abilityAction = () => this.send({ type: 'break', houseId: door.houseId });
            }
          }
        } else if (s.phase === 'night' && y.role === 'nightwatch' && !y.abilityUsed) {
          text = text || '<kbd>F</kbd> Alarm schlagen';
          this.abilityAction = () => this.send({ type: 'alarm' });
        } else if (s.phase === 'night' && this.nightAbilityLabel()) {
          text = text || `<kbd>F</kbd> ${this.nightAbilityLabel()}`;
          this.abilityAction = () => this.openNightAbility();
        } else if (s.phase === 'day' && y.role === 'detective') {
          const body = this.bodies.find((b) => dist(pos, b) < INSPECT_RANGE && !y.inspected.includes(b.id));
          if (body) {
            text = `<kbd>F</kbd> Leiche von ${escapeHtml(this.name(body.id))} untersuchen`;
            this.abilityAction = () => this.send({ type: 'inspect', body: body.id });
          }
        } else if (s.phase === 'day' && y.role === 'shadow' && y.vanishReadyAt <= this.game.serverNow()) {
          this.abilityAction = () => this.send({ type: 'vanish' });
        }
      }
    }
    if (y && !y.alive && y.hunterUntil > this.game.serverNow()) this.abilityAction = () => this.openHunter();
    const el = $('prompt');
    el.innerHTML = text;
    el.classList.toggle('hidden', !text);
    if (this.holdStation !== null) {
      const st = this.repairStations().find((r) => r.i === this.holdStation);
      if (!st || dist(this.game, st) > REPAIR_RANGE + 0.5) this.release();
    }
  }

  interact() { this.promptAction?.(); }
  release() {
    if (this.holdStation === null) return;
    this.send({ type: 'repair', station: this.holdStation, holding: false });
    this.holdStation = null;
  }
  ability() { this.abilityAction?.(); }
  bite() { this.biteAction?.(); }

  private startTask(id: string, step: number) {
    const def = TASKS.find((d) => d.id === id);
    if (!def) return;
    this.send({ type: 'taskStart', task: id });
    if (document.pointerLockElement) document.exitPointerLock();
    this.minigame.open(def, step, () => { this.send({ type: 'taskDone', task: id }); this.onOverlayChange(); }, () => this.onOverlayChange());
    this.onOverlayChange();
  }

  cancelMinigame(): boolean {
    if (!this.minigame.active) return false;
    this.minigame.cancel();
    return true;
  }

  // ---------- Auswahl-Fenster ----------
  private openChoice(title: string, choices: Choice[]) {
    $('picker-title').textContent = title;
    const list = $('picker-list');
    list.innerHTML = '';
    for (const c of choices) {
      const b = document.createElement('button');
      if (c.colorId !== undefined) b.append(swatch(c.colorId));
      b.append(document.createTextNode(c.label));
      if (c.sub) { const s = document.createElement('span'); s.className = 'sub'; s.textContent = c.sub; b.append(s); }
      b.disabled = !!c.disabled;
      b.addEventListener('click', () => { this.closePicker(); c.onPick(); });
      list.append(b);
    }
    $('picker').classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    this.onOverlayChange();
  }

  private alivePlayers(excludeSelf: boolean) {
    const alive = this.state?.alive ?? [];
    return this.roster.filter((r) => alive.includes(r.id) && !(excludeSelf && r.id === this.selfId));
  }

  private openNightAbility() {
    const y = this.you;
    if (!y?.role) return;
    if (y.role === 'seer') {
      this.openChoice('Wen willst du prüfen?', this.alivePlayers(true).map((r) => ({ label: r.name, colorId: r.colorId, onPick: () => this.send({ type: 'seer', target: r.id }) })));
    } else if (y.role === 'guardian') {
      this.openChoice('Welches Haus beschützt du heute Nacht?', this.alivePlayers(false).map((r) => ({
        label: `Haus ${r.houseId + 1} – ${r.name}${r.id === this.selfId ? ' (du)' : ''}`, colorId: r.colorId,
        disabled: r.id === y.lastGuarded, sub: r.id === y.lastGuarded ? 'letzte Nacht' : undefined,
        onPick: () => this.send({ type: 'guard', target: r.id }),
      })));
    } else if (y.role === 'witch') {
      const choices: Choice[] = [];
      if (y.charges.heal) choices.push({ label: '🧪 Schutztrank', sub: 'rettet einen Spieler diese Nacht', onPick: () => this.openChoice('Wen schützt du?', this.alivePlayers(false).map((r) => ({ label: r.name + (r.id === this.selfId ? ' (du)' : ''), colorId: r.colorId, onPick: () => this.send({ type: 'heal', target: r.id }) }))) });
      if (y.charges.poison) choices.push({ label: '☠ Gifttrank', sub: 'tötet einen Spieler', onPick: () => this.openChoice('Wen vergiftest du?', this.alivePlayers(true).map((r) => ({ label: r.name, colorId: r.colorId, onPick: () => this.send({ type: 'poison', target: r.id }) }))) });
      this.openChoice('Welchen Trank?', choices);
    } else if (y.role === 'survivor') {
      this.send({ type: 'vest' });
    }
  }

  private openHunter() {
    if (!this.you || this.you.alive || this.you.hunterUntil <= this.game.serverNow()) return;
    this.openChoice('Jäger: Wen nimmst du mit?', this.alivePlayers(true).map((r) => ({ label: r.name, colorId: r.colorId, onPick: () => this.send({ type: 'shoot', target: r.id }) })));
  }

  openSabotage() {
    const y = this.you, s = this.state;
    if (!y?.alive || !isWolf(y.role) || s?.phase !== 'day') return;
    if (s.sabotage) return this.toast('Es läuft schon eine Sabotage.', 'warn');
    const cd = Math.ceil((y.sabotageReadyAt - this.game.serverNow()) / 1000);
    if (cd > 0) return this.toast(`Sabotage in ${cd} s bereit.`, 'warn');
    this.openChoice('Sabotage', SABOTAGES.map((d) => ({ label: `${d.critical ? '☠ ' : ''}${d.name}`, sub: d.desc, onPick: () => this.send({ type: 'sabotage', id: d.id }) })));
  }

  private closePicker() {
    if ($('picker').classList.contains('hidden')) return;
    $('picker').classList.add('hidden');
    this.onOverlayChange();
  }

  // ---------- Meeting ----------
  private vote(target: string) {
    if (this.phase !== 'voting' || !this.you?.alive) return;
    this.myVote = target;
    this.socket.emit('vote', target);
    this.renderMeeting();
  }

  private renderMeeting() {
    const s = this.state;
    const show = !!s && this.isMeeting;
    $('meeting').classList.toggle('hidden', !show);
    if (!show || !s) { this.myVote = null; return; }
    const m = s.meeting;
    const caller = m?.caller ? this.name(m.caller) : '';
    $('meeting-title').textContent = s.phase === 'discussion'
      ? (m?.reason === 'bell' ? `${caller} hat die Glocke geläutet` : 'Morgen-Versammlung')
      : s.phase === 'voting' ? 'Abstimmung: Wer wird verbannt?' : 'Ergebnis';
    let sub = '';
    if (s.phase === 'discussion') {
      const deaths = (m?.deaths ?? []).map((id) => this.name(id));
      sub = (deaths.length ? `Letzte Nacht gestorben: ${deaths.join(', ')}. ` : m?.reason === 'morning' ? 'Niemand ist letzte Nacht gestorben. ' : '') + 'Diskutiert! Gleich wird abgestimmt.';
    } else if (s.phase === 'voting') {
      sub = this.you?.alive ? (this.myVote ? 'Deine Stimme ist abgegeben – du kannst sie noch ändern.' : 'Klicke auf einen Spieler oder überspringe.') : 'Geister stimmen nicht ab.';
    } else if (s.result) {
      sub = s.result.exiled
        ? `${this.name(s.result.exiled)} wird verbannt${s.result.role ? ` – ${isWolf(s.result.role) ? `ein Wolf (${ROLES[s.result.role].name})!` : `kein Wolf (${ROLES[s.result.role].name})`}` : '.'}`
        : 'Niemand wird verbannt.';
    }
    $('meeting-sub').textContent = sub;
    const grid = $('meeting-grid');
    grid.innerHTML = '';
    const alive = new Set(s.alive);
    const voted = new Set(s.voted ?? []);
    const canVote = s.phase === 'voting' && !!this.you?.alive;
    for (const r of this.roster) {
      const card = document.createElement('button');
      card.className = 'vote-card';
      if (!alive.has(r.id) && s.result?.exiled !== r.id) card.classList.add('dead');
      if (this.myVote === r.id) card.classList.add('mine');
      if (s.result?.exiled === r.id) card.classList.add('exiled');
      card.append(swatch(r.colorId), document.createTextNode(r.name + (r.id === this.selfId ? ' (du)' : '')));
      const badge = document.createElement('span');
      badge.className = 'badge';
      if (s.phase === 'result' && s.result) {
        const n = s.result.tally[r.id] ?? 0;
        badge.textContent = `${n} ${n === 1 ? 'Stimme' : 'Stimmen'}`;
      } else if (m?.caller === r.id) badge.textContent = '🔔';
      card.append(badge);
      if (voted.has(r.id)) { const t = document.createElement('span'); t.className = 'tick'; t.textContent = '✓ gewählt'; card.append(t); }
      card.disabled = !canVote || !alive.has(r.id) || r.id === this.selfId;
      card.addEventListener('click', () => this.vote(r.id));
      grid.append(card);
    }
    const skip = $('btn-skip') as HTMLButtonElement;
    skip.classList.toggle('hidden', s.phase !== 'voting' && s.phase !== 'result');
    skip.disabled = !canVote;
    skip.textContent = s.phase === 'result' && s.result ? `Übersprungen: ${s.result.tally.skip ?? 0}` : this.myVote === 'skip' ? 'Überspringen ✓' : 'Überspringen';
    skip.onclick = () => this.vote('skip');
  }

  // ---------- Ereignisse ----------
  private onEvent(e: GameEvent) {
    if (e.kind === 'ping' && e.x !== undefined && e.z !== undefined) { this.game.addPing(e.x, e.z, 6); sound.alarm(); }
    if (e.kind === 'noise') {
      const pos = e.x !== undefined && e.z !== undefined ? { x: e.x, z: e.z } : undefined;
      if (e.text.includes('Krachen')) {
        sound.crash(pos);
        if (this.you?.home && e.text.includes(`Haus ${this.myHouse() + 1}!`)) { this.game.doShake(1.5); sound.crash(); }
      } else sound.scream(pos);
    }
    if (e.kind === 'good') sound.chime();
    this.toast(e.text, e.kind === 'ping' ? 'warn' : e.kind);
    window.dispatchEvent(new CustomEvent('deception:event', { detail: e }));
  }

  private onGameOver(g: GameOverMsg) {
    this.minigame.close();
    const myTeam = this.you?.team;
    const won = g.winner === 'jester' ? this.you?.role === 'jester' : myTeam === g.winner;
    const extraMe = g.extraWinners.includes(this.selfId);
    const title = g.winner === 'village' ? '🏡 Das Dorf gewinnt!' : g.winner === 'wolves' ? '🐺 Die Wölfe gewinnen!' : '🃏 Der Narr gewinnt!';
    $('go-title').textContent = title + (myTeam ? (won || extraMe ? ' – Sieg!' : ' – Niederlage') : '');
    const extra = g.extraWinners.map((id) => this.name(id));
    $('go-reason').textContent = g.reason + (extra.length ? ` Auch gewonnen (überlebt): ${extra.join(', ')}.` : '');
    const ul = $('go-roles');
    ul.innerHTML = '';
    for (const r of g.roles) {
      const li = document.createElement('li');
      if (!r.alive) li.classList.add('dead');
      const role = document.createElement('b');
      role.textContent = ROLES[r.role].name;
      role.style.color = ROLES[r.role].color;
      li.append(swatch(r.colorId), document.createTextNode(`${r.name}${r.alive ? '' : ' †'} – `), role);
      ul.append(li);
    }
    $('gameover').classList.remove('hidden');
    $('meeting').classList.add('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    this.onOverlayChange();
    sound.victory(won || extraMe);
    window.dispatchEvent(new CustomEvent('deception:gameover', { detail: { won: won || extraMe, role: this.you?.role, alive: this.you?.alive, winner: g.winner } }));
  }

  // ---------- Lobby-Einstellungen ----------
  private renderLobbySettings() {
    const box = $('lobby-settings');
    const s = this.state;
    if (!s || s.phase !== 'lobby') { box.innerHTML = ''; return; }
    const st = s.settings;
    const n = this.roster.filter((r) => r.connected).length;
    const host = this.isHost;
    const dis = host ? '' : 'disabled';
    const presetKey = Object.entries(PRESETS).find(([, p]) => p.settings.dayTime === st.dayTime && p.settings.nightTime === st.nightTime)?.[0] ?? '';
    const roleBoxes = OPTIONAL_ROLES.map((r) => `<label class="check"><input type="checkbox" data-role="${r}" ${st.roles[r] ? 'checked' : ''} ${dis}/> <span style="color:${ROLES[r].color}">${ROLES[r].name}</span></label>`).join('');
    box.innerHTML = `
      <div class="settings-grid">
        <label>Tempo<select id="set-preset" ${dis}>${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" ${k === presetKey ? 'selected' : ''}>${p.name}</option>`).join('')}${presetKey ? '' : '<option selected>Eigene</option>'}</select></label>
        <label>Wölfe<select id="set-wolves" ${dis}>${[0, 1, 2, 3].map((w) => `<option value="${w}" ${w === st.wolves ? 'selected' : ''}>${w === 0 ? 'Automatisch' : w}</option>`).join('')}</select></label>
        <label>Aufgaben pro Spieler<select id="set-tasks" ${dis}>${[3, 4, 5, 6, 7].map((t) => `<option value="${t}" ${t === st.tasksPerPlayer ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" id="set-taskwin" ${st.taskWin ? 'checked' : ''} ${dis}/> Sieg durch Aufgaben</label>
        <label class="check"><input type="checkbox" id="set-reveal" ${st.revealOnExile ? 'checked' : ''} ${dis}/> Rolle bei Verbannung zeigen</label>
        <label class="check"><input type="checkbox" id="set-anon" ${st.anonymousVotes ? 'checked' : ''} ${dis}/> Anonyme Abstimmung</label>
      </div>
      <p class="hint" style="text-align:left">Sonderrollen (je nach Spielerzahl; Narr & Überlebender ab 8):</p>
      <div class="role-grid">${roleBoxes}</div>
      <p class="hint">Tag ${st.dayTime} s · Nacht ${st.nightTime} s · Diskussion ${st.discussTime} s · Abstimmung ${st.voteTime} s</p>
      ${host ? `<div class="row"><button id="bot-minus" class="btn small">− Bot</button><button id="bot-plus" class="btn small">+ Bot</button></div>
      <button id="btn-start" class="btn primary" ${n < MIN_PLAYERS_TO_START ? 'disabled' : ''}>${n < MIN_PLAYERS_TO_START ? `Start ab ${MIN_PLAYERS_TO_START} Spielern (${n}/${MIN_PLAYERS_TO_START})` : `Runde starten (${n} Spieler)`}</button>`
        : '<p class="hint">Der Host stellt die Regeln ein und startet die Runde.</p>'}`;
    if (!host) return;
    const send = (patch: Partial<GameSettings>) => this.socket.emit('settings', patch);
    $('set-preset').addEventListener('change', (e) => { const p = PRESETS[(e.target as HTMLSelectElement).value]; if (p) send(p.settings); });
    $('set-wolves').addEventListener('change', (e) => send({ wolves: Number((e.target as HTMLSelectElement).value) }));
    $('set-tasks').addEventListener('change', (e) => send({ tasksPerPlayer: Number((e.target as HTMLSelectElement).value) }));
    $('set-taskwin').addEventListener('change', (e) => send({ taskWin: (e.target as HTMLInputElement).checked }));
    $('set-reveal').addEventListener('change', (e) => send({ revealOnExile: (e.target as HTMLInputElement).checked }));
    $('set-anon').addEventListener('change', (e) => send({ anonymousVotes: (e.target as HTMLInputElement).checked }));
    box.querySelectorAll<HTMLInputElement>('input[data-role]').forEach((el) => el.addEventListener('change', () => {
      send({ roles: { ...st.roles, [el.dataset.role!]: el.checked } });
    }));
    $('bot-plus').addEventListener('click', () => this.socket.emit('bots', 1));
    $('bot-minus').addEventListener('click', () => this.socket.emit('bots', -1));
    $('btn-start').addEventListener('click', () => { this.socket.emit('start'); $('players-panel').classList.add('hidden'); this.onOverlayChange(); });
  }
}

function swatch(colorId: number): HTMLElement {
  const c = PLAYER_COLORS[colorId] ?? PLAYER_COLORS[0];
  const sw = document.createElement('span');
  sw.className = 'swatch';
  sw.style.background = c.hex;
  sw.textContent = c.symbol;
  return sw;
}
function dist(a: { x: number; z: number }, b: { x: number; z: number }) { return Math.hypot(a.x - b.x, a.z - b.z); }
function escapeHtml(s: string) { return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); }
