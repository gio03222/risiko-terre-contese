import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ClientToServerEvents,
  PlayerGameView,
  ServerToClientEvents,
} from '@risiko/shared';
import { RoomManager } from '../src/roomManager.js';

type TypedClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

describe('Server Socket.io — Stanze, Segretezza, Riconnessione e autoMaxDefense', () => {
  let httpServer: http.Server | null = null;
  let ioServer: Server<ClientToServerEvents, ServerToClientEvents> | null = null;
  const clients: TypedClient[] = [];

  afterEach(async () => {
    for (const c of clients) {
      c.disconnect();
    }
    clients.length = 0;
    if (ioServer) {
      await ioServer.close();
      ioServer = null;
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      httpServer = null;
    }
  });

  function startTestServer(): Promise<string> {
    return new Promise((resolve) => {
      httpServer = http.createServer();
      ioServer = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer);
      const manager = new RoomManager(ioServer);
      ioServer.on('connection', (sock) => manager.registerSocket(sock));
      httpServer.listen(0, '127.0.0.1', () => {
        const port = (httpServer!.address() as AddressInfo).port;
        resolve(`http://127.0.0.1:${port}`);
      });
    });
  }

  function connectClient(url: string): Promise<TypedClient> {
    return new Promise((resolve) => {
      const c: TypedClient = createClient(url, {
        transports: ['websocket'],
        forceNew: true,
      });
      clients.push(c);
      c.on('connect', () => resolve(c));
    });
  }

  it('crea stanza, unisce amici + bot, isola gli obiettivi segreti e gestisce session:resume + autoMaxDefense', async () => {
    const url = await startTestServer();
    const c1 = await connectClient(url);
    const c2 = await connectClient(url);

    // 1. Host crea stanza
    const created = await new Promise<any>((resolve) =>
      c1.emit('room:create', { name: 'Gioele' }, resolve)
    );
    expect(created.ok).toBe(true);
    const { roomCode, sessionToken: hostToken, seatId: hostSeatId } = created.data;
    expect(roomCode).toMatch(/^RISK-[A-Z0-9]{4}$/);

    // 2. Secondo giocatore entra con codice senza prefisso (normalizzato automaticamente)
    const shortCode = roomCode.replace('RISK-', '');
    const joined = await new Promise<any>((resolve) =>
      c2.emit('room:join', { roomCode: shortCode, name: 'Marco' }, resolve)
    );
    expect(joined.ok).toBe(true);
    const { sessionToken: p2Token, seatId: p2SeatId } = joined.data;

    // 3. p2 imposta difesa manuale in lobby (autoMaxDefense = false)
    const prefRes = await new Promise<any>((resolve) =>
      c2.emit('lobby:setAutoMaxDefense', { autoMaxDefense: false }, resolve)
    );
    expect(prefRes.ok).toBe(true);

    // 4. Host attiva piazzamento iniziale simultaneo, aggiunge 1 Bot e avvia la partita
    const settingsRes = await new Promise<any>((resolve) =>
      c1.emit('lobby:updateSettings', { initialPlacementMode: 'simultaneous' }, resolve)
    );
    expect(settingsRes.ok).toBe(true);

    const botRes = await new Promise<any>((resolve) => c1.emit('lobby:addBot', resolve));
    expect(botRes.ok).toBe(true);

    const p1GamePromise = new Promise<PlayerGameView>((resolve) => c1.once('game:state', resolve));
    const p2GamePromise = new Promise<PlayerGameView>((resolve) => c2.once('game:state', resolve));

    const startRes = await new Promise<any>((resolve) => c1.emit('lobby:start', resolve));
    expect(startRes.ok).toBe(true);

    const [view1, view2] = await Promise.all([p1GamePromise, p2GamePromise]);
    expect(view1.myPlayerId).toBe(hostSeatId);
    expect(view2.myPlayerId).toBe(p2SeatId);
    expect(view1.myObjective).not.toBeNull();
    expect(view2.myObjective).not.toBeNull();
    expect(view1.myObjective?.id).not.toBe(view2.myObjective?.id);

    // Verifica segretezza: nessuno vede revealedObjective prima di GAME_OVER
    expect(view1.players.every((p) => p.revealedObjective === undefined)).toBe(true);
    expect(view2.players.find((p) => p.id === p2SeatId)?.autoMaxDefense).toBe(false);

    // 5. Riconnessione tramite session:resume da un nuovo socket dopo reload
    c2.disconnect();
    const c2Reconnected = await connectClient(url);
    const resumed = await new Promise<any>((resolve) =>
      c2Reconnected.emit('session:resume', { roomCode, sessionToken: p2Token }, resolve)
    );
    expect(resumed.ok).toBe(true);
    expect(resumed.data.seatId).toBe(p2SeatId);
    expect(resumed.data.game.myObjective.id).toBe(view2.myObjective?.id);

    // 6. Modifica autoMaxDefense in tempo reale durante la partita
    const toggleMidGame = await new Promise<any>((resolve) =>
      c2Reconnected.emit(
        'game:action',
        { type: 'SET_AUTO_MAX_DEFENSE', autoMaxDefense: true },
        resolve
      )
    );
    expect(toggleMidGame.ok).toBe(true);

    // Anche hostToken resta valido
    expect(hostToken.length).toBeGreaterThan(10);
  });
});
