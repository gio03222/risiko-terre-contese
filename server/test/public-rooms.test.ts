import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GAME_SETTINGS,
  OFFICIAL_RISIKO_RULES_PATCH,
  type ClientToServerEvents,
  type PublicRoomSummary,
  type ServerToClientEvents,
} from '@risiko/shared';
import {
  RoomManager,
  buildPublicRoomsSummary,
  type PublicRoomSource,
} from '../src/roomManager.js';

type TypedClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

describe('Stanze attive pubbliche: buildPublicRoomsSummary(), DTO sicuro, lobby:setPublic e rooms:subscribe', () => {
  let httpServer: http.Server | null = null;
  let ioServer: Server<ClientToServerEvents, ServerToClientEvents> | null = null;
  let activeManager: RoomManager | null = null;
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
    activeManager = null;
  });

  function startTestServer(): Promise<string> {
    return new Promise((resolve) => {
      httpServer = http.createServer();
      ioServer = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer);
      activeManager = new RoomManager(ioServer);
      ioServer.on('connection', (sock) => activeManager!.registerSocket(sock));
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

  it('filtra stanze private e vuote, calcola joinable, rispetta l’ordinamento e restituisce un DTO minimo e privo di dati sensibili', () => {
    const officialSettings = {
      ...DEFAULT_GAME_SETTINGS,
      ...OFFICIAL_RISIKO_RULES_PATCH,
    };

    // Oggetti fittizi arricchiti con campi sensibili/pesanti per verificare che NON vengano mai esposti
    const fakeRooms = [
      {
        roomCode: 'RISK-PRIV',
        status: 'LOBBY' as const,
        hostSeatId: 's1',
        isPublic: false,
        seats: [{ seatId: 's1', name: 'Segreto', isBot: false, sessionToken: 'tok-priv' }],
        settings: DEFAULT_GAME_SETTINGS,
        createdAt: 5000,
        skins: new Map([['s1', { kind: 'custom', imageDataUrl: 'data:image/webp;base64,AAA' }]]),
      },
      {
        roomCode: 'RISK-EMPT',
        status: 'LOBBY' as const,
        hostSeatId: 's1',
        isPublic: true,
        seats: [],
        settings: DEFAULT_GAME_SETTINGS,
        createdAt: 6000,
      },
      {
        roomCode: 'RISK-PLAY',
        status: 'IN_GAME' as const,
        hostSeatId: 's1',
        isPublic: true,
        seats: [
          { seatId: 's1', name: 'Alice', isBot: false, sessionToken: 'tok-secret-1' },
          { seatId: 'b1', name: 'Bot Blu', isBot: true, sessionToken: '' },
          { seatId: 'b2', name: 'Bot Verde', isBot: true, sessionToken: '' },
        ],
        settings: officialSettings,
        createdAt: 4000,
        game: { objective: 'obj_24_territories', cards: ['c1', 'c2'] },
        chat: [{ text: 'messaggio privato' }],
        skin: { dataUrl: 'data:image/png;base64,SECRET' },
      },
      {
        roomCode: 'RISK-FULL',
        status: 'LOBBY' as const,
        hostSeatId: 's1',
        isPublic: true,
        seats: [
          { seatId: 's1', name: 'FullHost', isBot: false },
          { seatId: 's2', name: 'P2', isBot: false },
          { seatId: 's3', name: 'P3', isBot: false },
          { seatId: 'b1', name: 'B1', isBot: true },
          { seatId: 'b2', name: 'B2', isBot: true },
          { seatId: 'b3', name: 'B3', isBot: true },
        ],
        settings: DEFAULT_GAME_SETTINGS,
        createdAt: 4500,
      },
      {
        roomCode: 'RISK-OLD1',
        status: 'LOBBY' as const,
        hostSeatId: 's1',
        isPublic: true,
        seats: [
          { seatId: 's1', name: 'Marco', isBot: false, sessionToken: 'tok-marco' },
          { seatId: 'b1', name: 'Bot Blu', isBot: true },
        ],
        settings: DEFAULT_GAME_SETTINGS,
        createdAt: 1000,
      },
      {
        roomCode: 'RISK-NEW1',
        status: 'LOBBY' as const,
        hostSeatId: 's2',
        isPublic: true,
        seats: [
          { seatId: 's1', name: 'Ospite', isBot: false },
          { seatId: 's2', name: 'Gioele', isBot: false, sessionToken: 'tok-gioele' },
        ],
        settings: officialSettings,
        createdAt: 3000,
      },
    ] as unknown as PublicRoomSource[];

    const result = buildPublicRoomsSummary(fakeRooms);

    // Esclude RISK-PRIV (isPublic=false) e RISK-EMPT (0 posti)
    expect(result.map((r) => r.code)).toEqual([
      'RISK-NEW1', // joinable, più recente (3000)
      'RISK-OLD1', // joinable, meno recente (1000)
      'RISK-FULL', // non joinable (6/6), createdAt 4500
      'RISK-PLAY', // non joinable (playing), createdAt 4000
    ]);

    // Verifica campi joinable, conteggi e preset
    expect(result[0]).toEqual({
      code: 'RISK-NEW1',
      hostName: 'Gioele',
      status: 'lobby',
      gameMode: 'classic',
      playerCount: 2,
      humanCount: 2,
      botCount: 0,
      maxPlayers: 6,
      isOfficialPreset: true,
      joinable: true,
      createdAt: 3000,
    });

    expect(result[1]).toMatchObject({
      code: 'RISK-OLD1',
      hostName: 'Marco',
      status: 'lobby',
      playerCount: 2,
      humanCount: 1,
      botCount: 1,
      isOfficialPreset: false,
      joinable: true,
    });

    expect(result[2]).toMatchObject({
      code: 'RISK-FULL',
      status: 'lobby',
      playerCount: 6,
      humanCount: 3,
      botCount: 3,
      joinable: false,
    });

    expect(result[3]).toMatchObject({
      code: 'RISK-PLAY',
      status: 'playing',
      playerCount: 3,
      humanCount: 1,
      botCount: 2,
      isOfficialPreset: true,
      joinable: false,
    });

    // Verifica assenza totale di chiavi/valori sensibili o pesanti nel DTO
    const allowedKeys = [
      'botCount',
      'code',
      'createdAt',
      'gameMode',
      'hostName',
      'humanCount',
      'isOfficialPreset',
      'joinable',
      'maxPlayers',
      'playerCount',
      'status',
    ];
    for (const dto of result) {
      expect(Object.keys(dto).sort()).toEqual(allowedKeys);
    }
    const serialized = JSON.stringify(result);
    for (const forbidden of ['sessionToken', 'cards', 'objective', 'skin', 'dataUrl', 'chat', 'base64']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('gestisce rooms:subscribe/unsubscribe, lobby:setPublic e mantiene accessibili via codice le stanze private', async () => {
    const url = await startTestServer();
    const homeWatcher = await connectClient(url);
    const nonWatcher = await connectClient(url);
    const host = await connectClient(url);
    const guest = await connectClient(url);

    let nonWatcherReceived = 0;
    nonWatcher.on('rooms:list', () => {
      nonWatcherReceived++;
    });

    // 1. homeWatcher si iscrive -> riceve subito lista vuota
    const initialListPromise = new Promise<PublicRoomSummary[]>((resolve) =>
      homeWatcher.once('rooms:list', resolve)
    );
    homeWatcher.emit('rooms:subscribe');
    expect(await initialListPromise).toEqual([]);

    // 2. Host crea una stanza (pubblica di default) -> homeWatcher riceve l'aggiornamento via broadcast debounced
    const afterCreatePromise = new Promise<PublicRoomSummary[]>((resolve) => {
      const handler = (list: PublicRoomSummary[]) => {
        if (list.length === 1) {
          homeWatcher.off('rooms:list', handler);
          resolve(list);
        }
      };
      homeWatcher.on('rooms:list', handler);
    });

    const created = await new Promise<any>((resolve) =>
      host.emit('room:create', { name: 'Gioele' }, resolve)
    );
    expect(created.ok).toBe(true);
    expect(created.data.room.isPublic).toBe(true);
    const { roomCode } = created.data;

    const listAfterCreate = await afterCreatePromise;
    expect(listAfterCreate).toHaveLength(1);
    expect(listAfterCreate[0]).toMatchObject({
      code: roomCode,
      hostName: 'Gioele',
      status: 'lobby',
      playerCount: 1,
      joinable: true,
    });

    // 3. Host rende la stanza Privata -> sparisce dalla lista pubblica di homeWatcher
    const afterPrivatePromise = new Promise<PublicRoomSummary[]>((resolve) => {
      const handler = (list: PublicRoomSummary[]) => {
        if (list.length === 0) {
          homeWatcher.off('rooms:list', handler);
          resolve(list);
        }
      };
      homeWatcher.on('rooms:list', handler);
    });

    const privRes = await new Promise<any>((resolve) =>
      host.emit('lobby:setPublic', { isPublic: false }, resolve)
    );
    expect(privRes.ok).toBe(true);
    expect(await afterPrivatePromise).toEqual([]);
    expect(activeManager!.getPublicRoomsSummary()).toEqual([]);

    // 4. Anche se Privata, un amico può comunque entrare col codice!
    const joinRes = await new Promise<any>((resolve) =>
      guest.emit('room:join', { roomCode, name: 'Marco' }, resolve)
    );
    expect(joinRes.ok).toBe(true);
    expect(joinRes.data.room.isPublic).toBe(false);

    // Un non-host non può cambiare la visibilità
    const forbiddenToggle = await new Promise<any>((resolve) =>
      guest.emit('lobby:setPublic', { isPublic: true }, resolve)
    );
    expect(forbiddenToggle.ok).toBe(false);

    // 5. homeWatcher fa unsubscribe e non riceve più broadcast, mentre nonWatcher non ha mai ricevuto nulla
    homeWatcher.emit('rooms:unsubscribe');
    expect(nonWatcherReceived).toBe(0);
  });

  it('applica i vincoli della modalità 1 vs 1 (duel): maxPlayers=2 in getPublicRoomsSummary, blocco cambio classic->duel con 3+ giocatori, blocco 3° giocatore/bot con ROOM_FULL e avvio a 2 giocatori', async () => {
    const url = await startTestServer();
    const host = await connectClient(url);
    const p2 = await connectClient(url);
    const p3 = await connectClient(url);

    const created = await new Promise<any>((resolve) =>
      host.emit('room:create', { name: 'HostDuel' }, resolve)
    );
    expect(created.ok).toBe(true);
    const { roomCode } = created.data;

    // Entra p2 e l'host aggiunge un Bot -> 3 posti occupati in modalità classic
    const j2 = await new Promise<any>((resolve) =>
      p2.emit('room:join', { roomCode, name: 'Secondo' }, resolve)
    );
    expect(j2.ok).toBe(true);

    let lastRoomState: any = j2.data.room;
    host.on('room:state', (r) => {
      lastRoomState = r;
    });

    const addBot1 = await new Promise<any>((resolve) => host.emit('lobby:addBot', resolve));
    expect(addBot1.ok).toBe(true);
    expect(lastRoomState.seats).toHaveLength(3);

    // 1. Tentativo di passare a 'duel' con 3 posti occupati -> BLOCCATO con messaggio chiaro
    const blockedSwitch = await new Promise<any>((resolve) =>
      host.emit('lobby:updateSettings', { gameMode: 'duel' }, resolve)
    );
    expect(blockedSwitch.ok).toBe(false);
    expect(blockedSwitch.error).toContain('Rimuovi giocatori/bot per scendere a 2 prima di passare a 1 vs 1');

    // 2. Rimuove il Bot (scende a 2 posti) -> ora il passaggio a 'duel' riesce!
    const botSeatId = lastRoomState.seats.find((s: any) => s.isBot).seatId;
    const remBot = await new Promise<any>((resolve) =>
      host.emit('lobby:removeSeat', { seatId: botSeatId }, resolve)
    );
    expect(remBot.ok).toBe(true);

    const okSwitch = await new Promise<any>((resolve) =>
      host.emit('lobby:updateSettings', { gameMode: 'duel' }, resolve)
    );
    expect(okSwitch.ok).toBe(true);
    expect(lastRoomState.settings.gameMode).toBe('duel');

    // 3. Verifica getPublicRoomsSummary(): con 2/2 in modalità 'duel', maxPlayers=2 e joinable=false!
    const summariesFullDuel = activeManager!.getPublicRoomsSummary();
    expect(summariesFullDuel).toHaveLength(1);
    expect(summariesFullDuel[0]).toMatchObject({
      code: roomCode,
      gameMode: 'duel',
      playerCount: 2,
      maxPlayers: 2,
      joinable: false,
    });

    // 4. Blocco del 3° giocatore umano (ROOM_FULL) e del 3° Bot (ROOM_FULL)
    const j3Blocked = await new Promise<any>((resolve) =>
      p3.emit('room:join', { roomCode, name: 'TerzoIncomodo' }, resolve)
    );
    expect(j3Blocked.ok).toBe(false);
    expect(j3Blocked.code).toBe('ROOM_FULL');

    const botBlocked = await new Promise<any>((resolve) => host.emit('lobby:addBot', resolve));
    expect(botBlocked.ok).toBe(false);
    expect(botBlocked.code).toBe('ROOM_FULL');

    // Se p2 esce (1/2 in lobby), la stanza duel torna joinable=true con maxPlayers=2!
    await new Promise<any>((resolve) => p2.emit('room:leave', resolve));
    expect(activeManager!.getPublicRoomsSummary()[0]).toMatchObject({
      code: roomCode,
      gameMode: 'duel',
      playerCount: 1,
      maxPlayers: 2,
      joinable: true,
    });

    // Aggiunge 1 Bot (2/2: umano vs bot) e avvia il duello 1 vs 1!
    const addDuelBot = await new Promise<any>((resolve) => host.emit('lobby:addBot', resolve));
    expect(addDuelBot.ok).toBe(true);

    const gameViewPromise = new Promise<any>((resolve) => host.once('game:state', resolve));
    const startDuel = await new Promise<any>((resolve) => host.emit('lobby:start', resolve));
    expect(startDuel.ok).toBe(true);

    const gameView = await gameViewPromise;
    expect(gameView.settings.gameMode).toBe('duel');
    expect(gameView.players).toHaveLength(2);
    expect(gameView.myObjective?.kind).toBe('WORLD_DOMINATION');
  });
});
