import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@risiko/shared';
import { RoomManager } from './roomManager.js';
import { resolveIceServers } from './comms.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3001;
const ALLOWED_ORIGIN: boolean | string | string[] = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
  : true;

const app = express();
app.use(cors({ origin: ALLOWED_ORIGIN, credentials: true }));
app.use(express.json());

const httpServer = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  maxHttpBufferSize: 1_000_000, // 1 MB per consentire upload Data URL skin compresse (<= 350 KB)
  cors: {
    origin: ALLOWED_ORIGIN,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

const roomManager = new RoomManager(io);

io.on('connection', (socket) => {
  roomManager.registerSocket(socket);
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    activeRooms: roomManager.roomCount,
    timestamp: Date.now(),
  });
});

app.get('/api/ice-servers', (_req, res) => {
  res.json(resolveIceServers(process.env.ICE_SERVERS_JSON));
});

app.get('/api/rooms', (_req, res) => {
  res.json({ rooms: roomManager.getPublicRoomsSummary() });
});

// Serve il build statico di Vite (client/dist) per deploy unico su Render
const clientDistPath = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      return next();
    }
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`🎲 RisiKo! "Terre Contese" server attivo sulla porta ${PORT}`);
});
