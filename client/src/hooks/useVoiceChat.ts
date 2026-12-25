import { useCallback, useEffect, useRef, useState } from 'react';

export interface VoicePeerInfo {
  seatId: string;
  muted: boolean;
}

export type PeerConnectionStatus = 'connecting' | 'connected' | 'failed';

export interface RemoteAudioStreamEntry {
  seatId: string;
  stream: MediaStream;
}

export interface VoiceSocketLike {
  on: (event: string, listener: (...args: any[]) => void) => any;
  off: (event: string, listener: (...args: any[]) => void) => any;
  emit: (event: string, ...args: any[]) => any;
}

interface VoiceSignalIncoming {
  fromSeatId: string;
  type: 'offer' | 'answer' | 'ice';
  data: unknown;
}

interface PeerRecord {
  seatId: string;
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  offerStarted: boolean;
  analyser?: AnalyserNode;
  sourceNode?: MediaStreamAudioSourceNode;
}

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

const SPEAKING_RMS_THRESHOLD = 0.02;
const SPEAKING_HOLD_MS = 320;
const SPEAKING_POLL_MS = 120;

interface UseVoiceChatOptions {
  socket: VoiceSocketLike;
  roomCode: string | null;
  mySeatId: string | null;
}

function computeRms(analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buffer);
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    const norm = (buffer[i] - 128) / 128;
    sumSq += norm * norm;
  }
  return Math.sqrt(sumSq / buffer.length);
}

