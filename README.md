# RisiKo! — Terre Contese (Multiplayer Online)

Web app multiplayer online per giocare a **RisiKo! (regole classiche italiane)** sulla mappa **"Terre Contese"** (`Planisfero.pdf`) con il **Mazzo Atlante** (`Mazzo Atlante.pdf`, 42 carte territorio + 2 Jolly).

## Architettura
- **`shared/`**: Motore di gioco puro e isolato in TypeScript (42 territori, 83 confini terra/mare/wrap, combattimento fino a 3v3 con pareggio al difensore, sotto-stato `DEFENSE_CHOICE` con `autoMaxDefense`, tris italiani fissi 4/6/8/10/12 + bonus `+2`, 14 obiettivi segreti con fallback a 24 territori, filtro segreti `createPlayerView`, Bot IA base e suite **Vitest**).
- **`server/`**: Backend autoritativo Node.js + Express + Socket.io (lancio dadi con `crypto.randomInt`, stanze `RISK-XXXX`, riconnessione tramite `sessionToken` in `localStorage`, timer server di 15s per la scelta manuale dei dadi di difesa, turni automatici dei Bot e distribuzione statica di `client/dist`).
- **`client/`**: Frontend React (Vite) + TypeScript + Tailwind CSS (`100dvh` senza scroll pagina su PC e smartphone, pan & zoom fluido sulla mappa SVG vettoriale, modalità `?debug=1`, pannelli in overlay per Obiettivo Segreto con protezione "tieni premuto", Carte/Tris, Continenti e Log/Dadi).

## Avvio in Locale

```bash
# Installa le dipendenze del monorepo
npm install

# Esegui i test unitari (Vitest)
npm test

# Compila shared + client + server per la produzione
npm run build

# Avvia il server unico (porta 3000 di default, oppure PORT)
npm start
```

Poi apri:
- **Gioco / Lobby:** `http://localhost:3000`
- **Modalità Debug Mappa:** `http://localhost:3000/?debug=1`

### Sviluppo con Hot Reload
In due terminali separati:
```bash
npm run dev:server   # Express + Socket.io su :3000
npm run dev:client   # Vite su :5173 con proxy Socket.io verso :3000
```

## Deploy gratuito unico su Render
Il progetto include già [`render.yaml`](./render.yaml) e gli script nella root:
- **Build Command:** `npm install --include=dev && npm run build`
- **Start Command:** `npm start`
- Express legge automaticamente `process.env.PORT || 3000` e serve i file statici compilati in `client/dist`.
