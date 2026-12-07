// Spielregeln, die Client und Server teilen: Rollen, Phasen, Einstellungen, Orte.

import { BUILDINGS } from './map';

export type Role = 'villager' | 'seer' | 'guardian' | 'wolf';
export type Team = 'village' | 'wolves';

export type Phase =
  | 'lobby' | 'reveal' | 'day' | 'dusk' | 'night' | 'morning'
  | 'discussion' | 'voting' | 'result' | 'gameover';

export const MEETING_PHASES: Phase[] = ['discussion', 'voting', 'result'];

export interface RoleInfo { name: string; team: Team; color: string; short: string; goal: string; ability?: string }

export const ROLES: Record<Role, RoleInfo> = {
  villager: {
    name: 'Dorfbewohner', team: 'village', color: '#7cb342',
    short: 'Ein ganz normaler Bürger von Düsterwald.',
    goal: 'Findet und verbannt alle Wölfe.',
  },
  seer: {
    name: 'Seher', team: 'village', color: '#8e7cc3',
    short: 'Du siehst, was andere verbergen.',
    goal: 'Findet und verbannt alle Wölfe.',
    ability: 'Nachts einmal mit [F] einen Spieler prüfen: Wolf oder nicht?',
  },
  guardian: {
    name: 'Wächter', team: 'village', color: '#4f9fd8',
    short: 'Du beschützt das Dorf in der Nacht.',
    goal: 'Findet und verbannt alle Wölfe.',
    ability: 'Nachts einmal mit [F] ein Haus verbarrikadieren. Nicht zweimal hintereinander dasselbe.',
  },
  wolf: {
    name: 'Wolf', team: 'wolves', color: '#d9534f',
    short: 'Tags ein Nachbar, nachts ein Jäger.',
    goal: 'Seid so viele wie der Rest des Dorfes.',
    ability: 'Nachts: [F] greift an, wer draußen ist, oder bricht eine Haustür auf (3 s). Nur ihr Wölfe könnt nachts miteinander schreiben.',
  },
};

export interface GameSettings {
  dayTime: number;
  duskTime: number;
  nightTime: number;
  discussTime: number;
  voteTime: number;
  wolves: number; // 0 = automatisch
  seer: boolean;
  guardian: boolean;
  revealOnExile: boolean;
  anonymousVotes: boolean;
  killCooldown: number;
}

export const DEFAULT_SETTINGS: GameSettings = {
  dayTime: 240, duskTime: 20, nightTime: 90, discussTime: 60, voteTime: 45,
  wolves: 0, seer: true, guardian: true, revealOnExile: true, anonymousVotes: false, killCooldown: 30,
};

export const PRESETS: Record<string, { name: string; settings: Partial<GameSettings> }> = {
  classic: { name: 'Klassisch', settings: { dayTime: 240, duskTime: 20, nightTime: 90, discussTime: 60, voteTime: 45, killCooldown: 30 } },
  fast: { name: 'Schnell', settings: { dayTime: 90, duskTime: 12, nightTime: 50, discussTime: 35, voteTime: 25, killCooldown: 20 } },
  beginner: { name: 'Anfänger', settings: { dayTime: 180, duskTime: 25, nightTime: 75, discussTime: 90, voteTime: 60, killCooldown: 40, revealOnExile: true } },
};

const LIMITS: Record<keyof Pick<GameSettings, 'dayTime' | 'duskTime' | 'nightTime' | 'discussTime' | 'voteTime' | 'killCooldown' | 'wolves'>, [number, number]> = {
  dayTime: [30, 600], duskTime: [8, 60], nightTime: [30, 240], discussTime: [15, 240], voteTime: [10, 120],
  killCooldown: [10, 90], wolves: [0, 4],
};

/** Übernimmt nur gültige Werte; `testMode` erlaubt sehr kurze Zeiten für automatische Tests. */
export function sanitizeSettings(base: GameSettings, patch: unknown, testMode = false): GameSettings {
  const out = { ...base };
  if (!patch || typeof patch !== 'object') return out;
  const p = patch as Record<string, unknown>;
  for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const v = p[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      const [min, max] = LIMITS[key];
      out[key] = Math.round(Math.max(testMode && key !== 'wolves' ? 1 : min, Math.min(max, v)));
    }
  }
  for (const key of ['seer', 'guardian', 'revealOnExile', 'anonymousVotes'] as const) {
    if (typeof p[key] === 'boolean') out[key] = p[key] as boolean;
  }
  return out;
}

export function autoWolfCount(players: number): number {
  if (players <= 8) return 1;
  if (players <= 12) return 2;
  return 3;
}

export function killsPerNight(players: number): number {
  return players >= 10 ? 2 : 1;
}

// Orte
export const BELL_POS = { x: 10, z: -10 };
export const BELL_RANGE = 3.4;
export const DOOR_RANGE = 2.6;
export const KILL_RANGE = 2.6;
export const BREAK_TIME = 3; // Sekunden Tür aufbrechen
export const BELL_LOCK_AFTER_MEETING = 20; // Sekunden

/** Türposition (Standpunkt vor der Tür) pro Haus. */
export const DOORS: { houseId: number; x: number; z: number }[] = BUILDINGS
  .filter((b) => b.kind === 'house' && b.houseId !== undefined)
  .map((b) => {
    const sx = b.x < 0 ? 1 : -1;
    return { houseId: b.houseId!, x: b.x + sx * (b.w / 2 + 0.8), z: b.z };
  })
  .sort((a, b) => a.houseId - b.houseId);

/** Sitzplätze im Kreis um den Brunnen für Meetings. */
export function meetingSeat(index: number, total: number): { x: number; z: number; yaw: number } {
  const a = (index / Math.max(total, 1)) * Math.PI * 2;
  const r = total > 10 ? 6.5 : 5;
  const x = Math.cos(a) * r, z = Math.sin(a) * r;
  return { x, z, yaw: Math.atan2(x, z) };
}

export const PHASE_LABEL: Record<Phase, string> = {
  lobby: 'Lobby', reveal: 'Rollenverteilung', day: 'Tag', dusk: 'Dämmerung – geht nach Hause!',
  night: 'Nacht', morning: 'Morgengrauen', discussion: 'Diskussion', voting: 'Abstimmung',
  result: 'Ergebnis', gameover: 'Spielende',
};
