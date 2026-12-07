// Spielregeln, die Client und Server teilen: Rollen, Phasen, Einstellungen, Orte.

import { BUILDINGS } from './map';

export type Role =
  | 'villager' | 'seer' | 'guardian' | 'witch' | 'hunter' | 'detective' | 'nightwatch'
  | 'wolf' | 'alpha' | 'shadow' | 'saboteur'
  | 'jester' | 'survivor';
export type Team = 'village' | 'wolves' | 'neutral';

export type Phase =
  | 'lobby' | 'reveal' | 'day' | 'dusk' | 'night' | 'morning'
  | 'discussion' | 'voting' | 'result' | 'gameover';

export const MEETING_PHASES: Phase[] = ['discussion', 'voting', 'result'];

export const WOLF_ROLES: Role[] = ['wolf', 'alpha', 'shadow', 'saboteur'];
export const isWolf = (r: Role | null | undefined): boolean => !!r && WOLF_ROLES.includes(r);
/** Rollen, deren Aufgaben zum Dorf-Fortschritt zählen. */
export const countsTasks = (r: Role | null | undefined): boolean => !!r && ROLES[r].team === 'village';

export interface RoleInfo { name: string; team: Team; color: string; short: string; goal: string; ability?: string }

const VILLAGE_GOAL = 'Findet und verbannt alle Wölfe – oder erledigt gemeinsam alle Aufgaben.';
const WOLF_GOAL = 'Seid so viele wie der Rest des Dorfes – oder vergiftet den Brunnen.';
const WOLF_BASE = 'Nachts: [F] greift an, wer draußen ist, oder bricht eine Haustür auf (3 s). Tags: [Q] Sabotage. Nachts schreibt ihr nur untereinander.';

export const ROLES: Record<Role, RoleInfo> = {
  villager: { name: 'Dorfbewohner', team: 'village', color: '#7cb342', short: 'Ein ganz normaler Bürger von Düsterwald.', goal: VILLAGE_GOAL },
  seer: { name: 'Seher', team: 'village', color: '#8e7cc3', short: 'Du siehst, was andere verbergen.', goal: VILLAGE_GOAL,
    ability: 'Nachts einmal mit [F] einen Spieler prüfen: Wolf oder nicht?' },
  guardian: { name: 'Wächter', team: 'village', color: '#4f9fd8', short: 'Du beschützt das Dorf in der Nacht.', goal: VILLAGE_GOAL,
    ability: 'Nachts einmal mit [F] ein Haus verbarrikadieren. Nicht zweimal hintereinander dasselbe.' },
  witch: { name: 'Hexe', team: 'village', color: '#26a69a', short: 'Zwei Tränke – einmal Leben, einmal Tod.', goal: VILLAGE_GOAL,
    ability: 'Nachts mit [F]: Schutztrank (rettet einen Spieler diese Nacht) oder Gifttrank (tötet einen Spieler). Jeder Trank einmal pro Spiel.' },
  hunter: { name: 'Jäger', team: 'village', color: '#a1887f', short: 'Wenn du fällst, fällst du nicht allein.', goal: VILLAGE_GOAL,
    ability: 'Stirbst du, hast du 15 s Zeit, einen Spieler mitzunehmen.' },
  detective: { name: 'Detektiv', team: 'village', color: '#ffb300', short: 'Jede Leiche erzählt eine Geschichte.', goal: VILLAGE_GOAL,
    ability: 'Tags an einer Leiche [F]: Du erfährst zwei Farben – eine davon trägt der Täter.' },
  nightwatch: { name: 'Nachtwächter', team: 'village', color: '#5c6bc0', short: 'Du gehst nachts Streife.', goal: VILLAGE_GOAL,
    ability: 'Du darfst nachts draußen sein. Einmal pro Nacht [F] Alarm: Der nächste Wolf im Umkreis von 20 m wird für alle markiert.' },
  wolf: { name: 'Wolf', team: 'wolves', color: '#d9534f', short: 'Tags ein Nachbar, nachts ein Jäger.', goal: WOLF_GOAL, ability: WOLF_BASE },
  alpha: { name: 'Alphawolf', team: 'wolves', color: '#b71c1c', short: 'Der Anführer des Rudels.', goal: WOLF_GOAL,
    ability: `${WOLF_BASE} Einmal pro Spiel [B] beißen statt töten: Das Opfer wird zum Wolf.` },
  shadow: { name: 'Schattenwolf', team: 'wolves', color: '#6d4c41', short: 'Du bewegst dich ungesehen.', goal: WOLF_GOAL,
    ability: `${WOLF_BASE} Tags [F]: 8 s unsichtbar (alle 60 s). Nachts keine Spuren.` },
  saboteur: { name: 'Saboteur', team: 'wolves', color: '#ef6c00', short: 'Chaos ist deine Waffe.', goal: WOLF_GOAL,
    ability: `${WOLF_BASE} Deine Sabotagen sind 40 % schneller wieder bereit, dafür greifst du nur halb so oft an.` },
  jester: { name: 'Narr', team: 'neutral', color: '#ec407a', short: 'Du willst nur eins: verbannt werden.', goal: 'Lass dich vom Dorf verbannen – dann gewinnst du allein.',
    ability: 'Deine Aufgaben sind nur zum Schein. Wirke verdächtig, aber nicht zu offensichtlich.' },
  survivor: { name: 'Überlebender', team: 'neutral', color: '#9ccc65', short: 'Egal wer gewinnt – du willst leben.', goal: 'Sei am Spielende noch am Leben.',
    ability: 'Zweimal pro Spiel nachts [F]: Schutzweste – du überlebst einen Angriff in dieser Nacht.' },
};

