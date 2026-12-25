import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CommsManager,
  DEFAULT_ICE_SERVERS,
  MAX_CHAT_HISTORY,
  MAX_CHAT_LENGTH,
  SlidingWindowRateLimiter,
  resolveIceServers,
  validateChatText,
  type ChatMessage,
  type VoicePeerInfo,
} from '../src/comms.js';
import { RoomManager } from '../src/roomManager.js';

describe('Modulo Comms — Unit Test Validazione, Rate Limit, Cronologia Circolare e ICE', () => {
  it('valida, fa trim e rispetta il limite massimo di 300 caratteri', () => {
    expect(validateChatText(null).ok).toBe(false);
    expect(validateChatText(123).ok).toBe(false);
    expect(validateChatText('').ok).toBe(false);
    expect(validateChatText('   \n\t  ').ok).toBe(false);

    const trimmed = validateChatText('   Attacco la Kamchatka!   ');
    expect(trimmed).toEqual({ ok: true, text: 'Attacco la Kamchatka!' });

    const exact300 = 'a'.repeat(MAX_CHAT_LENGTH);
    expect(validateChatText(`  ${exact300}  `)).toEqual({ ok: true, text: exact300 });

    const over300 = 'a'.repeat(MAX_CHAT_LENGTH + 1);
    const rejected = validateChatText(over300);
    expect(rejected.ok).toBe(false);
  });

  it('applica il rate limit sliding-window di max 5 messaggi ogni 3 secondi per socket', () => {
    const limiter = new SlidingWindowRateLimiter(5, 3000);
    const sock = 'sock-1';

    for (let i = 0; i < 5; i++) {
      expect(limiter.tryConsume(sock, 1000 + i * 100)).toBe(true);
    }
    // 6° messaggio entro i 3 secondi bloccato
    expect(limiter.tryConsume(sock, 2500)).toBe(false);
    // Un altro socket non viene penalizzato
    expect(limiter.tryConsume('sock-2', 2500)).toBe(true);
    // Dopo che la finestra di 3000ms è trascorsa dal primo messaggio (1000 + 3001 = 4001), torna consentito
    expect(limiter.tryConsume(sock, 4001)).toBe(true);
  });

  it('legge ICE_SERVERS_JSON valido o usa i server STUN pubblici di fallback', () => {
    expect(resolveIceServers(undefined).iceServers).toEqual([...DEFAULT_ICE_SERVERS]);
    expect(resolveIceServers('non-json{').iceServers).toEqual([...DEFAULT_ICE_SERVERS]);
    expect(resolveIceServers('[]').iceServers).toEqual([...DEFAULT_ICE_SERVERS]);

    const customTurn = JSON.stringify([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'p' },
    ]);
    const parsed = resolveIceServers(customTurn);
    expect(parsed.iceServers).toHaveLength(2);
    expect(parsed.iceServers[1].username).toBe('u');
  });

  it('mantiene una cronologia circolare di esattamente 100 messaggi e la azzera su destroyRoom', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));

      const emittedToRoom: ChatMessage[] = [];
      const fakeIo = {
        to: () => ({
          emit: (ev: string, payload: ChatMessage) => {
            if (ev === 'chat:message') emittedToRoom.push(payload);
          },
        }),
      } as unknown as Server;

      const comms = new CommsManager({
        io: fakeIo,
        resolveSession: () => ({
          roomCode: 'RISK-TEST',
          seatId: 'p1',
          name: 'Gioele',
          color: 'red',
          isBot: false,
        }),
        findSocketIdsForSeat: () => ['sock-p1'],
      });

      const handlers = new Map<string, (...args: any[]) => void>();
      const fakeSocket = {
        id: 'sock-p1',
        on: (ev: string, fn: (...args: any[]) => void) => {
          handlers.set(ev, fn);
        },
      } as any;

      comms.registerSocket(fakeSocket);
      const sendHandler = handlers.get('chat:send')!;

      // Invia 105 messaggi avanzando l'orologio ogni 5 messaggi per rispettare il rate limiter
      for (let i = 1; i <= 105; i++) {
        let ackRes: { ok: boolean } | undefined;
        sendHandler({ text: `Messaggio #${i}` }, (r: { ok: boolean }) => {
          ackRes = r;
        });
        expect(ackRes?.ok).toBe(true);
        if (i % 5 === 0) {
          vi.advanceTimersByTime(3100);
        }
      }

      const history = comms.getRoomHistory('RISK-TEST');
      expect(history).toHaveLength(MAX_CHAT_HISTORY);
      expect(history[0].text).toBe('Messaggio #6');
      expect(history[99].text).toBe('Messaggio #105');

      // Distruzione stanza azzera la cronologia
      comms.destroyRoom('RISK-TEST');
      expect(comms.getRoomHistory('RISK-TEST')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Modulo Comms — Integrazione Socket.io (Chat Autoritativa & Sicurezza Signaling WebRTC)', () => {
  let httpServer: http.Server | null = null;
  let ioServer: Server | null = null;
  let roomManager: RoomManager | null = null;
  const clients: ClientSocket[] = [];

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
    roomManager = null;
  });

  function startServer(): Promise<string> {
    return new Promise((resolve) => {
      httpServer = http.createServer();
      ioServer = new Server(httpServer);
      roomManager = new RoomManager(ioServer as any);
      ioServer.on('connection', (sock) => roomManager!.registerSocket(sock as any));
      httpServer.listen(0, '127.0.0.1', () => {
        const port = (httpServer!.address() as AddressInfo).port;
        resolve(`http://127.0.0.1:${port}`);
      });
    });
  }

  function connectClient(url: string): Promise<ClientSocket> {
    return new Promise((resolve) => {
      const c = createClient(url, {
        transports: ['websocket'],
        forceNew: true,
      });
      clients.push(c);
      c.on('connect', () => resolve(c));
    });
  }

  it('ignora campi contraffatti in chat:send, applica rate limit e invia chat:history a join/resume', async () => {
    const url = await startServer();
    const c1 = await connectClient(url);
    const c2 = await connectClient(url);

    const created = await new Promise<any>((resolve) =>
      c1.emit('room:create', { name: 'Gioele' }, resolve)
    );
    expect(created.ok).toBe(true);
    const { roomCode, seatId: p1SeatId } = created.data;

    // c1 tenta di falsificare seatId, name e color nel payload client
    const msgPromise = new Promise<ChatMessage>((resolve) => c1.once('chat:message', resolve));
    const sendAck = await new Promise<any>((resolve) =>
      c1.emit(
        'chat:send',
        {
          text: '  Ciao a tutti!  ',
          seatId: 'fake-seat',
          name: 'Hacker',
          color: 'purple',
        },
        resolve
      )
    );
    expect(sendAck.ok).toBe(true);

    const received = await msgPromise;
    expect(received.seatId).toBe(p1SeatId);
    expect(received.name).toBe('Gioele');
    expect(received.text).toBe('Ciao a tutti!');

    // c2 entra nella stanza e riceve subito chat:history con il messaggio precedente
    const historyPromise = new Promise<ChatMessage[]>((resolve) =>
      c2.once('chat:history', resolve)
    );
    const joined = await new Promise<any>((resolve) =>
      c2.emit('room:join', { roomCode, name: 'Marco' }, resolve)
    );
    expect(joined.ok).toBe(true);
    const historyOnJoin = await historyPromise;
    expect(historyOnJoin).toHaveLength(1);
    expect(historyOnJoin[0].text).toBe('Ciao a tutti!');

    // Verifica rate limit reale su c2: 5 messaggi accettati, il 6° rifiutato
    for (let i = 1; i <= 5; i++) {
      const r = await new Promise<any>((resolve) =>
        c2.emit('chat:send', { text: `msg ${i}` }, resolve)
      );
      expect(r.ok).toBe(true);
    }
    const sixth = await new Promise<any>((resolve) =>
      c2.emit('chat:send', { text: 'msg 6 spam' }, resolve)
    );
    expect(sixth.ok).toBe(false);
  });

  it('voice:signal rifiuta inoltri fuori stanza o fuori canale vocale e inoltra solo al destinatario reale', async () => {
    const url = await startServer();
    const c1 = await connectClient(url);
    const c2 = await connectClient(url);
    const c3 = await connectClient(url);
    const cOutsider = await connectClient(url);

    // Stanza A con 3 giocatori umani (c1, c2, c3)
    const roomA = await new Promise<any>((resolve) =>
      c1.emit('room:create', { name: 'Alice' }, resolve)
    );
    const codeA = roomA.data.roomCode;
    const seat1 = roomA.data.seatId;

    const join2 = await new Promise<any>((resolve) =>
      c2.emit('room:join', { roomCode: codeA, name: 'Bruno' }, resolve)
    );
    const seat2 = join2.data.seatId;

    const join3 = await new Promise<any>((resolve) =>
      c3.emit('room:join', { roomCode: codeA, name: 'Chiara' }, resolve)
    );
    const seat3 = join3.data.seatId;

    // Stanza B separata con cOutsider che entra anche in vocale nella propria stanza
    const roomB = await new Promise<any>((resolve) =>
      cOutsider.emit('room:create', { name: 'Intruso' }, resolve)
    );
    const outsiderSeat = roomB.data.seatId;
    const outsiderVoice = await new Promise<any>((resolve) =>
      cOutsider.emit('voice:join', resolve)
    );
    expect(outsiderVoice.ok).toBe(true);

    // 1) c1 NON è ancora in vocale -> voice:signal deve essere rifiutato
    const beforeJoinSig = await new Promise<any>((resolve) =>
      c1.emit('voice:signal', { toSeatId: seat2, type: 'offer', data: { sdp: 'x' } }, resolve)
    );
    expect(beforeJoinSig.ok).toBe(false);

    // 2) c1 entra in vocale, ma c2 è nella stanza senza essere entrato in vocale -> rifiutato
    const v1 = await new Promise<any>((resolve) => c1.emit('voice:join', resolve));
    expect(v1.ok).toBe(true);

    const toNonVoicePeer = await new Promise<any>((resolve) =>
      c1.emit('voice:signal', { toSeatId: seat2, type: 'offer', data: { sdp: 'x' } }, resolve)
    );
    expect(toNonVoicePeer.ok).toBe(false);

    // 3) c1 prova a inviare voice:signal all'utente di un'altra stanza (anche se l'altro è in vocale nella Stanza B) -> rifiutato
    let outsiderReceived = false;
    cOutsider.on('voice:signal', () => {
      outsiderReceived = true;
    });
    const crossRoomSig = await new Promise<any>((resolve) =>
      c1.emit(
        'voice:signal',
        { toSeatId: outsiderSeat, type: 'offer', data: { sdp: 'cross' } },
        resolve
      )
    );
    expect(crossRoomSig.ok).toBe(false);
    expect(outsiderReceived).toBe(false);

    // 4) Sia c2 sia c3 entrano in vocale nella Stanza A: il segnale c1 -> c2 arriva SOLO a c2 con fromSeatId autoritativo
    await new Promise<any>((resolve) => c2.emit('voice:join', resolve));
    await new Promise<any>((resolve) => c3.emit('voice:join', resolve));

    let c3Intercepted = false;
    c3.on('voice:signal', () => {
      c3Intercepted = true;
    });

    const c2SignalPromise = new Promise<any>((resolve) => c2.once('voice:signal', resolve));
    const validSig = await new Promise<any>((resolve) =>
      c1.emit(
        'voice:signal',
        {
          toSeatId: seat2,
          fromSeatId: seat3, // tentativo di spoofing mittente
          type: 'offer',
          data: { sdp: 'valid-offer' },
        },
        resolve
      )
    );
    expect(validSig.ok).toBe(true);

    const forwarded = await c2SignalPromise;
    expect(forwarded).toEqual({
      fromSeatId: seat1,
      type: 'offer',
      data: { sdp: 'valid-offer' },
    });
    expect(c3Intercepted).toBe(false);

    // 5) Alla disconnessione di c2, il server lo rimuove automaticamente da voicePeers e notifica la stanza
    const peersAfterDisconnectPromise = new Promise<VoicePeerInfo[]>((resolve) => {
      const handler = (peers: VoicePeerInfo[]) => {
        if (!peers.some((p) => p.seatId === seat2)) {
          c1.off('voice:peers', handler);
          resolve(peers);
        }
      };
      c1.on('voice:peers', handler);
    });

    c2.disconnect();
    const remainingPeers = await peersAfterDisconnectPromise;
    expect(remainingPeers.map((p) => p.seatId).sort()).toEqual([seat1, seat3].sort());
  });
});
