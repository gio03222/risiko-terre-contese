import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';

export const MAX_CHAT_HISTORY = 100;
export const MAX_CHAT_LENGTH = 300;
export const RATE_LIMIT_MAX_MESSAGES = 5;
export const RATE_LIMIT_WINDOW_MS = 3000;

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const DEFAULT_ICE_SERVERS: readonly IceServerEntry[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/**
 * Legge process.env.ICE_SERVERS_JSON (array JSON di RTCIceServer oppure oggetto { iceServers: [...] }).
 * Se assente o non valido, restituisce i server STUN pubblici di fallback.
 */
export function resolveIceServers(rawEnv?: string): { iceServers: IceServerEntry[] } {
  if (rawEnv && rawEnv.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawEnv);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.iceServers)
          ? parsed.iceServers
          : null;
      if (
        list &&
        list.length > 0 &&
        list.every(
          (item: unknown) =>
            typeof item === 'object' &&
            item !== null &&
            'urls' in item &&
            (typeof (item as IceServerEntry).urls === 'string' ||
              Array.isArray((item as IceServerEntry).urls))
        )
      ) {
        return { iceServers: list as IceServerEntry[] };
      }
    } catch {
      // fallback a STUN pubblici se il JSON è malformato
    }
  }
  return { iceServers: [...DEFAULT_ICE_SERVERS] };
}

export interface ChatMessage {
  id: string;
  seatId: string;
  name: string;
  color: string;
  text: string;
  timestamp: number;
}

export interface VoicePeerInfo {
  seatId: string;
  muted: boolean;
}

export type VoiceSignalType = 'offer' | 'answer' | 'ice';

export interface VoiceSignalIncoming {
  toSeatId: string;
  type: VoiceSignalType;
  data: unknown;
}

export interface VoiceSignalOutgoing {
  fromSeatId: string;
  type: VoiceSignalType;
  data: unknown;
}

export interface CommsParticipantSession {
  roomCode: string;
  seatId: string;
  name: string;
  color: string;
  isBot: boolean;
}

interface RoomCommsState {
  messages: ChatMessage[];
  voicePeers: Map<string, VoicePeerInfo>;
}

/** Validazione pura del testo chat: trim, non vuoto, max 300 caratteri */
export function validateChatText(
  rawText: unknown
): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof rawText !== 'string') {
    return { ok: false, error: 'Testo del messaggio non valido.' };
  }
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Il messaggio non può essere vuoto.' };
  }
  if (trimmed.length > MAX_CHAT_LENGTH) {
    return {
      ok: false,
      error: `Il messaggio supera il limite massimo di ${MAX_CHAT_LENGTH} caratteri.`,
    };
  }
  return { ok: true, text: trimmed };
}

/** Rate limiter sliding-window semplice per socket (es. max 5 messaggi ogni 3 secondi) */
export class SlidingWindowRateLimiter {
  private timestampsByKey = new Map<string, number[]>();

  constructor(
    private readonly maxCount = RATE_LIMIT_MAX_MESSAGES,
    private readonly windowMs = RATE_LIMIT_WINDOW_MS
  ) {}

  public tryConsume(key: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const prev = this.timestampsByKey.get(key) ?? [];
    const recent = prev.filter((t) => t > cutoff);
    if (recent.length >= this.maxCount) {
      this.timestampsByKey.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    this.timestampsByKey.set(key, recent);
    return true;
  }

  public clear(key: string): void {
    this.timestampsByKey.delete(key);
  }
}

export interface CommsManagerDeps {
  io: Server;
  resolveSession: (socketId: string) => CommsParticipantSession | null;
  findSocketIdsForSeat: (roomCode: string, seatId: string) => string[];
}

/**
 * Gestore modulare di Chat testuale (cronologia circolare 100 msg) e Signaling WebRTC Mesh
 * isolato da qualsiasi logica specifica del gioco.
 */
export class CommsManager {
  private rooms = new Map<string, RoomCommsState>();
  private rateLimiter = new SlidingWindowRateLimiter();

  constructor(private readonly deps: CommsManagerDeps) {}

  private getOrCreateRoom(roomCode: string): RoomCommsState {
    let state = this.rooms.get(roomCode);
    if (!state) {
      state = {
        messages: [],
        voicePeers: new Map(),
      };
      this.rooms.set(roomCode, state);
    }
    return state;
  }

  public getRoomHistory(roomCode: string): ChatMessage[] {
    return [...(this.rooms.get(roomCode)?.messages ?? [])];
  }

  public getVoicePeers(roomCode: string): VoicePeerInfo[] {
    const state = this.rooms.get(roomCode);
    if (!state) return [];
    return [...state.voicePeers.values()];
  }

  /** Invia cronologia chat salvata e lista peer vocali correnti al socket appena entrato/riconnesso */
  public sendInitialStateToSocket(socket: Socket, roomCode: string): void {
    const state = this.rooms.get(roomCode);
    socket.emit('chat:history', state ? [...state.messages] : []);
    socket.emit('voice:peers', state ? [...state.voicePeers.values()] : []);
  }

  /** Rimuove il giocatore dal canale vocale (es. su disconnect, leave, kick o conversione in Bot) */
  public handleParticipantLeft(roomCode: string, seatId: string, socketId?: string): void {
    if (socketId) {
      this.rateLimiter.clear(socketId);
    }
    const state = this.rooms.get(roomCode);
    if (!state) return;
    if (state.voicePeers.delete(seatId)) {
      this.deps.io.to(roomCode).emit('voice:peers', [...state.voicePeers.values()]);
    }
  }

