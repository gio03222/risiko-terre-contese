import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALL_TERRITORY_IDS,
  OFFICIAL_RISIKO_RULES_PATCH,
  isOfficialRisikoPreset,
  type ClientToServerEvents,
  type PlayerGameView,
  type RoomPublicState,
  type ServerToClientEvents,
} from '@risiko/shared';
import { RoomManager, normalizeName } from '../src/roomManager.js';

type TypedClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

describe('Server Socket.io — Stanze, Segretezza, Riconnessione e autoMaxDefense', () => {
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

  it('configura difficoltà Bot, preset RisiKo! Ufficiale e garantisce che botSpeed=instant / game:fastForwardBot si fermino sempre su DEFENSE_CHOICE', async () => {
    const url = await startTestServer();
    const host = await connectClient(url);

    const created = await new Promise<any>((resolve) =>
      host.emit('room:create', { name: 'HostUmano' }, resolve)
    );
    expect(created.ok).toBe(true);
    const { roomCode, seatId: hostSeatId } = created.data;

    // L'host disattiva autoMaxDefense (difesa manuale 15s attiva!)
    await new Promise<any>((resolve) =>
      host.emit('lobby:setAutoMaxDefense', { autoMaxDefense: false }, resolve)
    );

    // Aggiunge 2 Bot e ne imposta la difficoltà (uno Hard, uno Easy)
    await new Promise<any>((resolve) => host.emit('lobby:addBot', resolve));
    await new Promise<any>((resolve) => host.emit('lobby:addBot', resolve));

    let latestRoom: RoomPublicState | null = null;
    host.on('room:state', (r) => {
      latestRoom = r;
    });

    // Applica il preset RisiKo! Ufficiale + piazzamento simultaneo
    const presetRes = await new Promise<any>((resolve) =>
      host.emit(
        'lobby:updateSettings',
        {
          ...OFFICIAL_RISIKO_RULES_PATCH,
          initialPlacementMode: 'simultaneous',
          botSpeed: 'normal',
        },
        resolve
      )
    );
    expect(presetRes.ok).toBe(true);
    expect(latestRoom).not.toBeNull();
    expect(isOfficialRisikoPreset(latestRoom!.settings)).toBe(true);

    const bots = latestRoom!.seats.filter((s) => s.isBot);
    expect(bots).toHaveLength(2);
    expect(bots[0].botDifficulty).toBe('medium');

    // Verifica che il server accetti anche il nuovo 4° livello 'expert' (Estremo)
    const diffResExpert = await new Promise<any>((resolve) =>
      host.emit(
        'lobby:setBotDifficulty',
        { seatId: bots[0].seatId, difficulty: 'expert' },
        resolve
      )
    );
    expect(diffResExpert.ok).toBe(true);
    expect(latestRoom!.seats.find((s) => s.seatId === bots[0].seatId)?.botDifficulty).toBe('expert');

    const diffRes1 = await new Promise<any>((resolve) =>
      host.emit(
        'lobby:setBotDifficulty',
        { seatId: bots[0].seatId, difficulty: 'hard' },
        resolve
      )
    );
    const diffRes2 = await new Promise<any>((resolve) =>
      host.emit(
        'lobby:setBotDifficulty',
        { seatId: bots[1].seatId, difficulty: 'easy' },
        resolve
      )
    );
    expect(diffRes1.ok).toBe(true);
    expect(diffRes2.ok).toBe(true);
    expect(latestRoom!.seats.find((s) => s.seatId === bots[0].seatId)?.botDifficulty).toBe('hard');
    expect(latestRoom!.seats.find((s) => s.seatId === bots[1].seatId)?.botDifficulty).toBe('easy');

    // Avvia la partita
    await new Promise<any>((resolve) => host.emit('lobby:start', resolve));

    // Prepara uno scenario deterministico sul server: è il turno di bots[0] (Hard) in fase ATTACK,
    // con 12 armate in Alaska adiacente ad Alberta posseduta dall'umano (3 armate, autoMaxDefense=false)!
    const internalRooms = (activeManager as any).rooms as Map<string, any>;
    const roomInst = internalRooms.get(roomCode);
    expect(roomInst).toBeDefined();
    if (roomInst.botTimer) {
      clearTimeout(roomInst.botTimer);
      roomInst.botTimer = null;
    }

    const hardBotId = bots[0].seatId;
    const easyBotId = bots[1].seatId;
    for (const tid of ALL_TERRITORY_IDS) {
      roomInst.game.territories[tid] = { ownerId: easyBotId, armies: 15 };
    }
    // Unico attacco vantaggioso per hardBotId è proprio contro l'umano con difesa manuale (Alberta, 2 armate)!
    roomInst.game.players[hardBotId].objectiveId = 'obj_24_territories';
    roomInst.game.territories.alaska = { ownerId: hardBotId, armies: 12 };
    roomInst.game.territories.alberta = { ownerId: hostSeatId, armies: 2 };
    roomInst.game.territories.brasile = { ownerId: hostSeatId, armies: 5 };
    roomInst.game.phase = 'ATTACK';
    roomInst.game.turnNumber = 2;
    roomInst.game.currentTurnPlayerId = hardBotId;

    // 1) L'umano invia game:fastForwardBot durante il turno del Bot:
    // il Bot lancia l'attacco ma DEVE fermarsi immediatamente in DEFENSE_CHOICE senza tirare al posto dell'umano!
    const stateWait = new Promise<PlayerGameView>((resolve) => {
      const handler = (view: PlayerGameView) => {
        if (view.phase === 'DEFENSE_CHOICE') {
          host.off('game:state', handler);
          resolve(view);
        }
      };
      host.on('game:state', handler);
    });

    const ffRes = await new Promise<any>((resolve) =>
      host.emit('game:fastForwardBot', resolve)
    );
    expect(ffRes.ok).toBe(true);

    const pausedView = await stateWait;
    expect(pausedView.phase).toBe('DEFENSE_CHOICE');
    expect(pausedView.pendingDefense?.defenderId).toBe(hostSeatId);

    // Finché siamo in DEFENSE_CHOICE, un ulteriore game:fastForwardBot viene rifiutato e NON scavalca la difesa manuale!
    const ffBlocked = await new Promise<any>((resolve) =>
      host.emit('game:fastForwardBot', resolve)
    );
    expect(ffBlocked.ok).toBe(false);
    expect(roomInst.game.phase).toBe('DEFENSE_CHOICE');

    // 2) Attiva botSpeed = 'instant': anche con velocità istantanea resta fermo in DEFENSE_CHOICE finché l'umano non sceglie,
    // e appena l'umano risponde con DEFEND_DICE, se il bot attacca di nuovo Alberta (o finisce), rispetta ancora DEFENSE_CHOICE!
    const speedRes = await new Promise<any>((resolve) =>
      host.emit('lobby:updateSettings', { botSpeed: 'instant' }, resolve)
    );
    expect(speedRes.ok).toBe(true);
    expect(roomInst.game.phase).toBe('DEFENSE_CHOICE');

    const defendAck = await new Promise<any>((resolve) =>
      host.emit('game:action', { type: 'DEFEND_DICE', dice: 2 }, resolve)
    );
    expect(defendAck.ok).toBe(true);
  });

  it('valida lobby:setSkin (preset e foto <= 350 KB, rifiuto SVG e oversize) e propaga con evento dedicato', async () => {
    const url = await startTestServer();
    const c1 = await connectClient(url);
    const c2 = await connectClient(url);

    const created = await new Promise<any>((resolve) =>
      c1.emit('room:create', { name: 'Gioele' }, resolve)
    );
    expect(created.ok).toBe(true);
    const { roomCode, seatId: hostSeatId } = created.data;

    await new Promise<any>((resolve) =>
      c2.emit('room:join', { roomCode, name: 'Marco' }, resolve)
    );

    // 1) Rifiuta SVG per sicurezza
    const svgDataUrl =
      'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');
    const svgRes = await new Promise<any>((resolve) =>
      c1.emit('lobby:setSkin', { skin: { kind: 'custom', imageDataUrl: svgDataUrl } }, resolve)
    );
    expect(svgRes.ok).toBe(false);

    // 2) Rifiuta immagine oltre 350 KB decodificati
    const tooBigBase64 = Buffer.alloc(360 * 1024, 1).toString('base64');
    const bigRes = await new Promise<any>((resolve) =>
      c1.emit(
        'lobby:setSkin',
        { skin: { kind: 'custom', imageDataUrl: `data:image/webp;base64,${tooBigBase64}` } },
        resolve
      )
    );
    expect(bigRes.ok).toBe(false);

    // 3) Accetta WebP valido <= 350 KB e lo propaga a c2 su room:skinUpdated
    const validBase64 = Buffer.alloc(12 * 1024, 42).toString('base64');
    const validDataUrl = `data:image/webp;base64,${validBase64}`;
    const skinUpdatePromise = new Promise<any>((resolve) =>
      c2.once('room:skinUpdated', resolve)
    );

    const okRes = await new Promise<any>((resolve) =>
      c1.emit(
        'lobby:setSkin',
        { skin: { kind: 'custom', imageDataUrl: validDataUrl } },
        resolve
      )
    );
    expect(okRes.ok).toBe(true);

    const updateEv = await skinUpdatePromise;
    expect(updateEv).toEqual({
      seatId: hostSeatId,
      skin: { kind: 'custom', imageDataUrl: validDataUrl },
    });

    // 4) Un nuovo giocatore che entra riceve le skin salvate in RAM tramite room:skins
    const c3 = await connectClient(url);
    const initialSkinsPromise = new Promise<any>((resolve) => c3.once('room:skins', resolve));
    const join3 = await new Promise<any>((resolve) =>
      c3.emit('room:join', { roomCode, name: 'Elena' }, resolve)
    );
    expect(join3.ok).toBe(true);
    const skinsOnJoin = await initialSkinsPromise;
    expect(skinsOnJoin[hostSeatId]).toEqual({
      kind: 'custom',
      imageDataUrl: validDataUrl,
    });
  });

  it('garantisce nomi univoci nella stanza (normalizzazione, maiuscole/spazi, disconnessi, Bot, room:leave e session:resume)', async () => {
    // 1) Unit test helper normalizeName
    expect(normalizeName('Gio')).toBe('gio');
    expect(normalizeName('gio')).toBe('gio');
    expect(normalizeName('  GIO ')).toBe('gio');
    expect(normalizeName('  Mario   Rossi  ')).toBe('mario rossi');

    const url = await startTestServer();
    const c1 = await connectClient(url);
    const c2 = await connectClient(url);
    const c3 = await connectClient(url);

    // Host entra come "Gio"
    const created = await new Promise<any>((resolve) =>
      c1.emit('room:create', { name: 'Gio' }, resolve)
    );
    expect(created.ok).toBe(true);
    const { roomCode } = created.data;

    // 2) Stesso nome esatto rifiutato con NAME_TAKEN senza creare posti
    const dupExact = await new Promise<any>((resolve) =>
      c2.emit('room:join', { roomCode, name: 'Gio' }, resolve)
    );
    expect(dupExact).toEqual({
      ok: false,
      code: 'NAME_TAKEN',
      error: 'Nome già in uso',
    });

    // 3) Maiuscole/minuscole e spazi extra rifiutati
    const dupCaseSpaces = await new Promise<any>((resolve) =>
      c2.emit('room:join', { roomCode, name: '  gIo  ' }, resolve)
    );
    expect(dupCaseSpaces).toEqual({
      ok: false,
      code: 'NAME_TAKEN',
      error: 'Nome già in uso',
    });

    // 4) Umano entra col nome "Bot Nero" (il 2° colore libero è 'black', 3° è 'blue')
    const joinBotName = await new Promise<any>((resolve) =>
      c2.emit('room:join', { roomCode, name: 'Bot Nero' }, resolve)
    );
    expect(joinBotName.ok).toBe(true);
    const { sessionToken: c2Token, seatId: c2SeatId } = joinBotName.data;

    // Verifica che la stanza abbia solo 2 posti (i tentativi falliti non hanno creato posti fantasma)
    expect(joinBotName.data.room.seats).toHaveLength(2);

    // 5) c2 si disconnette temporaneamente (senza room:leave): il suo nome resta bloccato!
    c2.disconnect();
    await new Promise((r) => setTimeout(r, 40));

    const dupDisconnected = await new Promise<any>((resolve) =>
      c3.emit('room:join', { roomCode, name: '  bot   nero ' }, resolve)
    );
    expect(dupDisconnected).toEqual({
      ok: false,
      code: 'NAME_TAKEN',
      error: 'Nome già in uso',
    });

    // 6) session:resume di c2 funziona normalmente senza far scattare il blocco NAME_TAKEN!
    const c2Resumed = await connectClient(url);
    const resumeRes = await new Promise<any>((resolve) =>
      c2Resumed.emit('session:resume', { roomCode, sessionToken: c2Token }, resolve)
    );
    expect(resumeRes.ok).toBe(true);
    expect(resumeRes.data.seatId).toBe(c2SeatId);

    // 7) c3 entra come "Bot Blu" (che sarebbe il nome di default del 3° colore 'blue')
    // poi l'host aggiunge un Bot: il generatore salta i nomi già presi!
    const joinC3 = await new Promise<any>((resolve) =>
      c3.emit('room:join', { roomCode, name: 'Bot Giallo' }, resolve)
    );
    expect(joinC3.ok).toBe(true);

    // c3 ha preso colore 'blue', quindi il prossimo colore libero per il Bot sarà 'yellow' ("Bot Giallo"!)
    // Ma "Bot Giallo" è già preso da c3 -> il Bot deve ricevere "Bot Giallo 2"!
    const roomStateAfterBotPromise = new Promise<RoomPublicState>((resolve) => {
      const handler = (r: RoomPublicState) => {
        if (r.seats.some((s) => s.isBot)) {
          c1.off('room:state', handler);
          resolve(r);
        }
      };
      c1.on('room:state', handler);
    });
    const addBotRes = await new Promise<any>((resolve) => c1.emit('lobby:addBot', resolve));
    expect(addBotRes.ok).toBe(true);
    const roomAfterBot = await roomStateAfterBotPromise;
    const addedBot = roomAfterBot.seats.find((s) => s.isBot)!;
    expect(addedBot.name).toBe('Bot Giallo 2');

    // Un nuovo umano che tenta di entrare col nome del Bot viene bloccato con NAME_TAKEN
    const c4 = await connectClient(url);
    const dupBotName = await new Promise<any>((resolve) =>
      c4.emit('room:join', { roomCode, name: 'bot giallo 2' }, resolve)
    );
    expect(dupBotName).toEqual({
      ok: false,
      code: 'NAME_TAKEN',
      error: 'Nome già in uso',
    });

    // 8) lobby:setName blocca collisione con altro posto, ma consente di cambiare maiuscole del proprio nome
    const renameConflict = await new Promise<any>((resolve) =>
      c2Resumed.emit('lobby:setName', { name: 'GIO' }, resolve)
    );
    expect(renameConflict).toEqual({
      ok: false,
      code: 'NAME_TAKEN',
      error: 'Nome già in uso',
    });
    const renameSelfCase = await new Promise<any>((resolve) =>
      c2Resumed.emit('lobby:setName', { name: 'BOT NERO' }, resolve)
    );
    expect(renameSelfCase.ok).toBe(true);

    // 9) Uscendo dalla lobby con room:leave il posto viene rimosso e il nome torna subito disponibile!
    const leaveRes = await new Promise<any>((resolve) => c2Resumed.emit('room:leave', resolve));
    expect(leaveRes.ok).toBe(true);

    const rejoinFreedName = await new Promise<any>((resolve) =>
      c4.emit('room:join', { roomCode, name: 'Bot Nero' }, resolve)
    );
    expect(rejoinFreedName.ok).toBe(true);
  });
});
