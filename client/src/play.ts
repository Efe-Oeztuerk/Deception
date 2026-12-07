// Spielrunde im Client: Phasen-HUD, Rollenkarte, Aktionen, Meeting, Spielende, Host-Einstellungen.

import type { Socket } from 'socket.io-client';
import { MIN_PLAYERS_TO_START, PLAYER_COLORS } from '../../shared/constants';
import {
  BELL_POS, BELL_RANGE, DOOR_RANGE, DOORS, KILL_RANGE, PHASE_LABEL, PRESETS, ROLES, type GameSettings, type Phase,
} from '../../shared/game';
import {
  FLAG_GHOST, FLAG_WOLF, type ClientToServer, type GameEvent, type GameOverMsg, type PrivateState,
  type PublicState, type RosterEntry, type ServerToClient,
} from '../../shared/protocol';
import type { Game } from './game';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Sock = Socket<ServerToClient, ClientToServer>;

export class Play {
  state: PublicState | null = null;
  you: PrivateState | null = null;
  roster: RosterEntry[] = [];
  selfId = '';
  private lastPhase: Phase | null = null;
  private promptAction: (() => void) | null = null;
  private abilityAction: (() => void) | null = null;
  private revealUntil = 0;

  constructor(private socket: Sock, private game: Game, private toast: (t: string, kind?: string) => void, private onOverlayChange: () => void) {
    socket.on('state', (s) => this.onState(s));
    socket.on('you', (p) => {
      const hadRole = !!this.you?.role;
      this.you = p;
      if (!hadRole && p.role && this.phase === 'reveal') this.showReveal(this.state ? this.state.endsAt - this.game.serverNow() : 6000);
      this.renderYou();
      this.renderMeeting();
    });
    socket.on('bodies', (b) => game.setBodies(b, this.roster));
    socket.on('event', (e) => this.onEvent(e));
    socket.on('gameover', (g) => this.onGameOver(g));
    socket.on('teleport', (t) => game.teleport(t.x, t.z, t.yaw));

    $('btn-skip').addEventListener('click', () => this.vote('skip'));
    $('btn-close-picker').addEventListener('click', () => this.closePicker());
    $('btn-leave-home').addEventListener('click', () => socket.emit('action', { type: 'leaveHome' }));
    $('btn-role').addEventListener('click', () => this.showReveal(4000));
    $('btn-act').addEventListener('touchstart', (e) => { e.preventDefault(); this.interact(); });
    $('btn-ability').addEventListener('touchstart', (e) => { e.preventDefault(); this.ability(); });
    setInterval(() => this.frame(), 100);
  }

  get phase(): Phase { return this.state?.phase ?? 'lobby'; }
  get isHost() { return this.roster.find((r) => r.id === this.selfId)?.isHost ?? false; }
  get inRound() { return !['lobby', 'gameover'].includes(this.phase); }
  get isMeeting() { return ['discussion', 'voting', 'result'].includes(this.phase); }

  /** Braucht die Oberfläche gerade die Maus (keine Kamera-Steuerung)? */
  needsCursor(): boolean {
    return this.isMeeting || !$('picker').classList.contains('hidden') || !$('reveal').classList.contains('hidden') || !$('gameover').classList.contains('hidden')
      || !$('players-panel').classList.contains('hidden')
      || (this.you?.home ?? false);
  }

  reset(selfId: string) {
    this.selfId = selfId;
    this.state = null; this.you = null; this.lastPhase = null;
    for (const id of ['reveal', 'meeting', 'picker', 'gameover', 'home-overlay']) $(id).classList.add('hidden');
  }

  onRoster(r: RosterEntry[]) {
    this.roster = r;
    this.renderLobbySettings();
    this.renderMeeting();
  }

  name(id: string) { return this.roster.find((r) => r.id === id)?.name ?? 'Unbekannt'; }
  color(id: string) { return PLAYER_COLORS[this.roster.find((r) => r.id === id)?.colorId ?? 0]; }

