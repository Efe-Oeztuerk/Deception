// DECEPTION – Konten & Freunde über Supabase
// Alle Zugriffe laufen über SECURITY-DEFINER-Funktionen in der Datenbank, die ein Server-Geheimnis prüfen.
// Ohne DECEPTION_SECRET ist die Kontofunktion einfach abgeschaltet – das Spiel läuft trotzdem.

import type { AccountProfile, FriendEntry } from '../shared/protocol';

const URL = process.env.SUPABASE_URL ?? 'https://viunjhdorlqhghebaatt.supabase.co';
const KEY = process.env.SUPABASE_KEY ?? 'sb_publishable_xX-bDow8zqGAcY0FwqPJng_R69gX5AY';
const SECRET = process.env.DECEPTION_SECRET ?? '';

export const accountsEnabled = SECRET.length > 0;

export class AccountError extends Error {}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!accountsEnabled) throw new AccountError('Konten sind auf diesem Server nicht eingerichtet.');
  let res: Response;
  try {
    res = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_secret: SECRET, ...args }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new AccountError('Die Kontodatenbank ist gerade nicht erreichbar.');
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = 'Unbekannter Fehler.';
    try { msg = (JSON.parse(text) as { message?: string }).message ?? msg; } catch { /* egal */ }
    // Nur unsere eigenen, deutschen Fehlermeldungen an Spieler weitergeben
    if (/forbidden|permission|function/i.test(msg)) { console.error('Supabase', fn, msg); msg = 'Serverfehler bei den Konten.'; }
    throw new AccountError(msg);
  }
  return JSON.parse(text) as T;
}

type Session = { token: string; profile: AccountProfile };

export const accounts = {
  register: (username: string, password: string) => rpc<Session>('deception_register', { p_username: username, p_password: password }),
  login: (username: string, password: string) => rpc<Session>('deception_login', { p_username: username, p_password: password }),
  resume: (token: string) => rpc<AccountProfile>('deception_resume', { p_token: token }),
  logout: (token: string) => rpc<unknown>('deception_logout', { p_token: token }),
  recordGame: (account: string, won: boolean, alive: boolean, role: string, team: string) =>
    rpc<AccountProfile>('deception_record_game', { p_account: account, p_won: won, p_alive: alive, p_role: role, p_team: team }),
  friendAdd: (account: string, username: string) => rpc<unknown>('deception_friend_add', { p_account: account, p_username: username }),
  friendRemove: (account: string, other: string) => rpc<unknown>('deception_friend_remove', { p_account: account, p_other: other }),
  friendList: (account: string) => rpc<Omit<FriendEntry, 'online' | 'lobby'>[]>('deception_friend_list', { p_account: account }),
};
