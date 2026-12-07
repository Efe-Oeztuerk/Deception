// Einstieg: Menü, Verbindung zum Server, HUD und Chat.

import { io, type Socket } from 'socket.io-client';
import { PLAYER_COLORS } from '../../shared/constants';
import type {
  ChatMsg, ClientToServer, JoinResponse, JoinResult, RosterEntry, ServerToClient,
} from '../../shared/protocol';
import { Game } from './game';
import { loadAssets } from './assets';
import { sound } from './sound';
import { Voice } from './voice';
import { setupGuide } from './guide';
import { setupAccount } from './account';
import { Play } from './play';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const socket: Socket<ServerToClient, ClientToServer> = io({ transports: ['websocket', 'polling'] });

const SESSION_KEY = 'deception.session';
const NAME_KEY = 'deception.name';
const SETTINGS_KEY = 'deception.settings';

interface Session { code: string; token: string }
let session: Session | null = loadJSON<Session>(SESSION_KEY, sessionStorage);
let selfId = '';
let roster: RosterEntry[] = [];
let inGame = false;

const game = new Game($('game'), {
  sendInput: (m) => socket.volatile.emit('input', m),
  onZone: (name) => { $('hud-zone').textContent = name; },
  onStamina: (f) => {
    $('stamina-fill').style.width = `${Math.round(f * 100)}%`;
    ($('stamina-fill').parentElement as HTMLElement).style.opacity = f >= 0.999 ? '0' : '1';
  },
});

const play = new Play(socket, game, (t, k) => toast(t, k), () => updateCursorOverlay());
const voice = new Voice(socket);
setupGuide();
if ('serviceWorker' in navigator && location.hostname !== 'localhost') {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

// ---------- Einstellungen ----------
interface Settings { sens: number; fov: number; bob: boolean; shadows: boolean; vol: number; amb: number; vvol: number; ptt: boolean }
const settings: Settings = { sens: 1, fov: 80, bob: true, shadows: true, vol: 0.8, amb: 0.5, vvol: 1, ptt: false, ...loadJSON<Settings>(SETTINGS_KEY, localStorage) };
function applySettings() {
  game.input.sensitivity = settings.sens;
  game.setFov(settings.fov);
  game.bobEnabled = settings.bob;
  game.setShadows(settings.shadows);
  ($('sens') as HTMLInputElement).value = String(settings.sens);
  ($('fov') as HTMLInputElement).value = String(settings.fov);
  ($('bob') as HTMLInputElement).checked = settings.bob;
  ($('shadows') as HTMLInputElement).checked = settings.shadows;
  $('sens-val').textContent = settings.sens.toFixed(1);
  $('fov-val').textContent = `${settings.fov}°`;
  ($('vol') as HTMLInputElement).value = String(settings.vol);
  ($('amb') as HTMLInputElement).value = String(settings.amb);
  $('vol-val').textContent = `${Math.round(settings.vol * 100)} %`;
  $('amb-val').textContent = `${Math.round(settings.amb * 100)} %`;
  ($('vvol') as HTMLInputElement).value = String(settings.vvol);
  ($('ptt') as HTMLInputElement).checked = settings.ptt;
  $('vvol-val').textContent = `${Math.round(settings.vvol * 100)} %`;
  voice.volume = settings.vvol;
  voice.pushToTalk = settings.ptt;
  sound.volume.master = settings.vol;
  sound.volume.ambience = settings.amb;
  sound.applyVolume();
  saveJSON(SETTINGS_KEY, settings, localStorage);
}
$('sens').addEventListener('input', (e) => { settings.sens = Number((e.target as HTMLInputElement).value); applySettings(); });
$('fov').addEventListener('input', (e) => { settings.fov = Number((e.target as HTMLInputElement).value); applySettings(); });
$('vvol').addEventListener('input', (e) => { settings.vvol = Number((e.target as HTMLInputElement).value); applySettings(); });
$('ptt').addEventListener('change', (e) => { settings.ptt = (e.target as HTMLInputElement).checked; applySettings(); });
$('btn-voice').addEventListener('click', async () => {
  if (voice.enabled) { voice.disable(); toast('Sprachchat aus'); }
  else {
    const err = await voice.enable();
    if (err) { toast(err, 'warn'); return; }
    voice.onRoster(roster, selfId);
    toast(settings.ptt ? 'Sprachchat an – Taste V halten zum Sprechen' : 'Sprachchat an – Leute in deiner Nähe hören dich');
  }
  renderVoiceBtn();
});
function renderVoiceBtn() {
  const b = $('btn-voice');
  b.textContent = voice.enabled ? `🎤 an (${voice.connectedCount()})` : '🎤 Sprachchat';
  b.classList.toggle('on', voice.enabled);
}
setInterval(() => {
  if (!inGame) return;
  voice.update({
    selfId, state: play.state, you: play.you, roster,
    self: { x: game.x, z: game.z, yaw: game.yaw },
    others: () => game.visiblePlayers(),
  });
  const box = $('speaking');
  const names = [...voice.speaking].map((id) => roster.find((r) => r.id === id)).filter(Boolean) as RosterEntry[];
  box.innerHTML = '';
  for (const r of names) {
    const d = document.createElement('div');
    d.textContent = `🔊 ${r.name}${r.id === selfId ? ' (du)' : ''}`;
    d.style.borderColor = PLAYER_COLORS[r.colorId]?.hex ?? '#9ccc65';
    box.append(d);
  }
  renderVoiceBtn();
}, 80);
$('vol').addEventListener('input', (e) => { settings.vol = Number((e.target as HTMLInputElement).value); applySettings(); });
$('amb').addEventListener('input', (e) => { settings.amb = Number((e.target as HTMLInputElement).value); applySettings(); });
const unlockAudio = () => { sound.unlock(); sound.applyVolume(); if (inGame) sound.setAmbience('day'); };
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });
$('bob').addEventListener('change', (e) => { settings.bob = (e.target as HTMLInputElement).checked; applySettings(); });
$('shadows').addEventListener('change', (e) => { settings.shadows = (e.target as HTMLInputElement).checked; applySettings(); });
applySettings();