export const OPTIONAL_ROLES = ['seer', 'guardian', 'witch', 'hunter', 'detective', 'nightwatch', 'alpha', 'shadow', 'saboteur', 'jester', 'survivor'] as const;
export type OptionalRole = typeof OPTIONAL_ROLES[number];

export interface GameSettings {
  dayTime: number;
  duskTime: number;
  nightTime: number;
  discussTime: number;
  voteTime: number;
  wolves: number; // 0 = automatisch
  roles: Record<OptionalRole, boolean>;
  revealOnExile: boolean;
  anonymousVotes: boolean;
  killCooldown: number;
  tasksPerPlayer: number;
  taskWin: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  dayTime: 240, duskTime: 20, nightTime: 90, discussTime: 60, voteTime: 45,
  wolves: 0, revealOnExile: true, anonymousVotes: false, killCooldown: 30, tasksPerPlayer: 5, taskWin: true,
  roles: {
    seer: true, guardian: true, witch: true, hunter: true, detective: true, nightwatch: false,
    alpha: false, shadow: true, saboteur: false, jester: true, survivor: false,
  },
};

export const PRESETS: Record<string, { name: string; settings: Partial<GameSettings> }> = {
  classic: { name: 'Klassisch', settings: { dayTime: 240, duskTime: 20, nightTime: 90, discussTime: 60, voteTime: 45, killCooldown: 30 } },
  fast: { name: 'Schnell', settings: { dayTime: 90, duskTime: 12, nightTime: 50, discussTime: 35, voteTime: 25, killCooldown: 20 } },
  beginner: { name: 'Anfänger', settings: { dayTime: 180, duskTime: 25, nightTime: 75, discussTime: 90, voteTime: 60, killCooldown: 40, revealOnExile: true } },
};

const LIMITS: Record<keyof Pick<GameSettings, 'dayTime' | 'duskTime' | 'nightTime' | 'discussTime' | 'voteTime' | 'killCooldown' | 'wolves' | 'tasksPerPlayer'>, [number, number]> = {
  dayTime: [30, 600], duskTime: [8, 60], nightTime: [30, 240], discussTime: [15, 240], voteTime: [10, 120],
  killCooldown: [10, 90], wolves: [0, 4], tasksPerPlayer: [2, 8],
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
      out[key] = Math.round(Math.max(testMode && key !== 'wolves' && key !== 'tasksPerPlayer' ? 1 : min, Math.min(max, v)));
    }
  }
  for (const key of ['revealOnExile', 'anonymousVotes', 'taskWin'] as const) {
    if (typeof p[key] === 'boolean') out[key] = p[key] as boolean;
  }
  if (p.roles && typeof p.roles === 'object') {
    out.roles = { ...out.roles };
    for (const r of OPTIONAL_ROLES) {
      const v = (p.roles as Record<string, unknown>)[r];
      if (typeof v === 'boolean') out.roles[r] = v;
    }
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
export const INSPECT_RANGE = 2.6;
export const ALARM_RANGE = 20;
export const HUNTER_TIME = 15;
export const VANISH_TIME = 8;
export const VANISH_COOLDOWN = 60;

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
