// Anleitung, Rollenübersicht und persönliche Statistik (lokal im Browser gespeichert).

import { ROLES, type Role } from '../../shared/game';

const STATS_KEY = 'deception.stats';

interface Stats {
  games: number;
  wins: number;
  survived: number;
  byTeam: Record<string, { games: number; wins: number }>;
  roles: Partial<Record<Role, number>>;
}

function loadStats(): Stats {
  try {
    const s = JSON.parse(localStorage.getItem(STATS_KEY) ?? '');
    if (s && typeof s.games === 'number') return s;
  } catch { /* leer */ }
  return { games: 0, wins: 0, survived: 0, byTeam: {}, roles: {} };
}

export function recordGame(role: Role | null | undefined, won: boolean, alive: boolean) {
  if (!role) return;
  const s = loadStats();
  s.games++;
  if (won) s.wins++;
  if (alive) s.survived++;
  const team = ROLES[role].team;
  s.byTeam[team] = s.byTeam[team] ?? { games: 0, wins: 0 };
  s.byTeam[team].games++;
  if (won) s.byTeam[team].wins++;
  s.roles[role] = (s.roles[role] ?? 0) + 1;
  localStorage.setItem(STATS_KEY, JSON.stringify(s));
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '–');

export function setupGuide() {
  const root = document.getElementById('guide')!;
  const body = document.getElementById('guide-body')!;
  const tabs = root.querySelectorAll<HTMLButtonElement>('.guide-tabs button');
  const show = (tab: string) => {
    tabs.forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
    body.innerHTML = tab === 'rules' ? RULES : tab === 'roles' ? rolesHtml() : statsHtml();
  };
  tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.tab!)));
  document.getElementById('btn-guide')!.addEventListener('click', () => { show('rules'); root.classList.remove('hidden'); });
  document.getElementById('btn-close-guide')!.addEventListener('click', () => root.classList.add('hidden'));
  window.addEventListener('deception:gameover', (e) => {
    const d = (e as CustomEvent).detail as { won: boolean; role: Role; alive: boolean };
    recordGame(d.role, d.won, d.alive);
  });
}

function rolesHtml(): string {
  const groups: [string, string][] = [['village', 'Dorf'], ['wolves', 'Wölfe'], ['neutral', 'Neutral']];
  return groups.map(([team, title]) => `<h4>${title}</h4>${(Object.keys(ROLES) as Role[]).filter((r) => ROLES[r].team === team).map((r) => {
    const i = ROLES[r];
    return `<div class="g-role"><b style="color:${i.color}">${i.name}</b> – ${i.short}<br><span>${i.ability ?? i.goal}</span></div>`;
  }).join('')}`).join('');
}

function statsHtml(): string {
  const s = loadStats();
  const team = (t: string, label: string) => {
    const x = s.byTeam[t] ?? { games: 0, wins: 0 };
    return `<tr><td>${label}</td><td>${x.games}</td><td>${x.wins}</td><td>${pct(x.wins, x.games)}</td></tr>`;
  };
  const roles = (Object.entries(s.roles) as [Role, number][]).sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `<span class="chip" style="color:${ROLES[r].color}">${ROLES[r].name} × ${n}</span>`).join(' ');
  return `<div class="g-stats">
    <div><b>${s.games}</b><span>Runden</span></div>
    <div><b>${s.wins}</b><span>Siege</span></div>
    <div><b>${pct(s.wins, s.games)}</b><span>Siegquote</span></div>
    <div><b>${pct(s.survived, s.games)}</b><span>überlebt</span></div>
  </div>
  <table class="g-table"><tr><th>Team</th><th>Runden</th><th>Siege</th><th>Quote</th></tr>
  ${team('village', 'Dorf')}${team('wolves', 'Wölfe')}${team('neutral', 'Neutral')}</table>
  <p>${roles || 'Noch keine Rollen gespielt.'}</p>
  <p class="hint">Die Statistik wird in diesem Browser gespeichert.</p>`;
}

const RULES = `
<h4>Worum geht's?</h4>
<p>Im Dorf Düsterwald verstecken sich Wölfe zwischen den Bewohnern. Tags erledigt das Dorf Aufgaben, nachts jagen die Wölfe. Jeden Morgen und bei jedem Notruf wird diskutiert und abgestimmt, wer das Dorf verlassen muss.</p>
<h4>Ablauf einer Runde</h4>
<ol>
  <li><b>Rollenkarte</b> – nur du kennst deine Rolle. Wölfe kennen ihr Rudel.</li>
  <li><b>Tag</b> – Aufgaben an den gelben Markierungen erledigen (E). Wölfe tun nur so und sabotieren (Q). Die Glocke am Marktplatz ruft ein Notfall-Meeting (1× pro Spieler).</li>
  <li><b>Dämmerung</b> – geh zu deinem Haus (Nummer am Haus, in der Spielerliste und auf der Karte) und drück E an der Tür.</li>
  <li><b>Nacht</b> – zu Hause bist du sicher, solange niemand die Tür aufbricht. Wer draußen bleibt, kann direkt angegriffen werden. Sonderrollen nutzen ihre Fähigkeit (F).</li>
  <li><b>Morgen</b> – alle treffen sich am Brunnen, die Toten werden verkündet, dann wird diskutiert und abgestimmt.</li>
</ol>
<h4>Gewinnen</h4>
<p><b>Dorf:</b> alle Wölfe verbannt – oder alle Aufgaben erledigt (Fortschrittsbalken oben).<br>
<b>Wölfe:</b> so viele wie der Rest des Dorfes – oder der vergiftete Brunnen wird nicht rechtzeitig repariert.<br>
<b>Narr:</b> wird verbannt. <b>Überlebender:</b> lebt am Ende.</p>
<h4>Nach dem Tod</h4>
<p>Du wirst zum Geist: unsichtbar für Lebende, gehst durch Wände, erledigst weiter Aufgaben und redest nur mit anderen Geistern.</p>
<h4>Steuerung</h4>
<table class="g-table">
<tr><td>WASD / Joystick</td><td>laufen</td></tr>
<tr><td>Shift / Sprint-Knopf</td><td>sprinten (Ausdauer)</td></tr>
<tr><td>C / Schleichen-Knopf</td><td>leise schleichen</td></tr>
<tr><td>E</td><td>benutzen: Aufgabe, Glocke, Haustür, Reparatur (halten)</td></tr>
<tr><td>F</td><td>Fähigkeit / Angriff · B: beißen (Alphawolf)</td></tr>
<tr><td>Q</td><td>Sabotage (Wölfe, tags)</td></tr>
<tr><td>M</td><td>Dorfkarte</td></tr>
<tr><td>T / Enter</td><td>Chat · V: Push-to-Talk</td></tr>
<tr><td>Tab</td><td>Spielerliste, Einstellungen & Start</td></tr>
</table>
<h4>Tipps</h4>
<ul>
  <li>Merk dir, wen du wo gesehen hast – Namen siehst du nur aus der Nähe.</li>
  <li>Sichtbare Aufgaben (z. B. Wasser schöpfen) kannst du nicht fälschen: Wer dabei beobachtet wird, ist wahrscheinlich kein Wolf … oder nur gut im Schauspielern.</li>
  <li>Krachen in der Nacht? Jemand bricht eine Tür auf – merk dir die Hausnummer.</li>
</ul>`;
