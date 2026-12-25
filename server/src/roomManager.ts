import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  DEFAULT_GAME_SETTINGS,
  PLAYER_COLORS,
  PLAYER_COLOR_META,
  applyAction,
  chooseBotAction,
  createInitialGameState,
  createPlayerView,
  type AckResult,
  type ClientToServerEvents,
  type GameAction,
  type GameEvent,
  type GameSettings,
  type GameState,
  type LobbySeat,
  type PlayerColor,
  type RandomIntFn,
  type RoomPublicState,
  type ServerToClientEvents,
  type SessionCredentials,
} from '@risiko/shared';
import { CommsManager } from './comms.js';

type TypedServer = Server<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

interface InternalSeat extends LobbySeat {
  sessionToken: string;
}

interface RoomInstance {
  roomCode: string;
  status: 'LOBBY' | 'IN_GAME';
  hostSeatId: string;
  seats: InternalSeat[];
  settings: GameSettings;
  game: GameState | null;
  defenseTimer: NodeJS.Timeout | null;
  botTimer: NodeJS.Timeout | null;
  cleanupTimer: NodeJS.Timeout | null;
  nextSeatSeq: number;
  createdAt: number;
}

const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROOM_IDLE_CLEANUP_MS = 45 * 60 * 1000;

export const cryptoRng: RandomIntFn = (min: number, max: number): number => {
  if (min >= max) return min;
  return crypto.randomInt(min, max + 1);
};

