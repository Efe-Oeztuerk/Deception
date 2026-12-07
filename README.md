# DECEPTION

3D-First-Person-Social-Deduction-Spiel im Browser: **Among Us × Werwolf** in einem begehbaren Dorf.
Tags werden Aufgaben erledigt und sabotiert, nachts jagen die Wölfe, Meetings entscheiden, wer verbannt wird.

## Stand: Meilenstein 2 – Spielrunde

**Ablauf:** Lobby → Rollenkarte → Tag → Dämmerung (nach Hause gehen) → Nacht (Wölfe jagen) → Morgen-Versammlung → Diskussion → Abstimmung → Ergebnis → nächster Tag … bis eine Seite gewinnt.

- **Rollen:** Dorfbewohner, Seher (prüft nachts einen Spieler), Wächter (verbarrikadiert nachts ein Haus), Wolf
- **Nacht:** Wer zu Hause ist, ist nur durch Aufbrechen der Tür (3 s, laut) angreifbar. Wer draußen bleibt, kann direkt angegriffen werden. Getötet wird **nur nachts**.
- **Wölfe** verwandeln sich nachts und sind für andere anonym (Name unsichtbar, auch im Netzwerkverkehr).
- **Glocke** am Marktplatz: Notfall-Meeting, 1× pro Spieler
- **Abstimmung** mit Überspringen, Gleichstand = niemand fliegt, Rolle wird optional aufgedeckt
- **Geister:** Tote sehen alles, laufen durch Wände und schreiben nur mit anderen Geistern
- **Chat-Kanäle:** nachts schreiben nur die Wölfe untereinander
- **Bots** zum Auffüllen und Testen (Host: `Tab` → „+ Bot“)
- **Host-Einstellungen:** Tempo (Klassisch/Schnell/Anfänger), Anzahl Wölfe, Seher/Wächter an/aus, Rollenaufdeckung, anonyme Abstimmung
- **Sieg:** Dorf, wenn alle Wölfe weg sind · Wölfe, wenn sie so viele sind wie der Rest

Steuerung PC: `WASD` laufen · `Shift` sprinten · `C` schleichen · `E` benutzen (Glocke, Haustür) · `F` Fähigkeit / Angriff · `T` Chat · `Tab` Spieler & Start · `Esc` Maus freigeben
Handy: Joystick links, Wischen rechts, Knöpfe E / F / Sprint / Schleichen / Chat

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
npm test           # Multiplayer-Test gegen den laufenden Server
npm run test:rules # Regeltests (Töten, Häuser, Wächter, Seher, Abstimmung, Sieg)
DECEPTION_TEST=1 npm start   # Server mit 2-Sekunden-Phasen, dann:
npm run test:game  # komplette Runde mit Bots
```

## Nächster Meilenstein

Aufgaben & Sabotagen: Welt- und UI-Aufgaben mit Dorf-Fortschritt (zweite Siegbedingung fürs Dorf), Fake-Aufgaben für Wölfe, Sabotagen (Licht, Nebel, Türen, vergifteter Brunnen).
