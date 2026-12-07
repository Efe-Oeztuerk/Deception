# Projektstatus

Stand: 07.12.2026 (M1–M7)

| Meilenstein | Inhalt | Status |
| --- | --- | --- |
| M1 – Dorf & Lobby | Graybox-Dorf, First-Person-Steuerung, Lobby mit Code, Multiplayer-Sync, Chat, Reconnect | Implementiert, Build erfolgreich, Tests erfolgreich |
| M2 – Kern-Spielschleife | Rollen (Dorf, Seher, Wächter, Wolf), Tag/Dämmerung/Nacht, Häuser, Kills nur nachts, Glocke, Meeting, Abstimmung, Siegbedingungen, Geister, Bots | Implementiert, Build erfolgreich, Tests erfolgreich |
| M3 – Aufgaben & Sabotagen | 15 Aufgaben, 4 Minispiele, Dorf-Fortschritt, Fake-Aufgaben, 5 Sabotagen, Karte | Fertig, getestet |
| M4 – Sonderrollen | Hexe, Jäger, Detektiv, Nachtwächter, Alphawolf, Schattenwolf, Saboteur, Narr, Überlebender | Fertig, getestet |
| M5 – Voice | WebRTC-Sprachchat nach Nähe, Versammlung, Rudel, Geister, Push-to-Talk | Fertig, Verbindung im Test bestätigt |
| M6 – Grafik & Sound | KayKit-Modelle (CC0), 5 animierte Figuren, Sounds & Atmosphäre | Fertig |
| M7 – Profil | Figurenwahl, Statistik, Anleitung, PWA, Konten & Freunde (Supabase, Tabellen `deception_*` im Projekt okeyhane) | Fertig |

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

## Testergebnis Gesamtstand

- `npm run test:rules`: 39/39 (inkl. Aufgaben, Sabotagen, Hexe, Jäger, Narr, Alphawolf, Detektiv, Schattenwolf)
- `npm run test:game`: komplette Runde mit Bots im Testmodus bis zum Sieg
- `npm test`: 21/21 Netzwerk & Lobby
- Browser-Gesamtdurchlauf (10 Spieler): Menü, Anleitung, Rollenkarte, Tag mit Aufgaben, Nacht, Versammlung – ohne Fehler
- Sprachchat: zwei Browser verbinden sich per WebRTC, Audio kommt an, Lautstärke nach Entfernung