function sanitizeName(raw: string): string {
  const cleaned = (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
  return cleaned || 'Generale';
}

function normalizeRoomCode(raw: string): string {
  const up = (raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!up) return '';
  if (up.startsWith('RISK-')) return up;
  if (/^[A-Z0-9]{4}$/.test(up)) return `RISK-${up}`;
  return up;
}

export class RoomManager {
  private rooms = new Map<string, RoomInstance>();
  private socketBinding = new Map<string, { roomCode: string; seatId: string }>();
  public readonly comms: CommsManager;

  constructor(private io: TypedServer) {
    this.comms = new CommsManager({
      io: this.io as unknown as Server,
      resolveSession: (socketId) => {
        const binding = this.socketBinding.get(socketId);
        if (!binding) return null;
        const room = this.rooms.get(binding.roomCode);
        if (!room) return null;
        const seat = room.seats.find((s) => s.seatId === binding.seatId);
        if (!seat) return null;
        return {
          roomCode: room.roomCode,
          seatId: seat.seatId,
          name: seat.name,
          color: seat.color,
          isBot: seat.isBot,
        };
      },
      findSocketIdsForSeat: (roomCode, seatId) => {
        const out: string[] = [];
        for (const [sockId, b] of this.socketBinding.entries()) {
          if (b.roomCode === roomCode && b.seatId === seatId) {
            out.push(sockId);
          }
        }
        return out;
      },
    });
  }

  public get roomCount(): number {
    return this.rooms.size;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      let suffix = '';
      for (let i = 0; i < 4; i++) {
        suffix += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
      }
      const code = `RISK-${suffix}`;
      if (!this.rooms.has(code)) return code;
    }
    return `RISK-${Date.now().toString(36).slice(-4).toUpperCase()}`;
  }

  private pickAvailableColor(room: RoomInstance): PlayerColor | null {
    const used = new Set(room.seats.map((s) => s.color));
    for (const c of PLAYER_COLORS) {
      if (!used.has(c)) return c;
    }
    return null;
  }

  private toPublicRoom(room: RoomInstance): RoomPublicState {
    return {
      roomCode: room.roomCode,
      status: room.status,
      hostSeatId: room.hostSeatId,
      settings: { ...room.settings },
      seats: room.seats.map((s) => ({
        seatId: s.seatId,
        name: s.name,
        color: s.color,
        isBot: s.isBot,
        isHost: s.seatId === room.hostSeatId,
        connected: s.connected,
        disconnectedAt: s.disconnectedAt,
        autoMaxDefense: room.game
          ? (room.game.players[s.seatId]?.autoMaxDefense ?? s.autoMaxDefense)
          : s.autoMaxDefense,
      })),
    };
  }

  private broadcastRoomState(room: RoomInstance): void {
    this.io.to(room.roomCode).emit('room:state', this.toPublicRoom(room));
  }

  private broadcastGameStateAndEvents(room: RoomInstance, events: GameEvent[] = []): void {
    if (!room.game) return;
    const socketsInRoom = this.io.sockets.adapter.rooms.get(room.roomCode);
    if (!socketsInRoom) return;

    for (const socketId of socketsInRoom) {
      const sock = this.io.sockets.sockets.get(socketId);
      if (!sock) continue;
      const binding = this.socketBinding.get(socketId);
      const seatId = binding?.roomCode === room.roomCode ? binding.seatId : null;

      if (events.length > 0) {
        const filteredEvents = events.map((ev) => {
          if (ev.type === 'CARD_DRAWN' && ev.playerId !== seatId) {
            return { ...ev, cardId: 'hidden' };
          }
          return ev;
        });
        sock.emit('game:events', filteredEvents);
      }

      sock.emit('game:state', createPlayerView(room.game, seatId));
    }
  }

  private clearGameTimers(room: RoomInstance): void {
    if (room.defenseTimer) {
      clearTimeout(room.defenseTimer);
      room.defenseTimer = null;
    }
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  private refreshCleanupTimer(room: RoomInstance): void {
    const anyHumanConnected = room.seats.some((s) => !s.isBot && s.connected);
    if (anyHumanConnected) {
      if (room.cleanupTimer) {
        clearTimeout(room.cleanupTimer);
        room.cleanupTimer = null;
      }
      return;
    }

    if (!room.cleanupTimer) {
      room.cleanupTimer = setTimeout(() => {
        this.clearGameTimers(room);
        this.comms.destroyRoom(room.roomCode);
        this.rooms.delete(room.roomCode);
      }, ROOM_IDLE_CLEANUP_MS);
    }
  }

  private scheduleGameTimers(room: RoomInstance): void {
    this.clearGameTimers(room);
    const game = room.game;
    if (!game || game.phase === 'GAME_OVER') return;

    // 1. Timer 15s per scelta manuale dei dadi di difesa
    if (game.phase === 'DEFENSE_CHOICE' && game.pendingDefense) {
      const pending = game.pendingDefense;
      const defender = game.players[pending.defenderId];

      // Se nel frattempo il difensore è diventato un bot o si è disconnesso, risolvi immediatamente
      if (!defender || defender.isBot || !defender.connected) {
        const delay = defender?.isBot ? 250 : 20;
        room.defenseTimer = setTimeout(() => {
          this.executeInternalAction(room, pending.defenderId, {
            type: 'DEFEND_DICE',
            dice: pending.maxDefenderDice,
            isTimeout: true,
          });
        }, delay);
        return;
      }

      const waitMs = Math.max(50, pending.deadlineMs - Date.now());
      room.defenseTimer = setTimeout(() => {
        if (
          room.game?.phase === 'DEFENSE_CHOICE' &&
          room.game.pendingDefense?.defenderId === pending.defenderId
        ) {
          this.executeInternalAction(room, pending.defenderId, {
            type: 'DEFEND_DICE',
            dice: pending.maxDefenderDice,
            isTimeout: true,
          });
        }
      }, waitMs);
      return;
    }

    // 2. Piazzamento iniziale simultaneo per tutti i Bot presenti
    if (
      game.phase === 'INITIAL_PLACEMENT' &&
      game.settings.initialPlacementMode === 'simultaneous'
    ) {
      const pendingBotId = game.turnOrder.find((pid) => {
        const p = game.players[pid];
        return p?.isBot && !p.eliminated && !p.initialPlacementDone;
      });
      if (pendingBotId) {
        room.botTimer = setTimeout(() => {
          if (!room.game || room.game.phase !== 'INITIAL_PLACEMENT') return;
          const act = chooseBotAction(room.game, pendingBotId);
          if (act) {
            this.executeInternalAction(room, pendingBotId, act);
          }
        }, 120);
      }
      return;
    }

    // 3. Turno automatico del Bot AI
    const activePlayer = game.players[game.currentTurnPlayerId];
    if (activePlayer?.isBot && !activePlayer.eliminated) {
      const delayMs =
        game.phase === 'INITIAL_PLACEMENT'
          ? 160
          : game.phase === 'ATTACK'
            ? 2300
            : 450;

      room.botTimer = setTimeout(() => {
        if (!room.game || room.game.phase === 'GAME_OVER') return;
        const botId = room.game.currentTurnPlayerId;
        const botAction = chooseBotAction(room.game, botId);
        if (botAction) {
          this.executeInternalAction(room, botId, botAction);
        }
      }, delayMs);
    }
  }

  private executeInternalAction(
    room: RoomInstance,
    actorId: string,
    action: GameAction
  ): AckResult<true> {
    if (!room.game) {
      return { ok: false, error: 'La partita non è ancora iniziata.' };
    }
    const res = applyAction(room.game, actorId, action, cryptoRng, Date.now());
    if (!res.ok) {
      return { ok: false, error: res.error };
    }

    room.game = res.state;
    // Sincronizza preferenza autoMaxDefense anche sul seat della stanza
    const seat = room.seats.find((s) => s.seatId === actorId);
    if (seat && room.game.players[actorId]) {
      seat.autoMaxDefense = room.game.players[actorId].autoMaxDefense;
    }

    this.broadcastRoomState(room);
    this.broadcastGameStateAndEvents(room, res.events);
    this.scheduleGameTimers(room);
    return { ok: true, data: true };
  }

  private bindSocketToSeat(socket: TypedSocket, room: RoomInstance, seat: InternalSeat): void {
    // Scollega eventuale binding precedente del socket
    this.unbindSocket(socket, false);

    // Se c'era un vecchio socket collegato allo stesso seat, scollegalo silenziosamente
    for (const [otherSockId, b] of this.socketBinding.entries()) {
      if (otherSockId !== socket.id && b.roomCode === room.roomCode && b.seatId === seat.seatId) {
        this.socketBinding.delete(otherSockId);
        const oldSock = this.io.sockets.sockets.get(otherSockId);
        oldSock?.leave(room.roomCode);
      }
    }

    this.socketBinding.set(socket.id, { roomCode: room.roomCode, seatId: seat.seatId });
    socket.join(room.roomCode);
    seat.connected = true;
    seat.disconnectedAt = undefined;
    if (room.game?.players[seat.seatId]) {
      room.game.players[seat.seatId].connected = true;
    }
    this.refreshCleanupTimer(room);
  }

  private unbindSocket(socket: TypedSocket, explicitLeave: boolean): void {
    const binding = this.socketBinding.get(socket.id);
    if (!binding) return;
    this.socketBinding.delete(socket.id);
    socket.leave(binding.roomCode);

    const room = this.rooms.get(binding.roomCode);
    if (!room) return;
    const seat = room.seats.find((s) => s.seatId === binding.seatId);
    if (!seat) return;

    // Verifica se esiste un altro socket attivo sullo stesso seat
    const stillBound = [...this.socketBinding.values()].some(
      (b) => b.roomCode === room.roomCode && b.seatId === seat.seatId
    );
    if (stillBound) return;

    this.comms.handleParticipantLeft(room.roomCode, seat.seatId, socket.id);

    if (explicitLeave && room.status === 'LOBBY') {
      room.seats = room.seats.filter((s) => s.seatId !== seat.seatId);
      const remainingHumans = room.seats.filter((s) => !s.isBot);
      if (remainingHumans.length === 0) {
        this.clearGameTimers(room);
        if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
        this.comms.destroyRoom(room.roomCode);
        this.rooms.delete(room.roomCode);
        return;
      }
      if (room.hostSeatId === seat.seatId) {
        room.hostSeatId = remainingHumans[0].seatId;
      }
      this.broadcastRoomState(room);
      return;
    }

    seat.connected = false;
    seat.disconnectedAt = Date.now();
    if (room.game?.players[seat.seatId]) {
      room.game.players[seat.seatId].connected = false;
    }

    // Se il difensore si disconnette proprio durante DEFENSE_CHOICE, tira subito il massimo senza bloccare il tavolo
    if (
      room.game?.phase === 'DEFENSE_CHOICE' &&
      room.game.pendingDefense?.defenderId === seat.seatId
    ) {
      this.executeInternalAction(room, seat.seatId, {
        type: 'DEFEND_DICE',
        dice: room.game.pendingDefense.maxDefenderDice,
        isTimeout: true,
      });
    } else {
      this.broadcastRoomState(room);
      if (room.game) {
        this.broadcastGameStateAndEvents(room);
      }
    }

    this.refreshCleanupTimer(room);
  }

  public registerSocket(socket: TypedSocket): void {
    this.comms.registerSocket(socket as unknown as Socket);

    socket.on('room:create', ({ name }, ack) => {
      const roomCode = this.generateRoomCode();
      const seatId = 'seat_1';
      const sessionToken = crypto.randomUUID();
      const playerName = sanitizeName(name);

      const hostSeat: InternalSeat = {
        seatId,
        name: playerName,
        color: 'red',
        isBot: false,
        isHost: true,
        connected: true,
        autoMaxDefense: true,
        sessionToken,
      };

      const room: RoomInstance = {
        roomCode,
        status: 'LOBBY',
        hostSeatId: seatId,
        seats: [hostSeat],
        settings: { ...DEFAULT_GAME_SETTINGS },
        game: null,
        defenseTimer: null,
        botTimer: null,
        cleanupTimer: null,
        nextSeatSeq: 2,
        createdAt: Date.now(),
      };

      this.rooms.set(roomCode, room);
      this.bindSocketToSeat(socket, room, hostSeat);
      this.comms.sendInitialStateToSocket(socket as unknown as Socket, roomCode);

      const creds: SessionCredentials = { roomCode, seatId, sessionToken };
      ack({
        ok: true,
        data: { ...creds, room: this.toPublicRoom(room) },
      });
    });

    socket.on('room:join', ({ roomCode: rawCode, name }, ack) => {
      const roomCode = normalizeRoomCode(rawCode);
      const room = this.rooms.get(roomCode);
      if (!room) {
        ack({ ok: false, error: 'Stanza non trovata. Verifica il codice (es. RISK-42KP).' });
        return;
      }
      if (room.status !== 'LOBBY') {
        ack({
          ok: false,
          error: 'La partita è già in corso. Usa lo stesso browser/dispositivo per riconnetterti.',
        });
        return;
      }
      if (room.seats.length >= 6) {
        ack({ ok: false, error: 'La stanza è piena (massimo 6 giocatori).' });
        return;
      }

      const color = this.pickAvailableColor(room);
      if (!color) {
        ack({ ok: false, error: 'Nessun colore disponibile.' });
        return;
      }

      const seatId = `seat_${room.nextSeatSeq++}`;
      const sessionToken = crypto.randomUUID();
      const newSeat: InternalSeat = {
        seatId,
        name: sanitizeName(name),
        color,
        isBot: false,
        isHost: false,
        connected: true,
        autoMaxDefense: true,
        sessionToken,
      };

      room.seats.push(newSeat);
      this.bindSocketToSeat(socket, room, newSeat);
      this.comms.sendInitialStateToSocket(socket as unknown as Socket, roomCode);
      this.broadcastRoomState(room);

      ack({
        ok: true,
        data: {
          roomCode,
          seatId,
          sessionToken,
          room: this.toPublicRoom(room),
        },
      });
    });

    socket.on('session:resume', ({ roomCode: rawCode, sessionToken }, ack) => {
      const roomCode = normalizeRoomCode(rawCode);
      const room = this.rooms.get(roomCode);
      if (!room) {
        ack({ ok: false, error: 'La stanza non è più attiva sul server.' });
        return;
      }
      const seat = room.seats.find((s) => !s.isBot && s.sessionToken === sessionToken);
      if (!seat) {
        ack({ ok: false, error: 'Sessione non valida o scaduta per questa stanza.' });
        return;
      }

      this.bindSocketToSeat(socket, room, seat);
      this.comms.sendInitialStateToSocket(socket as unknown as Socket, roomCode);
      this.broadcastRoomState(room);
      if (room.game) {
        this.broadcastGameStateAndEvents(room);
      }

      ack({
        ok: true,
        data: {
          roomCode,
          seatId: seat.seatId,
          sessionToken: seat.sessionToken,
          room: this.toPublicRoom(room),
          game: room.game ? createPlayerView(room.game, seat.seatId) : null,
        },
      });
    });

    socket.on('room:leave', (ack) => {
      this.unbindSocket(socket, true);
      ack?.({ ok: true, data: true });
    });

    socket.on('lobby:setColor', ({ color }, ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      if (room.status !== 'LOBBY') {
        return ack({ ok: false, error: 'Non puoi cambiare colore a partita iniziata.' });
      }
      if (!PLAYER_COLORS.includes(color)) {
        return ack({ ok: false, error: 'Colore non valido.' });
      }
      const occupied = room.seats.find((s) => s.color === color && s.seatId !== seat.seatId);
      if (occupied) {
        // Se il colore è occupato da un Bot e a chiederlo è un umano, scambiali comodamente!
        if (occupied.isBot) {
          occupied.color = seat.color;
          occupied.name = `Bot ${PLAYER_COLOR_META[occupied.color].name}`;
          seat.color = color;
          this.broadcastRoomState(room);
          return ack({ ok: true, data: true });
        }
        return ack({ ok: false, error: 'Colore già scelto da un altro giocatore.' });
      }
      seat.color = color;
      this.broadcastRoomState(room);
      ack({ ok: true, data: true });
    });

    socket.on('lobby:setName', ({ name }, ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      seat.name = sanitizeName(name);
      if (room.game?.players[seat.seatId]) {
        room.game.players[seat.seatId].name = seat.name;
        this.broadcastGameStateAndEvents(room);
      }
      this.broadcastRoomState(room);
      ack({ ok: true, data: true });
    });

    socket.on('lobby:setAutoMaxDefense', ({ autoMaxDefense }, ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      seat.autoMaxDefense = Boolean(autoMaxDefense);

      if (room.game) {
        return ack(
          this.executeInternalAction(room, seat.seatId, {
            type: 'SET_AUTO_MAX_DEFENSE',
            autoMaxDefense: Boolean(autoMaxDefense),
          })
        );
      }

      this.broadcastRoomState(room);
      ack({ ok: true, data: true });
    });

    socket.on('lobby:addBot', (ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      if (room.hostSeatId !== seat.seatId) {
        return ack({ ok: false, error: 'Solo il creatore della stanza può aggiungere Bot.' });
      }
      if (room.status !== 'LOBBY') {
        return ack({ ok: false, error: 'La partita è già iniziata.' });
      }
      if (room.seats.length >= 6) {
        return ack({ ok: false, error: 'Massimo 6 giocatori raggiunto.' });
      }
      const color = this.pickAvailableColor(room);
      if (!color) {
        return ack({ ok: false, error: 'Nessun colore disponibile.' });
      }

      const botSeat: InternalSeat = {
        seatId: `bot_${room.nextSeatSeq++}`,
        name: `Bot ${PLAYER_COLOR_META[color].name}`,
        color,
        isBot: true,
        isHost: false,
        connected: true,
        autoMaxDefense: true,
        sessionToken: '',
      };
      room.seats.push(botSeat);
      this.broadcastRoomState(room);
      ack({ ok: true, data: true });
    });

    socket.on('lobby:removeSeat', ({ seatId }, ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      if (room.hostSeatId !== seat.seatId) {
        return ack({ ok: false, error: 'Solo il creatore della stanza può rimuovere giocatori.' });
      }
      if (room.status !== 'LOBBY') {
        return ack({ ok: false, error: 'La partita è già iniziata.' });
      }
      if (seatId === room.hostSeatId) {
        return ack({ ok: false, error: 'Non puoi rimuovere te stesso.' });
      }
      const target = room.seats.find((s) => s.seatId === seatId);
      if (!target) {
        return ack({ ok: false, error: 'Posto non trovato.' });
      }

      room.seats = room.seats.filter((s) => s.seatId !== seatId);
      this.comms.handleParticipantLeft(room.roomCode, seatId);

      // Notifica eventuale socket umano rimosso
      for (const [sockId, b] of this.socketBinding.entries()) {
        if (b.roomCode === room.roomCode && b.seatId === seatId) {
          this.socketBinding.delete(sockId);
          const targetSock = this.io.sockets.sockets.get(sockId);
          targetSock?.leave(room.roomCode);
          targetSock?.emit('room:kicked', 'Sei stato rimosso dalla stanza.');
        }
      }

      this.broadcastRoomState(room);
      ack({ ok: true, data: true });
    });

    socket.on('lobby:updateSettings', (patch, ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      if (room.hostSeatId !== seat.seatId) {
        return ack({ ok: false, error: 'Solo il creatore della stanza può modificare le regole.' });
      }
      if (room.status !== 'LOBBY') {
        return ack({ ok: false, error: 'La partita è già iniziata.' });
      }
      if (typeof patch.minThreeReinforcement === 'boolean') {
        room.settings.minThreeReinforcement = patch.minThreeReinforcement;
      }
      if (
        patch.initialPlacementMode === 'turns' ||
        patch.initialPlacementMode === 'simultaneous'
      ) {
        room.settings.initialPlacementMode = patch.initialPlacementMode;
      }
      this.broadcastRoomState(room);
      ack({ ok: true, data: true });
    });

    socket.on('lobby:start', (ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      if (room.hostSeatId !== seat.seatId) {
        return ack({ ok: false, error: 'Solo il creatore della stanza può avviare la partita.' });
      }
      if (room.status !== 'LOBBY') {
        return ack({ ok: false, error: 'La partita è già in corso.' });
      }
      if (room.seats.length < 3 || room.seats.length > 6) {
        return ack({
          ok: false,
          error: 'Servono da 3 a 6 giocatori (aggiungi amici o Bot IA per arrivare ad almeno 3).',
        });
      }

      room.game = createInitialGameState(
        room.seats.map((s) => ({
          id: s.seatId,
          name: s.name,
          color: s.color,
          isBot: s.isBot,
          connected: s.connected,
          autoMaxDefense: s.autoMaxDefense,
        })),
        cryptoRng,
        { settings: room.settings, nowMs: Date.now() }
      );
      room.status = 'IN_GAME';

      this.broadcastRoomState(room);
      this.broadcastGameStateAndEvents(room);
      this.scheduleGameTimers(room);
      ack({ ok: true, data: true });
    });

    socket.on('lobby:backToLobby', (ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      if (room.hostSeatId !== seat.seatId) {
        return ack({ ok: false, error: 'Solo il creatore della stanza può tornare alla lobby.' });
      }
      this.clearGameTimers(room);
      room.game = null;
      room.status = 'LOBBY';
      this.broadcastRoomState(room);
      ack({ ok: true, data: true });
    });

    socket.on('game:action', (action, ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      ack(this.executeInternalAction(room, seat.seatId, action));
    });

    socket.on('host:botTakeover', ({ seatId }, ack) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return ack({ ok: false, error: 'Non sei in una stanza.' });
      const { room, seat } = ctx;
      if (room.hostSeatId !== seat.seatId) {
        return ack({ ok: false, error: 'Solo l’host può affidare un posto al Bot.' });
      }
      const targetSeat = room.seats.find((s) => s.seatId === seatId);
      if (!targetSeat || targetSeat.isBot) {
        return ack({ ok: false, error: 'Giocatore non valido.' });
      }
      if (targetSeat.connected) {
        return ack({ ok: false, error: 'Il giocatore è attualmente connesso.' });
      }

      targetSeat.isBot = true;
      targetSeat.connected = true;
      targetSeat.sessionToken = '';
      targetSeat.name = `${targetSeat.name} (Bot)`;
      this.comms.handleParticipantLeft(room.roomCode, seatId);
      if (room.game?.players[seatId]) {
        room.game.players[seatId].isBot = true;
        room.game.players[seatId].connected = true;
        room.game.players[seatId].name = targetSeat.name;
      }

      this.broadcastRoomState(room);
      if (room.game) {
        this.broadcastGameStateAndEvents(room);
        this.scheduleGameTimers(room);
      }
      ack({ ok: true, data: true });
    });

    socket.on('disconnect', () => {
      this.unbindSocket(socket, false);
    });
  }

  private getSocketContext(
    socket: TypedSocket
  ): { room: RoomInstance; seat: InternalSeat } | null {
    const binding = this.socketBinding.get(socket.id);
    if (!binding) return null;
    const room = this.rooms.get(binding.roomCode);
    if (!room) return null;
    const seat = room.seats.find((s) => s.seatId === binding.seatId);
    if (!seat) return null;
    return { room, seat };
  }
}