// ---------- Menü ----------
const nameInput = $('name-input') as HTMLInputElement;
const codeInput = $('code-input') as HTMLInputElement;
nameInput.value = localStorage.getItem(NAME_KEY) ?? '';
const urlCode = new URLSearchParams(location.search).get('code');
if (urlCode) codeInput.value = urlCode.toUpperCase().slice(0, 4);

function menuError(msg: string) { $('menu-error').textContent = msg; }
const MODEL_KEY = 'deception.model';
let model = Number(localStorage.getItem(MODEL_KEY) ?? Math.floor(Math.random() * 9)) || 0;
if (model >= 9) model = 0;
function renderCharSelect() {
  document.querySelectorAll<HTMLButtonElement>('#char-select button').forEach((b) => b.classList.toggle('on', Number(b.dataset.model) === model));
}
document.querySelectorAll<HTMLButtonElement>('#char-select button').forEach((b) => b.addEventListener('click', () => {
  model = Number(b.dataset.model);
  localStorage.setItem(MODEL_KEY, String(model));
  renderCharSelect();
}));
renderCharSelect();

// 3D-Modelle laden (Menü-Knöpfe warten darauf, höchstens 25 s)
const playButtons = [$('btn-create'), $('btn-join')] as HTMLButtonElement[];
playButtons.forEach((b) => { b.disabled = true; });
const enableButtons = () => playButtons.forEach((b) => { b.disabled = false; });
const loadTimeout = setTimeout(() => { $('load-status').textContent = 'Modelle laden langsam – du kannst trotzdem schon spielen.'; enableButtons(); }, 25_000);
loadAssets((f) => { $('load-status').textContent = `Lade das Dorf … ${Math.round(f * 100)} %`; }).then((assets) => {
  clearTimeout(loadTimeout);
  if (assets) game.setAssets(assets);
  $('load-status').textContent = assets ? 'Bereit.' : 'Modelle nicht geladen – einfache Grafik aktiv.';
  enableButtons();
});

function getName(): string | null {
  const n = nameInput.value.trim();
  if (!n) { menuError('Bitte gib zuerst einen Namen ein.'); nameInput.focus(); return null; }
  localStorage.setItem(NAME_KEY, n);
  return n;
}

$('btn-create').addEventListener('click', () => {
  const name = getName();
  if (!name) return;
  menuError('');
  socket.emit('create', { name, model }, handleJoin);
});
$('btn-join').addEventListener('click', join);
setupAccount(socket, {
  joinLobby: (code) => { codeInput.value = code; join(); },
  suggestName: (n) => { if (!nameInput.value.trim()) { nameInput.value = n.slice(0, 16); localStorage.setItem(NAME_KEY, nameInput.value); } },
  toast: (t) => toast(t),
});
codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') (codeInput.value ? join() : $('btn-create').click()); });
function join() {
  const name = getName();
  if (!name) return;
  const code = codeInput.value.trim().toUpperCase();
  if (code.length !== 4) { menuError('Der Lobby-Code hat 4 Zeichen.'); return; }
  menuError('');
  socket.emit('join', { code, name, model }, handleJoin);
}