  // ---------- Zustand ----------
  private onState(s: PublicState) {
    const prev = this.lastPhase;
    this.state = s;
    this.lastPhase = s.phase;
    this.game.setPhase(s.phase);
    if (prev !== s.phase) this.onPhaseChange(prev, s.phase);
    this.renderMeeting();
    this.renderLobbySettings();
    this.renderYou();
  }

  private onPhaseChange(_prev: Phase | null, phase: Phase) {
    this.closePicker();
    if (phase === 'reveal') this.you = null; // neue Rolle kommt gleich
    if (phase === 'lobby') { $('gameover').classList.add('hidden'); $('btn-role').classList.add('hidden'); }
    if (phase === 'night' && this.you?.role === 'wolf' && this.you.alive) this.toast('Die Jagd beginnt. [F] greift an.', 'warn');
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
    if (home) {
      $('home-text').textContent = this.phase === 'night'
        ? `Haus ${this.myHouse() + 1}. Hier bist du sicher – solange niemand die Tür aufbricht.${y?.role === 'seer' || y?.role === 'guardian' ? ' [F] nutzt deine Fähigkeit.' : ''}`
        : `Haus ${this.myHouse() + 1}. Warte auf die Nacht …`;
    }
    this.game.frozen = home || this.isMeeting || this.phase === 'reveal' || this.phase === 'morning';
    this.onOverlayChange();
  }

