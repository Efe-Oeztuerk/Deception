// Konto, Profil und Freunde im Hauptmenü.
// Der Server spricht mit Supabase; der Browser kennt nur ein Sitzungs-Token.

import type { Socket } from 'socket.io-client';
import { ROLES, type Role } from '../../shared/game';
import { levelOf, xpForLevel, type AccountProfile, type ClientToServer, type FriendEntry, type ServerToClient } from '../../shared/protocol';

const TOKEN_KEY = 'deception.account';
const $ = (id: string) => document.getElementById(id)!;

interface Hooks {
  joinLobby: (code: string) => void;
  suggestName: (name: string) => void;
  toast: (text: string) => void;
}

export function setupAccount(socket: Socket<ServerToClient, ClientToServer>, hooks: Hooks) {
  let token = localStorage.getItem(TOKEN_KEY);
  let profile: AccountProfile | null = null;
  let mode: 'login' | 'register' = 'login';
  let enabled = false;

  function render() {
    $('acc-out').classList.toggle('hidden', !!profile);
    $('acc-in').classList.toggle('hidden', !profile);
    if (!profile) return;
    const lvl = levelOf(profile.xp);
    const from = xpForLevel(lvl), to = xpForLevel(lvl + 1);
    $('acc-name').textContent = profile.username;
    $('acc-level').textContent = `Level ${lvl} · ${profile.xp} XP`;
    ($('acc-xp') as HTMLElement).style.width = `${Math.round(((profile.xp - from) / (to - from)) * 100)}%`;
  }

  function setProfile(p: AccountProfile | null, newToken?: string) {
    profile = p;
    if (newToken) { token = newToken; localStorage.setItem(TOKEN_KEY, newToken); }
    if (!p) { token = null; localStorage.removeItem(TOKEN_KEY); }
    else hooks.suggestName(p.username);
    render();
    if (p) refreshFriends();
  }

  // Beim (Wieder-)Verbinden Konto wiederherstellen
  function resume() {
    socket.emit('acc:status', (r) => {
      enabled = r.enabled;
      $('account-bar').classList.toggle('hidden', !enabled);
      if (!enabled || !token) return;
      socket.emit('acc:resume', { token }, (res) => {
        if (res.ok) setProfile(res.profile);
        else if (/abgelaufen/.test(res.error)) setProfile(null);
      });
    });
  }
  socket.on('connect', resume);
  if (socket.connected) resume();

  // ---------- Anmelden / Registrieren ----------
  const tabs = document.querySelectorAll<HTMLButtonElement>('#auth .guide-tabs button');
  const setMode = (m: typeof mode) => {
    mode = m;
    tabs.forEach((t) => t.classList.toggle('on', t.dataset.mode === m));
    $('btn-auth').textContent = m === 'login' ? 'Anmelden' : 'Konto erstellen';
    ($('auth-pass') as HTMLInputElement).autocomplete = m === 'login' ? 'current-password' : 'new-password';
    $('auth-error').textContent = '';
  };
  tabs.forEach((t) => t.addEventListener('click', () => setMode(t.dataset.mode as typeof mode)));
  $('btn-login').addEventListener('click', () => { setMode('login'); $('auth').classList.remove('hidden'); ($('auth-user') as HTMLInputElement).focus(); });
  $('btn-auth-close').addEventListener('click', () => $('auth').classList.add('hidden'));

  const submit = () => {
    const username = ($('auth-user') as HTMLInputElement).value.trim();
    const password = ($('auth-pass') as HTMLInputElement).value;
    if (!/^[A-Za-z0-9_.\-äöüÄÖÜß]{3,20}$/.test(username)) { $('auth-error').textContent = 'Benutzername: 3–20 Zeichen, Buchstaben, Zahlen, _ . -'; return; }
    if (password.length < 6) { $('auth-error').textContent = 'Das Passwort braucht mindestens 6 Zeichen.'; return; }
    const btn = $('btn-auth') as HTMLButtonElement;
    btn.disabled = true;
    socket.emit(mode === 'login' ? 'acc:login' : 'acc:register', { username, password }, (r) => {
      btn.disabled = false;
      if (!r.ok) { $('auth-error').textContent = r.error; return; }
      ($('auth-pass') as HTMLInputElement).value = '';
      $('auth').classList.add('hidden');
      setProfile(r.profile, r.token);
      hooks.toast(mode === 'login' ? `Willkommen zurück, ${r.profile.username}!` : `Konto ${r.profile.username} erstellt!`);
    });
  };
  $('btn-auth').addEventListener('click', submit);
  $('auth-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

  // ---------- Profil & Freunde ----------
  function renderProfile() {
    if (!profile) return;
    const p = profile;
    $('prof-name').textContent = `${p.username} · Level ${levelOf(p.xp)}`;
    const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '–');
    const top = Object.entries(p.stats?.roles ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([r, n]) => `${ROLES[r as Role]?.name ?? r} (${n})`).join(', ');
    const teams = p.stats?.teams ?? {};
    const teamLine = (['village', 'wolves', 'neutral'] as const).filter((t) => teams[t])
      .map((t) => `${t === 'village' ? 'Dorf' : t === 'wolves' ? 'Wölfe' : 'Neutral'} ${pct(teams[t].wins, teams[t].games)}`).join(' · ');
    $('prof-stats').innerHTML =
      `<div><b>${p.games}</b>Spiele</div><div><b>${p.wins}</b>Siege</div><div><b>${pct(p.wins, p.games)}</b>Siegquote</div><div><b>${p.xp}</b>XP</div>` +
      (teamLine ? `<div class="wide">Siegquote nach Team: ${teamLine}</div>` : '') +
      (top ? `<div class="wide">Häufigste Rollen: ${top}</div>` : '');
  }

  let friends: FriendEntry[] = [];
  function renderFriends() {
    const ul = $('friends-list');
    ul.innerHTML = '';
    if (!friends.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Noch keine Freunde – füge jemanden über seinen Benutzernamen hinzu.';
      ul.append(li);
    }
    for (const f of friends) {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = `dot${f.online ? ' on' : ''}`;
      const who = document.createElement('div');
      who.className = 'who';
      who.textContent = `${f.username} `;
      const small = document.createElement('small');
      small.textContent = f.status === 'pending'
        ? (f.incoming ? 'möchte dein Freund sein' : 'Anfrage gesendet')
        : `Level ${levelOf(f.xp)} · ${f.lobby ? `in Lobby ${f.lobby}` : f.online ? 'online' : 'offline'}`;
      who.append(small);
      li.append(dot, who);
      const btn = (label: string, cls: string, fn: () => void) => {
        const b = document.createElement('button');
        b.className = `btn ${cls}`;
        b.textContent = label;
        b.addEventListener('click', fn);
        li.append(b);
      };
      if (f.status === 'pending' && f.incoming) btn('Annehmen', 'primary', () => addFriend(f.username));
      if (f.lobby) btn('Beitreten', 'primary', () => { close(); hooks.joinLobby(f.lobby!); });
      btn('✕', '', () => {
        if (f.status === 'accepted' && !confirmRemove(f.username)) return;
        socket.emit('friends:remove', { id: f.id }, () => refreshFriends());
      });
      ul.append(li);
    }
    const incoming = friends.filter((f) => f.status === 'pending' && f.incoming).length;
    $('friends-badge').textContent = String(incoming);
    $('friends-badge').classList.toggle('hidden', incoming === 0);
  }
  // Kein Browser-Dialog: zweimal klicken bestätigt
  let armed = '';
  function confirmRemove(name: string) {
    if (armed === name) { armed = ''; return true; }
    armed = name;
    $('friends-error').textContent = `Nochmal ✕ klicken, um ${name} zu entfernen.`;
    return false;
  }

  function refreshFriends() {
    if (!profile) return;
    socket.emit('friends:list', (r) => {
      if (!r.ok) { $('friends-error').textContent = r.error; return; }
      friends = r.friends;
      renderFriends();
    });
  }
  function addFriend(name: string) {
    $('friends-error').textContent = '';
    socket.emit('friends:add', { username: name }, (r) => {
      if (!r.ok) { $('friends-error').textContent = r.error; return; }
      ($('friend-input') as HTMLInputElement).value = '';
      refreshFriends();
    });
  }
  function close() { $('friends').classList.add('hidden'); }

  $('btn-friends').addEventListener('click', () => {
    $('friends-error').textContent = '';
    renderProfile();
    renderFriends();
    refreshFriends();
    $('friends').classList.remove('hidden');
  });
  $('btn-friends-close').addEventListener('click', close);
  $('btn-friend-add').addEventListener('click', () => {
    const n = ($('friend-input') as HTMLInputElement).value.trim();
    if (n) addFriend(n);
  });
  $('friend-input').addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') $('btn-friend-add').click(); });
  $('btn-logout').addEventListener('click', () => {
    socket.emit('acc:logout', { token: token ?? '' });
    setProfile(null);
    close();
    hooks.toast('Abgemeldet.');
  });

  // Nach jeder Runde schickt der Server das neue Profil
  socket.on('acc:profile', (p) => {
    const before = profile ? levelOf(profile.xp) : 1;
    profile = p;
    render();
    hooks.toast(`+${p.gained} XP${levelOf(p.xp) > before ? ` · Level ${levelOf(p.xp)} erreicht!` : ''}`);
  });

  // Freundesliste im Menü regelmäßig auffrischen (für Lobby-Einladungen)
  setInterval(() => {
    if (profile && !$('menu').classList.contains('hidden')) refreshFriends();
  }, 20_000);

  return { get profile() { return profile; }, get enabled() { return enabled; } };
}
