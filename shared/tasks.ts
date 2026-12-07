// Aufgaben-Stationen und Sabotagen im Dorf Düsterwald.

export type MiniGame = 'hold' | 'timing' | 'sequence' | 'sort';

export interface TaskDef {
  id: string;
  name: string;
  hint: string; // kurze Anleitung im Minispiel
  game: MiniGame;
  steps: { x: number; z: number; label: string }[]; // mehrere Schritte = lange Aufgabe
  seconds: number; // Mindestdauer pro Schritt (Server prüft)
  common?: boolean; // haben alle Spieler
}

export const TASKS: TaskDef[] = [
  { id: 'water', name: 'Wasser schöpfen', hint: 'Halte gedrückt, um den Eimer hochzukurbeln.', game: 'hold', seconds: 4, common: true,
    steps: [{ x: 2.6, z: 0.8, label: 'Brunnen' }] },
  { id: 'wood', name: 'Holz hacken', hint: 'Klicke, wenn die Axt im grünen Bereich ist – dreimal.', game: 'timing', seconds: 2,
    steps: [{ x: -36, z: -54.2, label: 'Sägewerk' }] },
  { id: 'flour', name: 'Mehl mahlen', hint: 'Ziehe die Hebel in der Reihenfolge 1 → 4.', game: 'sequence', seconds: 2,
    steps: [{ x: -53.6, z: -36, label: 'Mühle' }] },
  { id: 'smith', name: 'Hufeisen schmieden', hint: 'Schlag zu, wenn der Hammer im grünen Bereich ist – dreimal.', game: 'timing', seconds: 2,
    steps: [{ x: -53.2, z: -58, label: 'Schmiede' }] },
  { id: 'herbs', name: 'Kräuter sortieren', hint: 'Sammle alle Kräuter der gesuchten Farbe ein.', game: 'sort', seconds: 2,
    steps: [{ x: -9, z: 11.3, label: 'Marktstand' }] },
  { id: 'churchbell', name: 'Kirchenglocke stimmen', hint: 'Schlage die Töne in der Reihenfolge 1 → 4.', game: 'sequence', seconds: 2,
    steps: [{ x: -55.2, z: -8, label: 'Kirchturm' }] },
  { id: 'lanterns', name: 'Laternen anzünden', hint: 'Halte gedrückt, bis die Laterne brennt.', game: 'hold', seconds: 2,
    steps: [{ x: -13, z: 13, label: 'Laterne Markt' }, { x: -40, z: 48.5, label: 'Laterne Hafen' }, { x: 48.5, z: -42, label: 'Laterne Ruinen' }] },
  { id: 'letter', name: 'Brief zustellen', hint: 'Halte gedrückt, um den Brief zu nehmen bzw. abzugeben.', game: 'hold', seconds: 1, common: true,
    steps: [{ x: -4.8, z: -10, label: 'Rathaus' }, { x: -30, z: 48.3, label: 'Lagerhaus' }] },
  { id: 'fish', name: 'Angeln', hint: 'Zieh die Angel ein, wenn der Fisch im grünen Bereich ist – dreimal.', game: 'timing', seconds: 2,
    steps: [{ x: -40, z: 67, label: 'Steg' }] },
  { id: 'hay', name: 'Heu stapeln', hint: 'Halte gedrückt, um das Heu aufzuschichten.', game: 'hold', seconds: 4,
    steps: [{ x: 55, z: -7.2, label: 'Heuballen' }] },
  { id: 'barn', name: 'Futter verteilen', hint: 'Sammle alle Futtersäcke der gesuchten Farbe ein.', game: 'sort', seconds: 2,
    steps: [{ x: 52.4, z: 4, label: 'Scheune' }] },
  { id: 'fence', name: 'Zaun reparieren', hint: 'Schlage die Nägel in der Reihenfolge 1 → 4 ein.', game: 'sequence', seconds: 2,
    steps: [{ x: 58, z: 54.6, label: 'Holzfällerhütte' }] },
  { id: 'signal', name: 'Signalfeuer prüfen', hint: 'Halte gedrückt, um das Feuer zu schüren.', game: 'hold', seconds: 3,
    steps: [{ x: 36, z: -57.6, label: 'Signalturm' }] },
  { id: 'grave', name: 'Gräber pflegen', hint: 'Halte gedrückt, um die Blumen zu gießen.', game: 'hold', seconds: 3,
    steps: [{ x: -58, z: 15.5, label: 'Friedhof' }] },
  { id: 'lighthouse', name: 'Leuchtturm befüllen', hint: 'Fülle das Öl in der Reihenfolge 1 → 4 nach.', game: 'sequence', seconds: 2,
    steps: [{ x: -62.6, z: 52, label: 'Leuchtturm' }] },
];

export const TASK_RANGE = 2.4;

export type SabotageId = 'lights' | 'fog' | 'comms' | 'bell' | 'poison';

export interface SabotageDef {
  id: SabotageId;
  name: string;
  desc: string;
  critical: boolean;
  duration?: number; // läuft von selbst ab (s)
  repair: { x: number; z: number; label: string }[]; // alle Stationen nötig
  simultaneous: boolean; // müssen gleichzeitig gehalten werden
  holdSeconds: number;
}

export const SABOTAGES: SabotageDef[] = [
  { id: 'lights', name: 'Licht aus', desc: 'Die Laternen gehen aus – Sicht stark eingeschränkt.', critical: false,
    repair: [{ x: -52.8, z: -52, label: 'Sicherungskasten (Schmiede)' }], simultaneous: false, holdSeconds: 3 },
  { id: 'fog', name: 'Nebel', desc: 'Dichter Nebel zieht auf.', critical: false,
    repair: [{ x: -20, z: -20, label: 'Nebelfeuer West' }, { x: 20, z: 20, label: 'Nebelfeuer Ost' }], simultaneous: false, holdSeconds: 3 },
  { id: 'comms', name: 'Funkstille', desc: 'Aufgabenliste, Karte und Chat fallen aus.', critical: false,
    repair: [{ x: 38.5, z: -60, label: 'Signalturm' }], simultaneous: false, holdSeconds: 4 },
  { id: 'bell', name: 'Glocke gestört', desc: 'Die Notfall-Glocke funktioniert 30 s lang nicht.', critical: false, duration: 30,
    repair: [], simultaneous: false, holdSeconds: 0 },
  { id: 'poison', name: 'Brunnen vergiftet', desc: 'Zwei Spieler müssen gleichzeitig die Ventile schließen – sonst gewinnen die Wölfe!', critical: true, duration: 45,
    repair: [{ x: -14, z: 14, label: 'Ventil West' }, { x: 14, z: -14, label: 'Ventil Ost' }], simultaneous: true, holdSeconds: 2 },
];

export const SABOTAGE_COOLDOWN = 30; // s nach Ende einer Sabotage
export const SABOTAGE_FIRST_DELAY = 15; // s nach Tagesbeginn
export const REPAIR_RANGE = 2.4;

/** Zuweisung pro Spieler: Liste von Task-IDs. */
export function assignTasks(rng: () => number, count: number): string[] {
  const common = TASKS.filter((t) => t.common).map((t) => t.id);
  const rest = TASKS.filter((t) => !t.common).map((t) => t.id).sort(() => rng() - 0.5);
  return [...common, ...rest].slice(0, Math.max(common.length, count));
}