function handleJoin(r: JoinResponse) {
  if (!r.ok) {
    menuError(r.error);
    if (session) { session = null; sessionStorage.removeItem(SESSION_KEY); }
    showMenu();
    return;
  }
  enterGame(r);
}

function enterGame(r: JoinResult) {
  selfId = r.selfId;
  session = { code: r.code, token: r.token };
  saveJSON(SESSION_KEY, session, sessionStorage);
  history.replaceState(null, '', `?code=${r.code}`);
  $('hud-code').textContent = r.code;
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (game.input.isTouch) $('touch-ui').classList.remove('hidden');
  if (!inGame) $('chat-log').innerHTML = '';
  inGame = true;
  play.reset(r.selfId);
  game.start(r.selfId, r.spawn);
  sound.unlock();
  sound.setAmbience('day');
  updateRoster(r.roster);
  if (!game.input.isTouch && !game.input.locked) $('click-to-play').classList.remove('hidden');
}

function showMenu() {
  inGame = false;
  voice.disable();
  sound.setAmbience('off');
  game.stop();
  $('menu').classList.remove('hidden');
  $('hud').classList.add('hidden');
  $('click-to-play').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('players-panel').classList.add('hidden');
  history.replaceState(null, '', location.pathname);
}

// ---------- Socket-Ereignisse ----------
socket.on('connect', () => {
  if (session) socket.emit('rejoin', session, handleJoin);
});
socket.on('disconnect', () => { if (inGame) toast('Verbindung verloren – versuche es erneut …'); });
socket.on('roster', updateRoster);
socket.on('snap', (s) => game.applySnapshot(s));
socket.on('correct', (c) => game.applyCorrection(c));
socket.on('chat', addChat);

function updateRoster(r: RosterEntry[]) {
  roster = r;
  voice.onRoster(r, selfId);
  game.applyRoster(r);
  play.onRoster(r);
  $('hud-count').textContent = String(r.filter((p) => p.connected).length);
  const list = $('players-list');
  list.innerHTML = '';
  for (const p of r) {
    const c = PLAYER_COLORS[p.colorId];
    const li = document.createElement('li');
    if (!p.connected) li.classList.add('offline');
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = c.hex;
    sw.textContent = c.symbol;
    const name = document.createElement('span');
    name.textContent = `${p.name}${p.id === selfId ? ' (du)' : ''}`;
    if (p.id === selfId) name.classList.add('you');
    const extra = document.createElement('span');
    extra.style.marginLeft = 'auto';
    extra.style.color = 'var(--muted)';
    extra.textContent = `${p.isHost ? '👑 ' : ''}${p.isBot ? '🤖 ' : ''}Haus ${p.houseId + 1}${p.connected ? '' : ' · getrennt'}`;
    li.append(sw, name, extra);
    list.append(li);
  }
  const connected = r.filter((p) => p.connected).length;
  if (play.phase === 'lobby') $('hud-phase').textContent = connected >= 6
    ? 'Lobby – genug Spieler für eine Runde'
    : `Lobby – noch ${6 - connected} Spieler bis zum Start`;
}

// ---------- Chat ----------
const chatInput = $('chat-input') as HTMLInputElement;
function addChat(m: ChatMsg) {
  const div = document.createElement('div');
  if (m.system) {
    div.className = 'sys';
    div.textContent = m.text;
  } else {
    const who = document.createElement('b');
    const c = PLAYER_COLORS[m.colorId];
    who.style.color = c?.hex ?? '#fff';
    const prefix = m.channel === 'dead' ? '👻 ' : m.channel === 'wolves' ? '🐺 ' : '';
    who.textContent = `${prefix}${c?.symbol ?? ''} ${m.name}: `;
    div.append(who, document.createTextNode(m.text));
  }
  const log = $('chat-log');
  log.append(div);
  while (log.children.length > 40) log.firstChild?.remove();
}
function openChat() {
  chatInput.classList.remove('hidden');
  $('chat').classList.add('open');
  game.input.enabled = false;
  game.input.clearKeys();
  if (document.pointerLockElement) document.exitPointerLock();
  setTimeout(() => chatInput.focus(), 0);
}
function closeChat() {
  chatInput.value = '';
  chatInput.classList.add('hidden');
  $('chat').classList.remove('open');
  game.input.enabled = true;
  chatInput.blur();
  if (!game.input.isTouch && !play.needsCursor()) game.input.requestLock();
}
chatInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    const t = chatInput.value.trim();
    if (t) socket.emit('chat', t);
    closeChat();
  } else if (e.key === 'Escape') closeChat();
});
$('btn-chat').addEventListener('click', openChat);

