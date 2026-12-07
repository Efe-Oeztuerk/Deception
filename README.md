# DECEPTION

3D-First-Person-Social-Deduction-Spiel im Browser: **Among Us × Werwolf** in einem begehbaren Dorf.
Tags werden Aufgaben erledigt und sabotiert, nachts jagen die Wölfe, Meetings entscheiden, wer verbannt wird.

## Stand: Meilenstein 1 – Dorf & Lobby

- Begehbares Graybox-Dorf „Düsterwald“ (Marktplatz, 16 Spielerhäuser, Werkstatt & Mühle, Ruinen, Kirche, Hof, Hafen, Wald)
- First-Person-Steuerung: Laufen, Sprinten mit Ausdauer, Schleichen, Kopfwackeln, Maus + Touch (Handy)
- Lobby erstellen / mit 4-stelligem Code oder Link beitreten, bis zu 16 Spieler
- Jede Signaturfarbe nur einmal, jeder Spieler bekommt ein Haus
- Server prüft jede Bewegung (Tempo, Wände) – kein Teleportieren, kein Durch-Wände-Laufen
- Text-Chat mit Spam-Schutz, Host-Wechsel, Reconnect innerhalb von 60 s
- Nacht-Vorschau mit Taste **N**

Steuerung PC: `WASD` laufen · `Shift` sprinten · `C` schleichen · `T` Chat · `Tab` Spielerliste · `Esc` Maus freigeben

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

Hinweis Free-Plan: Der Dienst schläft nach ca. 15 Minuten ohne Besucher ein; der erste Aufruf danach dauert bis zu einer Minute.

## Lokal starten (optional)

```bash
npm install
npm run dev        # Client auf http://localhost:5173, Server auf :3000
npm run build && npm start   # Produktionsmodus auf http://localhost:3000
npm test           # Multiplayer-Test mit Bots gegen den laufenden Server
```

## Nächster Meilenstein

Kern-Spielschleife: Rollen (Dorfbewohner, Seher, Wächter, Wolf), Tag → Dämmerung → Nacht, Kills nur nachts, Leichen melden, Glocke, Meeting mit Abstimmung, Siegbedingungen.
