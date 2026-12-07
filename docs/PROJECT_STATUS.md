# Projektstatus

Stand: 07.12.2026

| Meilenstein | Inhalt | Status |
| --- | --- | --- |
| M1 – Dorf & Lobby | Graybox-Dorf, First-Person-Steuerung, Lobby mit Code, Multiplayer-Sync, Chat, Reconnect | Implementiert, Build erfolgreich, Tests erfolgreich |
| M2 – Kern-Spielschleife | Rollen, Tag/Dämmerung/Nacht, Kills (nur nachts), Melden, Glocke, Meeting, Abstimmung, Siegbedingungen | Nicht begonnen |
| M3 – Aufgaben & Sabotagen | Welt- und UI-Aufgaben, Fake-Aufgaben, 5 Sabotagen | Nicht begonnen |
| M4 – Sonderrollen | Nachtwächter, Detektiv, Schattenwolf, Saboteur, Alphawolf, Narr, Überlebender, Nachtauflösung | Nicht begonnen |
| M5 – Voice | Proximity-Voice, Meeting-, Wolfs- und Geisterkanal | Nicht begonnen |
| M6 – Grafik | Freie CC0-3D-Modelle (KayKit, Quaternius, Kenney), Animationen, Sound | Nicht begonnen |
| M7 – Accounts & Fortschritt | Supabase-Login, Profile, Statistiken, Freunde, Charakter-Editor | Nicht begonnen |

## Testergebnis M1

`npm test` (Bots gegen lokalen Server): 21 von 21 Prüfungen bestanden – Lobby, Farben/Häuser eindeutig,
Bewegungssync, Teleport- und Wand-Schutz, Chat inkl. Spam-Schutz, Reconnect, Host-Wechsel, volle Lobby.

## Entscheidungen

- Browser statt Unreal: Das Spiel wird komplett per GitHub + Render veröffentlicht, ohne lokalen Entwicklungs-PC.
- Kills nur nachts (bestätigt).
- Server ist autoritativ; Bewegung wird clientseitig vorhergesagt und serverseitig geprüft.
