# DECEPTION

3D-First-Person-Social-Deduction-Spiel im Browser: **Among Us × Werwolf** in einem begehbaren Dorf.
Tags werden Aufgaben erledigt und sabotiert, nachts jagen die Wölfe, Meetings entscheiden, wer verbannt wird.

## Was drin ist

**Spielablauf:** Lobby → Rollenkarte → Tag (Aufgaben, Sabotage, Glocke) → Dämmerung (nach Hause) → Nacht (Wölfe jagen, Sonderrollen handeln) → Morgen-Versammlung → Diskussion → Abstimmung → Ergebnis → nächster Tag … bis eine Seite gewinnt.

**13 Rollen**
- Dorf: Dorfbewohner, Seher, Wächter, Hexe, Jäger, Detektiv, Nachtwächter
- Wölfe: Wolf, Alphawolf (beißt = verwandelt), Schattenwolf (tags unsichtbar), Saboteur
- Neutral: Narr (gewinnt durch Verbannung), Überlebender (gewinnt, wenn er überlebt)

**Aufgaben & Sabotagen**
- 15 Aufgaben-Stationen im Dorf, 4 Minispiel-Arten (Halten, Timing, Reihenfolge, Sortieren), lange Aufgaben über mehrere Orte
- Dorf-Fortschrittsbalken = zweite Siegbedingung; Wölfe und Narr haben nur Tarn-Aufgaben
- 5 Sabotagen: Licht aus, Nebel, Funkstille, Glocke gestört, Brunnen vergiftet (kritisch, 2 Spieler gleichzeitig)

**Welt & Präsentation**
- Dorf Düsterwald mit 9 Zonen, 16 nummerierten Spielerhäusern, Kanalisation, Wald, Hafen, Ruinen
- Fachwerkdorf mit Gasthaus, Glockenturm, Schmiede, Mühle, Sägewerk, Stall und Marktständen (Quaternius), Kirche und Türme (KayKit)
- Wälder, Büsche, Blumen und Gras (Quaternius), Friedhof mit Gruft und Grabsteinen, Straßenlaternen (KayKit Halloween)
- Eingerichtetes Hausinneres mit Bett, Tisch, Regal und Teppich (KayKit Furniture)
- 9 animierte Spielfiguren zur Auswahl (KayKit Adventurers), eingefärbt in 16 Signaturfarben (+ Symbole für Farbenblinde)
- Animierter Werwolf nachts, Geister, Leichen, sitzende Versammlung
- Tag/Dämmerung/Nacht-Licht, synthetische Sounds (Schritte, Glocke, Geheul, Schreie, Türkrachen, Alarm) und Atmosphäre
- Dorfkarte (M), Markierungen für Aufgaben und Reparaturen

**Online**
- Lobby mit 4-stelligem Code oder Einladungslink, bis 16 Spieler, Bots zum Auffüllen
- Serverautoritativ: Rollen, Kills, Aufgaben, Abstimmungen entscheidet nur der Server; Wölfe sind nachts auch im Netzwerkverkehr anonym, Geister unsichtbar
- Sprachchat (WebRTC): nach Nähe, Versammlung für alle, Rudelfunk nachts, Geisterkanal; Push-to-Talk möglich
- Text-Chat mit Kanälen, Reconnect innerhalb von 60 s, Host-Wechsel
- Konten (Supabase): Level & XP, Statistik pro Rolle und Team, Freundesliste mit Online-Status und „Beitreten“ in die Lobby eines Freundes

**Sonstiges**
- Host-Einstellungen: Tempo-Presets, Wölfe, jede Sonderrolle an/aus, Aufgaben pro Spieler, Aufgaben-Sieg, Rollenaufdeckung, anonyme Abstimmung
- Anleitung, Rollenübersicht und persönliche Statistik im Menü
- Installierbar als App (PWA), Handy-Steuerung mit Joystick und Knöpfen

Steuerung PC: `WASD` laufen · `Shift` sprinten · `C` schleichen · `E` benutzen · `F` Fähigkeit/Angriff · `B` beißen · `Q` Sabotage · `M` Karte · `T` Chat · `V` Push-to-Talk · `Tab` Spieler & Start

## Technik

| Teil | Technik |
| --- | --- |
| Client | TypeScript, Vite, Three.js |
| Server | Node.js, Express, Socket.io (serverautoritativ) |
| Gemeinsam | `shared/` – Konstanten, Map-Daten, Kollision, Protokoll |
| Hosting | ein Render-Web-Service (liefert Client + WebSocket aus) |

```
client/      Browser-Spiel (Welt, Steuerung, HUD)
server/      Game-Server (Lobbys, Validierung, Snapshots)
shared/      Code für beide Seiten
scripts/     automatische Tests
docs/        Projektstatus und Planung
```

## Online stellen (Render)

1. Auf [render.com](https://render.com) mit GitHub anmelden.
2. **New → Blueprint** wählen und dieses Repository auswählen. Render liest `render.yaml` und legt den Dienst „deception“ an.
3. Nach dem ersten Build ist das Spiel unter `https://deception-xxxx.onrender.com` erreichbar.
4. Jeder Push auf `main` wird automatisch neu veröffentlicht.

**Umgebungsvariablen in Render (Environment):**
- `DECEPTION_SECRET` – schaltet Konten & Freunde ein (Wert vom Entwickler; ohne ihn läuft das Spiel ohne Konten)
- optional `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` – TURN-Server für den Sprachchat in strengen Netzen (z. B. kostenlos bei metered.ca)

Hinweis Free-Plan: Der Dienst schläft nach ca. 15 Minuten ohne Besucher ein; der erste Aufruf danach dauert bis zu einer Minute.

## Lokal starten (optional)

```bash
npm install
npm run dev        # Client auf http://localhost:5173, Server auf :3000
npm run build && npm start   # Produktionsmodus auf http://localhost:3000
npm test           # Multiplayer-Test gegen den laufenden Server
npm run test:rules # Regeltests (Töten, Häuser, Wächter, Seher, Abstimmung, Sieg)
DECEPTION_TEST=1 npm start   # Server mit 2-Sekunden-Phasen, dann:
npm run test:game  # komplette Runde mit Bots
npm run test:accounts # Konten & Freunde gegen eine nachgebaute Datenbank
```

## Grenzen & Ideen für später

- Sprachchat läuft Peer-to-Peer. Jeder Browser schickt seine Stimme nur an Spieler, die sie gerade hören dürfen; in sehr strengen Netzen braucht es einen TURN-Server (siehe oben). Bei sehr vielen Sprechern wäre ein Voice-Server (SFU) effizienter.
- Balance (Zeiten, Abklingzeiten, Rollenverteilung) muss mit echten Runden feinjustiert werden.
- Sichtfilter hinter Wänden (gegen Wallhacks) ist nicht umgesetzt.

## Lizenzen

Alle 3D-Modelle sind CC0 (gemeinfrei), Namensnennung freiwillig:
- [KayKit / Kay Lousberg](https://kaylousberg.com): Adventurers 2.0, Character Animations, Werewolf & Paladin (Mystery Monthly), Medieval Hexagon Pack, Halloween Bits, Furniture Bits
- [Quaternius](https://quaternius.com): Medieval Village Pack, Ultimate Nature Pack