  /** Azzera cronologia chat e stato vocale quando la stanza viene distrutta */
  public destroyRoom(roomCode: string): void {
    this.rooms.delete(roomCode);
  }

  public registerSocket(socket: Socket): void {
    socket.on(
      'chat:send',
      (
        payload: { text?: unknown } | undefined,
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const session = this.deps.resolveSession(socket.id);
        if (!session || session.isBot) {
          ack?.({ ok: false, error: 'Sessione non valida per la chat.' });
          return;
        }

        if (!this.rateLimiter.tryConsume(socket.id)) {
          ack?.({
            ok: false,
            error: 'Stai inviando messaggi troppo velocemente. Attendi qualche secondo.',
          });
          return;
        }

        const validated = validateChatText(payload?.text);
        if (!validated.ok) {
          ack?.({ ok: false, error: validated.error });
          return;
        }

        const roomState = this.getOrCreateRoom(session.roomCode);
        const msg: ChatMessage = {
          id: crypto.randomUUID(),
          seatId: session.seatId,
          name: session.name,
          color: session.color,
          text: validated.text,
          timestamp: Date.now(),
        };

        roomState.messages.push(msg);
        if (roomState.messages.length > MAX_CHAT_HISTORY) {
          roomState.messages.splice(0, roomState.messages.length - MAX_CHAT_HISTORY);
        }

        this.deps.io.to(session.roomCode).emit('chat:message', msg);
        ack?.({ ok: true });
      }
    );

    socket.on(
      'voice:join',
      (ack?: (res: { ok: boolean; error?: string; peers?: VoicePeerInfo[] }) => void) => {
        const session = this.deps.resolveSession(socket.id);
        if (!session || session.isBot) {
          ack?.({ ok: false, error: 'Sessione non valida per il canale vocale.' });
          return;
        }

        const roomState = this.getOrCreateRoom(session.roomCode);
        roomState.voicePeers.set(session.seatId, {
          seatId: session.seatId,
          muted: false,
        });

        const peers = [...roomState.voicePeers.values()];
        this.deps.io.to(session.roomCode).emit('voice:peers', peers);
        ack?.({ ok: true, peers });
      }
    );

    socket.on('voice:leave', (ack?: (res: { ok: boolean }) => void) => {
      const session = this.deps.resolveSession(socket.id);
      if (session) {
        const roomState = this.rooms.get(session.roomCode);
        if (roomState && roomState.voicePeers.delete(session.seatId)) {
          this.deps.io.to(session.roomCode).emit('voice:peers', [...roomState.voicePeers.values()]);
        }
      }
      ack?.({ ok: true });
    });

    socket.on(
      'voice:mute',
      (
        payload: { muted?: unknown } | undefined,
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const session = this.deps.resolveSession(socket.id);
        if (!session || session.isBot) {
          ack?.({ ok: false, error: 'Sessione non valida.' });
          return;
        }
        const roomState = this.rooms.get(session.roomCode);
        const peer = roomState?.voicePeers.get(session.seatId);
        if (!roomState || !peer) {
          ack?.({ ok: false, error: 'Non sei connesso al canale vocale.' });
          return;
        }
        peer.muted = Boolean(payload?.muted);
        this.deps.io.to(session.roomCode).emit('voice:peers', [...roomState.voicePeers.values()]);
        ack?.({ ok: true });
      }
    );

    socket.on(
      'voice:signal',
      (
        payload: Partial<VoiceSignalIncoming> | undefined,
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const sender = this.deps.resolveSession(socket.id);
        if (!sender || sender.isBot) {
          ack?.({ ok: false, error: 'Sessione mittente non valida.' });
          return;
        }

        const roomState = this.rooms.get(sender.roomCode);
        if (!roomState || !roomState.voicePeers.has(sender.seatId)) {
          ack?.({ ok: false, error: 'Il mittente non è attivo nel canale vocale.' });
          return;
        }

        const toSeatId = typeof payload?.toSeatId === 'string' ? payload.toSeatId : '';
        const signalType = payload?.type;
        if (
          !toSeatId ||
          toSeatId === sender.seatId ||
          (signalType !== 'offer' && signalType !== 'answer' && signalType !== 'ice')
        ) {
          ack?.({ ok: false, error: 'Parametri di signaling non validi.' });
          return;
        }

        // Verifica che anche il destinatario sia nella stessa stanza E nel canale vocale
        if (!roomState.voicePeers.has(toSeatId)) {
          ack?.({
            ok: false,
            error: 'Il destinatario non si trova nel canale vocale della stanza.',
          });
          return;
        }

        const targetSocketIds = this.deps.findSocketIdsForSeat(sender.roomCode, toSeatId);
        if (targetSocketIds.length === 0) {
          ack?.({ ok: false, error: 'Socket destinatario non raggiungibile.' });
          return;
        }

        const outgoing: VoiceSignalOutgoing = {
          fromSeatId: sender.seatId,
          type: signalType,
          data: payload?.data,
        };

        for (const targetSockId of targetSocketIds) {
          this.deps.io.to(targetSockId).emit('voice:signal', outgoing);
        }

        ack?.({ ok: true });
      }
    );

    socket.on('disconnect', () => {
      this.rateLimiter.clear(socket.id);
    });
  }
}