  private myHouse() { return this.roster.find((r) => r.id === this.selfId)?.houseId ?? 0; }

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
    $('reveal-team').textContent = role === 'wolf' ? (mates.length ? `Dein Rudel: ${mates.join(', ')}` : 'Du jagst allein.') : '';
    $('reveal').classList.remove('hidden');
    this.revealUntil = Date.now() + Math.max(2500, ms);
    this.onOverlayChange();
  }

  // ---------- jede 100 ms ----------
  private frame() {
    if (this.revealUntil && Date.now() > this.revealUntil) { this.revealUntil = 0; $('reveal').classList.add('hidden'); this.onOverlayChange(); }
    this.renderTimer();
    this.updatePrompt();
  }

  private renderTimer() {
    const s = this.state;
    if (!s || s.phase === 'lobby') { $('hud-timer').textContent = ''; return; }
    const icon: Partial<Record<Phase, string>> = { day: '☀', dusk: '🌇', night: '🌙', morning: '🌅', discussion: '🔔', voting: '🗳', result: '⚖', gameover: '🏁', reveal: '🃏' };
    $('hud-phase-icon').textContent = icon[s.phase] ?? '☀';
    $('hud-phase').textContent = s.phase === 'day' ? `Tag ${s.round}` : PHASE_LABEL[s.phase];
    const left = Math.max(0, Math.ceil((s.endsAt - this.game.serverNow()) / 1000));
    $('hud-timer').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    const sub = $('hud-sub');
    let text = '';
    if (s.phase === 'night' && this.you?.role === 'wolf' && this.you.alive) {
      const cd = Math.ceil((this.you.killReadyAt - this.game.serverNow()) / 1000);
      text = this.you.killsLeft <= 0 ? 'Genug gejagt für heute Nacht' : cd > 0 ? `Angriff bereit in ${cd} s` : 'Angriff bereit';
    }
    sub.textContent = text;
    sub.classList.toggle('hidden', !text);
  }

  // ---------- Aktionen ----------
  private updatePrompt() {
    const s = this.state, y = this.you;
    this.promptAction = null;
    this.abilityAction = null;
    let text = '';
    if (s && y && y.alive && this.inRound && !this.isMeeting) {
      const pos = { x: this.game.x, z: this.game.z };
      const myDoor = DOORS[this.myHouse()];
      if (y.home) {
        if (s.phase === 'night' && !y.abilityUsed && (y.role === 'seer' || y.role === 'guardian')) {
          this.abilityAction = () => this.openPicker();
        }
        this.promptAction = () => this.socket.emit('action', { type: 'leaveHome' });
      } else if (s.phase === 'day' && dist(pos, BELL_POS) < BELL_RANGE - 0.3 && (s.bellsLeft[this.selfId] ?? 0) > 0) {
        text = '<kbd>E</kbd> Glocke läuten (Notfall-Meeting)';
        this.promptAction = () => this.socket.emit('action', { type: 'bell' });
      } else if ((s.phase === 'dusk' || (s.phase === 'night' && y.role !== 'wolf')) && myDoor && dist(pos, myDoor) < DOOR_RANGE - 0.2) {
        text = '<kbd>E</kbd> Nach Hause gehen';
        this.promptAction = () => this.socket.emit('action', { type: 'home' });
      }
      if (s.phase === 'night' && y.role === 'wolf') {
        const prey = this.game.visiblePlayers()
          .filter((p) => !(p.flags & (FLAG_WOLF | FLAG_GHOST)) && !y.wolves.includes(p.id))
          .map((p) => ({ p, d: dist(pos, p) }))
          .sort((a, b) => a.d - b.d)[0];
        if (prey && prey.d < KILL_RANGE) {
          text = `<kbd>F</kbd> ${escapeHtml(this.name(prey.p.id))} angreifen`;
          this.abilityAction = () => this.socket.emit('action', { type: 'kill', target: prey.p.id });
        } else {
          const door = DOORS.find((d) => dist(pos, d) < DOOR_RANGE && d.houseId !== this.myHouse());
          if (door) {
            text = `<kbd>F</kbd> Tür von Haus ${door.houseId + 1} aufbrechen`;
            this.abilityAction = () => this.socket.emit('action', { type: 'break', houseId: door.houseId });
          }
        }
      }
      if (s.phase === 'night' && !y.abilityUsed && (y.role === 'seer' || y.role === 'guardian') && !y.home) {
        text = text || `<kbd>F</kbd> ${y.role === 'seer' ? 'Kristallkugel befragen' : 'Haus verbarrikadieren'}`;
        this.abilityAction = this.abilityAction ?? (() => this.openPicker());
      }
    }
    const el = $('prompt');
    el.innerHTML = text;
    el.classList.toggle('hidden', !text);
  }

  interact() { this.promptAction?.(); }
  ability() { this.abilityAction?.(); }

  private openPicker() {
    const y = this.you;
    if (!y?.role) return;
    const isSeer = y.role === 'seer';
    $('picker-title').textContent = isSeer ? 'Wen willst du prüfen?' : 'Welches Haus beschützt du heute Nacht?';
    const list = $('picker-list');
    list.innerHTML = '';
    const alive = this.state?.alive ?? [];
    for (const r of this.roster) {
      if (!alive.includes(r.id)) continue;
      if (isSeer && r.id === this.selfId) continue;
      const b = document.createElement('button');
      b.append(swatch(r.colorId), document.createTextNode(isSeer ? r.name : `Haus ${r.houseId + 1} – ${r.name}${r.id === this.selfId ? ' (du)' : ''}`));
      if (!isSeer && r.id === y.lastGuarded) { b.disabled = true; b.title = 'Letzte Nacht schon beschützt'; }
      b.addEventListener('click', () => {
        this.socket.emit('action', isSeer ? { type: 'seer', target: r.id } : { type: 'guard', target: r.id });
        this.closePicker();
      });
      list.append(b);
    }
    $('picker').classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    this.onOverlayChange();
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
  private myVote: string | null = null;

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
        ? `${this.name(s.result.exiled)} wird verbannt${s.result.role ? ` – ${s.result.role === 'wolf' ? 'ein Wolf!' : `kein Wolf (${ROLES[s.result.role].name})`}` : '.'}`
        : 'Niemand wird verbannt.';
    }
    $('meeting-sub').textContent = sub;
    const grid = $('meeting-grid');
    grid.innerHTML = '';
    const alive = new Set(s.alive);
    const voted = new Set(s.voted ?? []);
    const canVote = s.phase === 'voting' && !!this.you?.alive;
    for (const r of this.roster) {
      if (!r.connected && !alive.has(r.id) && !this.you?.role) continue;
      const card = document.createElement('button');
      card.className = 'vote-card';
      if (!alive.has(r.id) && !(s.result?.exiled === r.id)) card.classList.add('dead');
      if (this.myVote === r.id) card.classList.add('mine');
      if (s.result?.exiled === r.id) card.classList.add('exiled');
      card.append(swatch(r.colorId), document.createTextNode(r.name + (r.id === this.selfId ? ' (du)' : '')));
      const badge = document.createElement('span');
      badge.className = 'badge';
      if (s.phase === 'result' && s.result) badge.textContent = `${s.result.tally[r.id] ?? 0} ${(s.result.tally[r.id] ?? 0) === 1 ? 'Stimme' : 'Stimmen'}`;
      else if (m?.caller === r.id) badge.textContent = '🔔';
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
    this.toast(e.text, e.kind);
  }

  private onGameOver(g: GameOverMsg) {
    const villageWon = g.winner === 'village';
    const myTeam = this.you?.team;
    $('go-title').textContent = (villageWon ? '🏡 Das Dorf gewinnt!' : '🐺 Die Wölfe gewinnen!') + (myTeam ? (myTeam === g.winner ? ' – Sieg!' : ' – Niederlage') : '');
    $('go-reason').textContent = g.reason;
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
    box.innerHTML = `
      <div class="settings-grid">
        <label>Tempo<select id="set-preset" ${dis}>${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" ${k === presetKey ? 'selected' : ''}>${p.name}</option>`).join('')}${presetKey ? '' : '<option selected>Eigene</option>'}</select></label>
        <label>Wölfe<select id="set-wolves" ${dis}>${[0, 1, 2, 3].map((w) => `<option value="${w}" ${w === st.wolves ? 'selected' : ''}>${w === 0 ? 'Automatisch' : w}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" id="set-seer" ${st.seer ? 'checked' : ''} ${dis}/> Seher</label>
        <label class="check"><input type="checkbox" id="set-guardian" ${st.guardian ? 'checked' : ''} ${dis}/> Wächter</label>
        <label class="check"><input type="checkbox" id="set-reveal" ${st.revealOnExile ? 'checked' : ''} ${dis}/> Rolle bei Verbannung zeigen</label>
        <label class="check"><input type="checkbox" id="set-anon" ${st.anonymousVotes ? 'checked' : ''} ${dis}/> Anonyme Abstimmung</label>
      </div>
      <p class="hint">Tag ${st.dayTime} s · Nacht ${st.nightTime} s · Diskussion ${st.discussTime} s · Abstimmung ${st.voteTime} s</p>
      ${host ? `<div class="row"><button id="bot-minus" class="btn small">− Bot</button><button id="bot-plus" class="btn small">+ Bot</button></div>
      <button id="btn-start" class="btn primary" ${n < MIN_PLAYERS_TO_START ? 'disabled' : ''}>${n < MIN_PLAYERS_TO_START ? `Start ab ${MIN_PLAYERS_TO_START} Spielern (${n}/${MIN_PLAYERS_TO_START})` : `Runde starten (${n} Spieler)`}</button>`
        : '<p class="hint">Der Host stellt die Regeln ein und startet die Runde.</p>'}`;
    if (!host) return;
    const send = (patch: Partial<GameSettings>) => this.socket.emit('settings', patch);
    $('set-preset').addEventListener('change', (e) => { const p = PRESETS[(e.target as HTMLSelectElement).value]; if (p) send(p.settings); });
    $('set-wolves').addEventListener('change', (e) => send({ wolves: Number((e.target as HTMLSelectElement).value) }));
    $('set-seer').addEventListener('change', (e) => send({ seer: (e.target as HTMLInputElement).checked }));
    $('set-guardian').addEventListener('change', (e) => send({ guardian: (e.target as HTMLInputElement).checked }));
    $('set-reveal').addEventListener('change', (e) => send({ revealOnExile: (e.target as HTMLInputElement).checked }));
    $('set-anon').addEventListener('change', (e) => send({ anonymousVotes: (e.target as HTMLInputElement).checked }));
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