export function useVoiceChat({ socket, roomCode, mySeatId }: UseVoiceChatOptions) {
  const [inVoice, setInVoice] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isDeafened, setIsDeafened] = useState(false);
  const [voicePeers, setVoicePeers] = useState<VoicePeerInfo[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<RemoteAudioStreamEntry[]>([]);
  const [peerStatuses, setPeerStatuses] = useState<Record<string, PeerConnectionStatus>>({});
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});
  const [peerLocalMuted, setPeerLocalMuted] = useState<Record<string, boolean>>({});
  const [speakingSeatIds, setSpeakingSeatIds] = useState<ReadonlySet<string>>(() => new Set());
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const inVoiceRef = useRef(false);
  inVoiceRef.current = inVoice;
  const isMutedRef = useRef(false);
  isMutedRef.current = isMuted;
  const mySeatIdRef = useRef(mySeatId);
  mySeatIdRef.current = mySeatId;
  const voicePeersRef = useRef<VoicePeerInfo[]>([]);
  voicePeersRef.current = voicePeers;

  const iceServersRef = useRef<RTCIceServer[]>(FALLBACK_ICE_SERVERS);
  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const localAnalyserRef = useRef<AnalyserNode | null>(null);
  const localSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const peersMapRef = useRef<Map<string, PeerRecord>>(new Map());
  const lastSpokeAtRef = useRef<Map<string, number>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  // Pre-carica la configurazione ICE/TURN dal server così getUserMedia resta la prima chiamata nel gesto utente iOS
  useEffect(() => {
    let cancelled = false;
    fetch('/api/ice-servers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceServersRef.current = data.iceServers;
        }
      })
      .catch(() => {
        // usa fallback STUN
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const attachRemoteAnalyser = useCallback((record: PeerRecord) => {
    const ctx = audioCtxRef.current;
    if (!ctx || record.analyser || record.remoteStream.getAudioTracks().length === 0) return;
    try {
      const source = ctx.createMediaStreamSource(record.remoteStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      record.sourceNode = source;
      record.analyser = analyser;
    } catch {
      // ignore se lo stream non ha ancora tracce attive
    }
  }, []);

  const removePeerConnection = useCallback((seatId: string) => {
    const rec = peersMapRef.current.get(seatId);
    if (!rec) return;
    peersMapRef.current.delete(seatId);
    try {
      rec.sourceNode?.disconnect();
      rec.analyser?.disconnect();
    } catch {
      // ignore
    }
    try {
      rec.pc.onicecandidate = null;
      rec.pc.ontrack = null;
      rec.pc.onconnectionstatechange = null;
      rec.pc.oniceconnectionstatechange = null;
      rec.pc.close();
    } catch {
      // ignore
    }
    lastSpokeAtRef.current.delete(seatId);
    setRemoteStreams((prev) => prev.filter((item) => item.seatId !== seatId));
    setPeerStatuses((prev) => {
      if (!(seatId in prev)) return prev;
      const copy = { ...prev };
      delete copy[seatId];
      return copy;
    });
  }, []);

  /** Chiude tutte le RTCPeerConnection, ferma i track microfono (spegne spia arancione iOS) e chiude AudioContext */
  const cleanupLocalVoice = useCallback(
    (notifyServer: boolean) => {
      for (const peerId of [...peersMapRef.current.keys()]) {
        removePeerConnection(peerId);
      }
      peersMapRef.current.clear();

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          try {
            track.stop();
          } catch {
            // ignore
          }
        }
        localStreamRef.current = null;
      }

      try {
        localSourceRef.current?.disconnect();
        localAnalyserRef.current?.disconnect();
      } catch {
        // ignore
      }
      localSourceRef.current = null;
      localAnalyserRef.current = null;

      if (audioCtxRef.current) {
        try {
          void audioCtxRef.current.close();
        } catch {
          // ignore
        }
        audioCtxRef.current = null;
      }

      for (const el of audioElementsRef.current.values()) {
        try {
          el.srcObject = null;
        } catch {
          // ignore
        }
      }

      lastSpokeAtRef.current.clear();
      inVoiceRef.current = false;
      setInVoice(false);
      setIsJoining(false);
      setIsMuted(false);
      setRemoteStreams([]);
      setPeerStatuses({});
      setSpeakingSeatIds(new Set());
      setAutoplayBlocked(false);

      if (notifyServer) {
        socket.emit('voice:leave');
      }
    },
    [socket, removePeerConnection]
  );

  const flushPendingIce = useCallback(async (record: PeerRecord) => {
    while (record.pendingIce.length > 0) {
      const candidate = record.pendingIce.shift()!;
      try {
        await record.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignora candidate obsoleti
      }
    }
  }, []);

  const getOrCreatePeer = useCallback(
    (otherSeatId: string): PeerRecord | null => {
      const localStream = localStreamRef.current;
      if (!localStream || !inVoiceRef.current) return null;

      const existing = peersMapRef.current.get(otherSeatId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current,
      });

      const remoteStream = new MediaStream();
      const record: PeerRecord = {
        seatId: otherSeatId,
        pc,
        remoteStream,
        pendingIce: [],
        remoteDescSet: false,
        offerStarted: false,
      };
      peersMapRef.current.set(otherSeatId, record);

      setPeerStatuses((prev) => ({ ...prev, [otherSeatId]: 'connecting' }));

      for (const track of localStream.getAudioTracks()) {
        pc.addTrack(track, localStream);
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socket.emit('voice:signal', {
            toSeatId: otherSeatId,
            type: 'ice',
            data: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        const incomingTracks =
          event.streams && event.streams[0]
            ? event.streams[0].getAudioTracks()
            : [event.track];
        for (const t of incomingTracks) {
          if (!record.remoteStream.getTracks().some((existingTrack) => existingTrack.id === t.id)) {
            record.remoteStream.addTrack(t);
          }
        }
        attachRemoteAnalyser(record);
        setRemoteStreams((prev) => {
          const filtered = prev.filter((item) => item.seatId !== otherSeatId);
          return [...filtered, { seatId: otherSeatId, stream: record.remoteStream }];
        });
      };

      const syncConnectionStatus = () => {
        const cs = pc.connectionState;
        const ics = pc.iceConnectionState;
        let nextStatus: PeerConnectionStatus = 'connecting';
        if (cs === 'connected' || ics === 'connected' || ics === 'completed') {
          nextStatus = 'connected';
        } else if (cs === 'failed' || ics === 'failed') {
          nextStatus = 'failed';
        }
        setPeerStatuses((prev) =>
          prev[otherSeatId] === nextStatus ? prev : { ...prev, [otherSeatId]: nextStatus }
        );
      };

      pc.onconnectionstatechange = syncConnectionStatus;
      pc.oniceconnectionstatechange = syncConnectionStatus;

      return record;
    },
    [socket, attachRemoteAnalyser]
  );

  /** Sincronizza la mesh WebRTC con la lista di voicePeers della stanza (anti-glare: offre solo chi ha mySeatId < otherSeatId) */
  const syncMeshWithPeers = useCallback(
    async (peersList: VoicePeerInfo[]) => {
      const me = mySeatIdRef.current;
      if (!inVoiceRef.current || !localStreamRef.current || !me) return;

      const activeSet = new Set(peersList.map((p) => p.seatId));

      for (const existingPeerId of [...peersMapRef.current.keys()]) {
        if (!activeSet.has(existingPeerId)) {
          removePeerConnection(existingPeerId);
        }
      }

      for (const peer of peersList) {
        if (peer.seatId === me) continue;
        const record = getOrCreatePeer(peer.seatId);
        if (!record) continue;

        // Regola anti-glare deterministica: crea l'offer iniziale solo chi ha mySeatId < peer.seatId
        if (me < peer.seatId && !record.offerStarted) {
          record.offerStarted = true;
          try {
            const offer = await record.pc.createOffer();
            await record.pc.setLocalDescription(offer);
            socket.emit('voice:signal', {
              toSeatId: peer.seatId,
              type: 'offer',
              data: record.pc.localDescription,
            });
          } catch {
            record.offerStarted = false;
          }
        }
      }
    },
    [socket, getOrCreatePeer, removePeerConnection]
  );

  // Listener Socket.io per voice:peers, voice:signal e disconnect
  useEffect(() => {
    if (!roomCode) {
      setVoicePeers([]);
      cleanupLocalVoice(false);
      return;
    }

    const onVoicePeers = (peers: VoicePeerInfo[]) => {
      if (!Array.isArray(peers)) return;
      setVoicePeers(peers);
      if (inVoiceRef.current) {
        void syncMeshWithPeers(peers);
      }
    };

    const onVoiceSignal = async (payload: VoiceSignalIncoming) => {
      const me = mySeatIdRef.current;
      if (!payload || !inVoiceRef.current || !localStreamRef.current || !me) return;
      const { fromSeatId, type, data } = payload;
      if (!fromSeatId || fromSeatId === me) return;

      const record = getOrCreatePeer(fromSeatId);
      if (!record) return;

      try {
        if (type === 'offer') {
          await record.pc.setRemoteDescription(
            new RTCSessionDescription(data as RTCSessionDescriptionInit)
          );
          record.remoteDescSet = true;
          await flushPendingIce(record);

          const answer = await record.pc.createAnswer();
          await record.pc.setLocalDescription(answer);
          socket.emit('voice:signal', {
            toSeatId: fromSeatId,
            type: 'answer',
            data: record.pc.localDescription,
          });
        } else if (type === 'answer') {
          if (record.pc.signalingState === 'have-local-offer') {
            await record.pc.setRemoteDescription(
              new RTCSessionDescription(data as RTCSessionDescriptionInit)
            );
            record.remoteDescSet = true;
            await flushPendingIce(record);
          }
        } else if (type === 'ice' && data) {
          if (record.remoteDescSet && record.pc.remoteDescription) {
            await record.pc.addIceCandidate(new RTCIceCandidate(data as RTCIceCandidateInit));
          } else {
            record.pendingIce.push(data as RTCIceCandidateInit);
          }
        }
      } catch {
        // evita crash su segnali duplicati o riconnessioni rapide
      }
    };

    const onDisconnect = () => {
      // Su disconnessione il server rimuove automaticamente il seat da voicePeers; spegniamo il mic locale
      if (inVoiceRef.current) {
        cleanupLocalVoice(false);
      }
    };

    socket.on('voice:peers', onVoicePeers);
    socket.on('voice:signal', onVoiceSignal);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.off('voice:peers', onVoicePeers);
      socket.off('voice:signal', onVoiceSignal);
      socket.off('disconnect', onDisconnect);
    };
  }, [socket, roomCode, cleanupLocalVoice, syncMeshWithPeers, getOrCreatePeer, flushPendingIce]);

  // Pulizia garantita all'unmount del provider di stanza
  useEffect(() => {
    return () => {
      cleanupLocalVoice(true);
    };
  }, [cleanupLocalVoice]);

  // Polling ogni ~120 ms su AnalyserNode locale e remoti per l'indicatore "sta parlando" con hold di 320 ms
  useEffect(() => {
    if (!inVoice) return;
    const sampleBuf = new Uint8Array(new ArrayBuffer(256));

    const interval = setInterval(() => {
      const now = Date.now();
      const me = mySeatIdRef.current;

      if (me && localAnalyserRef.current && !isMutedRef.current) {
        const rms = computeRms(localAnalyserRef.current, sampleBuf);
        if (rms > SPEAKING_RMS_THRESHOLD) {
          lastSpokeAtRef.current.set(me, now);
        }
      }

      const mutedByPeer = new Map(voicePeersRef.current.map((p) => [p.seatId, p.muted]));
      for (const [peerId, rec] of peersMapRef.current.entries()) {
        if (!rec.analyser) {
          attachRemoteAnalyser(rec);
        }
        if (rec.analyser && !mutedByPeer.get(peerId)) {
          const rms = computeRms(rec.analyser, sampleBuf);
          if (rms > SPEAKING_RMS_THRESHOLD) {
            lastSpokeAtRef.current.set(peerId, now);
          }
        }
      }

      const activeSpeakers = new Set<string>();
      for (const [seatId, ts] of lastSpokeAtRef.current.entries()) {
        if (now - ts <= SPEAKING_HOLD_MS) {
          activeSpeakers.add(seatId);
        }
      }

      setSpeakingSeatIds((prev) => {
        if (prev.size === activeSpeakers.size && [...prev].every((id) => activeSpeakers.has(id))) {
          return prev;
        }
        return activeSpeakers;
      });
    }, SPEAKING_POLL_MS);

    return () => clearInterval(interval);
  }, [inVoice, attachRemoteAnalyser]);

  /** Opt-in vocale: chiamato direttamente dentro il click handler dell'utente */
  const joinVoice = useCallback(async () => {
    if (inVoiceRef.current || isJoining || !roomCode || !mySeatId) return;
    setVoiceError(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setVoiceError(
        'La chat vocale richiede HTTPS (oppure localhost). Su IP locale HTTP il browser blocca il microfono.'
      );
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setVoiceError('Il tuo browser non supporta l’accesso al microfono (WebRTC non disponibile).');
      return;
    }

    setIsJoining(true);

    try {
      // 1. Richiedi subito il microfono nel contesto diretto del gesto utente (critico su iOS Safari/PWA)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      // 2. Crea e avvia AudioContext nello stesso gesto utente per l'indicatore "sta parlando"
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        audioCtxRef.current = ctx;
        localSourceRef.current = source;
        localAnalyserRef.current = analyser;
      }

      localStreamRef.current = stream;
      inVoiceRef.current = true;
      setInVoice(true);
      setIsMuted(false);
      setIsJoining(false);

      socket.emit(
        'voice:join',
        (res?: { ok: boolean; error?: string; peers?: VoicePeerInfo[] }) => {
          if (res && !res.ok) {
            setVoiceError(res.error ?? 'Impossibile entrare nel canale vocale.');
            cleanupLocalVoice(false);
            return;
          }
          if (res?.peers) {
            setVoicePeers(res.peers);
            void syncMeshWithPeers(res.peers);
          }
        }
      );
    } catch (err: unknown) {
      setIsJoining(false);
      const errName = err instanceof DOMException ? err.name : (err as { name?: string })?.name;
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setVoiceError(
          'Permesso microfono negato. Consenti l’accesso al microfono nelle impostazioni del browser o di iOS.'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setVoiceError('Nessun microfono rilevato su questo dispositivo.');
      } else if (errName === 'NotReadableError') {
        setVoiceError('Il microfono è già in uso da un’altra applicazione.');
      } else {
        setVoiceError('Impossibile attivare il microfono su questo dispositivo.');
      }
    }
  }, [isJoining, roomCode, mySeatId, socket, cleanupLocalVoice, syncMeshWithPeers]);

  const leaveVoice = useCallback(() => {
    cleanupLocalVoice(true);
  }, [cleanupLocalVoice]);

  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;
    const nextMuted = !isMutedRef.current;
    for (const track of localStreamRef.current.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    socket.emit('voice:mute', { muted: nextMuted });
  }, [socket]);

  const toggleDeafen = useCallback(() => {
    setIsDeafened((prev) => !prev);
  }, []);

  const setPeerVolume = useCallback((seatId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    setPeerVolumes((prev) => ({ ...prev, [seatId]: clamped }));
  }, []);

  const togglePeerLocalMute = useCallback((seatId: string) => {
    setPeerLocalMuted((prev) => ({ ...prev, [seatId]: !prev[seatId] }));
  }, []);

  /** Registra e sincronizza l'elemento <audio autoPlay playsInline /> nel DOM React */
  const bindRemoteAudioElement = useCallback(
    (seatId: string, el: HTMLAudioElement | null, stream: MediaStream) => {
      if (!el) {
        audioElementsRef.current.delete(seatId);
        return;
      }
      audioElementsRef.current.set(seatId, el);
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.volume = peerVolumes[seatId] ?? 1;
      el.muted = isDeafened || Boolean(peerLocalMuted[seatId]);

      const playPromise = el.play();
      if (playPromise !== undefined) {
        playPromise
          .then(() => {
            setAutoplayBlocked(false);
          })
          .catch(() => {
            setAutoplayBlocked(true);
          });
      }
    },
    [peerVolumes, peerLocalMuted, isDeafened]
  );

  // Aggiorna volume e mute su tutti gli <audio> montati quando cambiano slider o deafen
  useEffect(() => {
    for (const [seatId, el] of audioElementsRef.current.entries()) {
      el.volume = peerVolumes[seatId] ?? 1;
      el.muted = isDeafened || Boolean(peerLocalMuted[seatId]);
    }
  }, [peerVolumes, peerLocalMuted, isDeafened]);

  /** Pulsante di sblocco esplicito per iOS Safari / PWA se autoplay audio viene rifiutato */
  const unlockAudio = useCallback(async () => {
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    let blocked = false;
    for (const el of audioElementsRef.current.values()) {
      try {
        await el.play();
      } catch {
        blocked = true;
      }
    }
    setAutoplayBlocked(blocked);
  }, []);

  const clearVoiceError = useCallback(() => {
    setVoiceError(null);
  }, []);

  return {
    inVoice,
    isJoining,
    isMuted,
    isDeafened,
    voicePeers,
    remoteStreams,
    peerStatuses,
    peerVolumes,
    peerLocalMuted,
    speakingSeatIds,
    autoplayBlocked,
    voiceError,
    joinVoice,
    leaveVoice,
    toggleMute,
    toggleDeafen,
    setPeerVolume,
    togglePeerLocalMute,
    bindRemoteAudioElement,
    unlockAudio,
    clearVoiceError,
  };
}
