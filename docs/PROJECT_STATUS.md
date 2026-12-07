# Projektstatus

Stand: 07.12.2026 (M2)

| Meilenstein | Inhalt | Status |
| --- | --- | --- |
| M1 – Dorf & Lobby | Graybox-Dorf, First-Person-Steuerung, Lobby mit Code, Multiplayer-Sync, Chat, Reconnect | Implementiert, Build erfolgreich, Tests erfolgreich |
| M2 – Kern-Spielschleife | Rollen (Dorf, Seher, Wächter, Wolf), Tag/Dämmerung/Nacht, Häuser, Kills nur nachts, Glocke, Meeting, Abstimmung, Siegbedingungen, Geister, Bots | Implementiert, Build erfolgreich, Tests erfolgreich |
| M3 – Aufgaben & Sabotagen | Welt- und UI-Aufgaben, Fake-Aufgaben, 5 Sabotagen | Nicht begonnen |
| M4 – Sonderrollen | Nachtwächter, Detektiv, Schattenwolf, Saboteur, Alphawolf, Narr, Überlebender, Nachtauflösung | Nicht begonnen |
| M5 – Voice | Proximity-Voice, Meeting-, Wolfs- und Geisterkanal | Nicht begonnen |
| M6 – Grafik | Freie CC0-3D-Modelle (KayKit, Quaternius, Kenney), Animationen, Sound | Nicht begonnen |
| M7 – Accounts & Fortschritt | Supabase-Login, Profile, Statistiken, Freunde, Charakter-Editor | Nicht begonnen |

## Testergebnis M1

`npm test` (Bots gegen lokalen Server): 21 von 21 Prüfungen bestanden – Lobby, Farben/Häuser eindeutig,
Bewegungssync, Teleport- und Wand-Schutz, Chat inkl. Spam-Schutz, Reconnect, Host-Wechsel, volle Lobby.

## Testergebnis M2

- `npm run test:rules`: 20/20 – Kills nur nachts und in Reichweite, Kill-Limit pro Nacht, Häuser, Barrikade, Wächter-Regel, Seher, Abstimmung, Gleichstand, beide Siegbedingungen
- `npm run test:game` (Testmodus): komplette Runde mit 9 Spielern über 4 Tag/Nacht-Zyklen bis zum Sieg; Rollen werden nicht verraten, Wölfe nachts anonym
- `npm test`: 21/21 (Lobby/Netzwerk aus M1)
- Browser-Durchlauf mit Screenshots: Lobby-Einstellungen, Rollenkarte, Nacht, Abstimmung, Ergebnis

## Bewusst vereinfacht (kommt später)

- Leichen melden (R) entfällt vorerst: Da nur nachts getötet wird, verkündet der Morgen die Toten. Leichen bleiben bis zur Dämmerung als Hinweis liegen.
- Häuser haben noch kein Inneres: „zu Hause“ ist ein Zustand an der Haustür.
- Sichtfilter hinter Wänden (Anti-Wallhack) folgt; Rollen, Geister und Wolfs-Identitäten werden bereits serverseitig verborgen.

## Entscheidungen

- Browser statt Unreal: Das Spiel wird komplett per GitHub + Render veröffentlicht, ohne lokalen Entwicklungs-PC.
- Kills nur nachts (bestätigt).
- Server ist autoritativ; Bewegung wird clientseitig vorhergesagt und serverseitig geprüft.