// ---------- Tastatur im Spiel ----------
window.addEventListener('keydown', (e) => {
  if (!inGame || document.activeElement === chatInput) return;
  if (e.code === 'KeyT' || e.code === 'Enter') { e.preventDefault(); openChat(); }
  if (e.code === 'Tab') { e.preventDefault(); togglePlayers(); }
  if (e.code === 'KeyN' && play.phase === 'lobby') toast(game.toggleNightPreview() ? 'Nacht-Vorschau an' : 'Tag');
  if (play.minigame.active) { if (e.code === 'Escape') play.cancelMinigame(); return; }
  if (e.repeat) return;
  if (e.code === 'KeyE') play.interact();
  if (e.code === 'KeyF') play.ability();
  if (e.code === 'KeyB') play.bite();
  if (e.code === 'KeyQ') play.openSabotage();
  if (e.code === 'KeyM') play.map.toggle();
});
window.addEventListener('keydown', (e) => { if (e.code === 'KeyV' && document.activeElement !== chatInput) voice.pttDown = true; });
window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyV') voice.pttDown = false;
  if (e.code === 'KeyE') play.release();
});

// ---------- Pointer Lock / Pause ----------
const canvas = game.renderer.domElement;
$('click-to-play').addEventListener('click', () => game.input.requestLock());
canvas.addEventListener('click', () => { if (inGame && !game.input.locked && !play.needsCursor()) game.input.requestLock(); });
document.addEventListener('pointerlockchange', () => updateCursorOverlay());
function updateCursorOverlay() {
  if (!inGame || game.input.isTouch) return;
  const cursor = play.needsCursor();
  if (cursor && document.pointerLockElement) document.exitPointerLock();
  const locked = game.input.locked;
  const chatOpen = !chatInput.classList.contains('hidden');
  const paused = !$('pause').classList.contains('hidden');
  $('click-to-play').classList.toggle('hidden', locked || chatOpen || paused || cursor);
}
$('btn-menu').addEventListener('click', openPause);
function openPause() {
  if (document.pointerLockElement) document.exitPointerLock();
  $('pause').classList.remove('hidden');
  $('click-to-play').classList.add('hidden');
  game.input.enabled = false;
}
$('btn-resume').addEventListener('click', () => {
  $('pause').classList.add('hidden');
  game.input.enabled = true;
  if (!play.needsCursor()) game.input.requestLock();
});
$('btn-leave').addEventListener('click', () => {
  socket.emit('leave');
  session = null;
  sessionStorage.removeItem(SESSION_KEY);
  showMenu();
});
$('btn-players').addEventListener('click', togglePlayers);
$('btn-close-players').addEventListener('click', () => { $('players-panel').classList.add('hidden'); updateCursorOverlay(); });
function togglePlayers() {
  $('players-panel').classList.toggle('hidden');
  updateCursorOverlay();
}
$('btn-copy').addEventListener('click', async () => {
  const link = `${location.origin}/?code=${session?.code ?? ''}`;
  try { await navigator.clipboard.writeText(link); toast('Einladungslink kopiert'); }
  catch { toast(link); }
});

// Touch-Knöpfe
const sprintBtn = $('btn-sprint'), sneakBtn = $('btn-sneak');
sprintBtn.addEventListener('touchstart', (e) => { e.preventDefault(); game.input.touchSprint = !game.input.touchSprint; game.input.touchSneak = false; syncTouchBtns(); });
sneakBtn.addEventListener('touchstart', (e) => { e.preventDefault(); game.input.touchSneak = !game.input.touchSneak; game.input.touchSprint = false; syncTouchBtns(); });
function syncTouchBtns() {
  sprintBtn.classList.toggle('active', game.input.touchSprint);
  sneakBtn.classList.toggle('active', game.input.touchSneak);
}

// ---------- Helfer ----------
let toastTimer = 0;
function toast(text: string, kind = '') {
  const t = $('toast');
  t.textContent = text;
  t.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.add('hidden'), kind === 'noise' || kind === 'warn' ? 4000 : 2800);
}
function loadJSON<T>(key: string, store: Storage): T | null {
  try { const v = store.getItem(key); return v ? (JSON.parse(v) as T) : null; } catch { return null; }
}
function saveJSON(key: string, v: unknown, store: Storage) {
  try { store.setItem(key, JSON.stringify(v)); } catch { /* privater Modus */ }
}

// Für automatische Tests
(window as unknown as { __deception: unknown }).__deception = { game, socket, play, voice, get roster() { return roster; } };
