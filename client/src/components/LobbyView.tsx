import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  Globe,
  ImagePlus,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Swords,
  Trash2,
  Users,
  WifiOff,
  Wrench,
} from 'lucide-react';
import {
  DEFAULT_GAME_SETTINGS,
  OFFICIAL_RISIKO_RULES_PATCH,
  PLAYER_COLORS,
  PLAYER_COLOR_META,
  PRESET_SKIN_IDS,
  PRESET_SKIN_LABELS,
  isOfficialRisikoPreset,
  type BotDifficulty,
  type BotSpeed,
  type GameMode,
  type GameSettings,
  type InitialPlacementMode,
  type PlayerColor,
  type PlayerSkin,
  type PresetSkinId,
  type PublicRoomSummary,
  type RoomPublicState,
} from '@risiko/shared';
import { useComms } from '../context/CommsContext';
import { compressSkinImageFile } from '../lib/skinCompression';
import { socket } from '../lib/socket';
import { ChatToggleButton } from './ChatPanel';
import { SkinPlanispherePreview } from './SkinPatterns';
import { VoiceControls } from './VoiceControls';

interface LobbyViewProps {
  connected: boolean;
  room: RoomPublicState | null;
  roomSkins: Record<string, PlayerSkin>;
  mySeatId: string | null;
  initialJoinCode: string;
  savedName: string;
  errorMsg: string | null;
  nameError: string | null;
  onClearNameError: () => void;
  onCreateRoom: (name: string) => void;
  onJoinRoom: (roomCode: string, name: string) => void;
  onLeaveRoom: () => void;
  onSetColor: (color: PlayerColor) => void;
  onSetSkin: (skin: PlayerSkin, targetSeatId?: string) => void;
  onSetAutoMaxDefense: (autoMax: boolean) => void;
  onAddBot: () => void;
  onSetBotDifficulty: (seatId: string, difficulty: BotDifficulty) => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onSetPublic: (isPublic: boolean) => void;
  onRemoveSeat: (seatId: string) => void;
  onToggleMinThree: (val: boolean) => void;
  onSetInitialPlacementMode: (mode: InitialPlacementMode) => void;
  onStartGame: () => void;
  onOpenStandaloneDebug: () => void;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  connected,
  room,
  roomSkins,
  mySeatId,
  initialJoinCode,
  savedName,
  errorMsg,
  nameError,
  onClearNameError,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSetColor,
  onSetSkin,
  onSetAutoMaxDefense,
  onAddBot,
  onSetBotDifficulty,
  onUpdateSettings,
  onSetPublic,
  onRemoveSeat,
  onToggleMinThree,
  onSetInitialPlacementMode,
  onStartGame,
  onOpenStandaloneDebug,
}) => {
  const [name, setName] = useState(savedName || '');
  const [joinCode, setJoinCode] = useState(initialJoinCode || '');
  const [nameHint, setNameHint] = useState<string | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [refreshingRooms, setRefreshingRooms] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [skinUploadInfo, setSkinUploadInfo] = useState<string | null>(null);
  const [skinUploadError, setSkinUploadError] = useState<string | null>(null);
  const [isCompressingSkin, setIsCompressingSkin] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const { voice } = useComms();
  const voicePeerBySeat = new Map(voice.voicePeers.map((vp) => [vp.seatId, vp]));

  const fetchPublicRoomsRest = useCallback(async () => {
    setRefreshingRooms(true);
    try {
      const res = await fetch('/api/rooms');
      if (res.ok) {
        const data = (await res.json()) as { rooms?: PublicRoomSummary[] };
        if (Array.isArray(data.rooms)) {
          setPublicRooms(data.rooms);
        }
      }
    } catch {
      // Ignora errori di rete transitori: lo stream Socket.io aggiornerà appena online
    } finally {
      setRefreshingRooms(false);
    }
  }, []);

  useEffect(() => {
    if (room) return;

    let receivedFromSocket = false;
    let cancelled = false;

    const onRoomsList = (list: PublicRoomSummary[]) => {
      receivedFromSocket = true;
      setPublicRooms(Array.isArray(list) ? list : []);
    };
    const onSocketConnect = () => {
      socket.emit('rooms:subscribe');
    };

    socket.on('rooms:list', onRoomsList);
    socket.on('connect', onSocketConnect);
    if (socket.connected) {
      socket.emit('rooms:subscribe');
    }

    // Fallback REST iniziale se la lista socket non è ancora arrivata
    void (async () => {
      try {
        const res = await fetch('/api/rooms');
        if (!res.ok || cancelled || receivedFromSocket) return;
        const data = (await res.json()) as { rooms?: PublicRoomSummary[] };
        if (!cancelled && !receivedFromSocket && Array.isArray(data.rooms)) {
          setPublicRooms(data.rooms);
        }
      } catch {
        // silenzioso
      }
    })();

    return () => {
      cancelled = true;
      socket.off('rooms:list', onRoomsList);
      socket.off('connect', onSocketConnect);
      if (socket.connected) {
        socket.emit('rooms:unsubscribe');
      }
    };
  }, [room]);

  const handleManualRefreshRooms = () => {
    if (socket.connected) {
      socket.emit('rooms:subscribe');
    }
    void fetchPublicRoomsRest();
  };

  const handleQuickJoinRoom = (item: PublicRoomSummary) => {
    if (!item.joinable || !connected) return;
    setJoinCode(item.code);
    const trimmed = name.trim();
    if (!trimmed) {
      setNameHint('Inserisci il tuo nome per entrare');
      nameInputRef.current?.focus();
      return;
    }
    setNameHint(null);
    onJoinRoom(item.code, trimmed);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSkinUploadError(null);
    setIsCompressingSkin(true);
    try {
      const res = await compressSkinImageFile(file);
      const kb = Math.max(1, Math.round(res.byteSize / 1024));
      const fmt = res.mime === 'image/webp' ? 'WebP' : 'JPEG';
      setSkinUploadInfo(`${fmt} · ${res.width}×${res.height}px · ${kb} KB`);
      onSetSkin({ kind: 'custom', imageDataUrl: res.dataUrl });
    } catch (err: unknown) {
      setSkinUploadError(
        err instanceof Error ? err.message : 'Errore durante la compressione della foto.'
      );
    } finally {
      setIsCompressingSkin(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!room) return;
    const url = `${window.location.origin}/?room=${encodeURIComponent(room.roomCode)}`;
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2200);
  };

  if (!room) {
    return (
      <div className="lobby-outer w-full h-full bg-gradient-to-br from-[#132a31] via-[#1c3d46] to-[#0f172a] flex items-center justify-center p-4 overflow-hidden">
        <div
          className="lobby-card lobby-home-card w-full max-w-4xl max-h-full overflow-y-auto thin-scroll bg-slate-900/90 border border-slate-700/80 rounded-3xl shadow-2xl p-5 sm:p-6 backdrop-blur"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div className="lobby-home-title text-center mb-5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-xs font-semibold mb-1.5">
              <Sparkles className="w-3.5 h-3.5" /> Regole Classiche Italiane
            </div>
            <h1 className="font-display text-3xl sm:text-4xl tracking-wide text-white">
              RisiKo! <span className="text-amber-400">Terre Contese</span>
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              42 territori · Mazzo Atlante · Obiettivi Segreti · 3–6 giocatori
            </p>
          </div>

          {errorMsg && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">
              {errorMsg}
            </div>
          )}

          <div className="lobby-home-grid grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
            {/* Colonna sinistra: Nome, Crea Stanza, Entra con codice */}
            <div className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                  Il tuo nome da Generale
                </label>
                <input
                  ref={nameInputRef}
                  type="text"
                  maxLength={20}
                  value={name}
                  aria-invalid={Boolean(nameError)}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameError) onClearNameError();
                    if (nameHint) setNameHint(null);
                  }}
                  placeholder="Es. Gioele"
                  className={`w-full bg-slate-950 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none transition border ${
                    nameError
                      ? 'border-rose-500 ring-2 ring-rose-500/40 focus:border-rose-400'
                      : nameHint
                        ? 'border-amber-400 ring-2 ring-amber-400/30 focus:border-amber-300'
                        : 'border-slate-700 focus:border-amber-400'
                  }`}
                />
                {nameError ? (
                  <p
                    role="alert"
                    className="mt-1.5 text-xs font-semibold text-rose-400"
                  >
                    {nameError}
                  </p>
                ) : nameHint ? (
                  <p className="mt-1.5 text-xs font-semibold text-amber-300">
                    {nameHint}
                  </p>
                ) : null}
              </div>

              <button
                type="button"
                disabled={!connected}
                onClick={() => onCreateRoom(name || 'Generale')}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/20 transition"
              >
                Crea Nuova Stanza
              </button>

              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-slate-800" />
                <span className="mx-3 text-[11px] uppercase tracking-wider text-slate-500">
                  oppure entra con invito
                </span>
                <div className="flex-grow border-t border-slate-800" />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (joinCode.trim()) {
                    setNameHint(null);
                    onJoinRoom(joinCode.trim(), name || 'Generale');
                  }
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="RISK-42KP"
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                />
                <button
                  type="submit"
                  disabled={!connected || !joinCode.trim()}
                  className="px-4 sm:px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm shrink-0 transition"
                >
                  Entra
                </button>
              </form>
            </div>

            {/* Colonna destra: Stanze attive in tempo reale */}
            <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <Globe className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 truncate">
                    Stanze attive
                  </h2>
                  <span className="px-1.5 py-0.5 rounded-full bg-slate-800 text-[10px] font-bold text-slate-300">
                    {publicRooms.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleManualRefreshRooms}
                  title="Aggiorna elenco stanze"
                  aria-label="Aggiorna elenco stanze"
                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-300 hover:text-white transition"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${refreshingRooms ? 'animate-spin' : ''}`}
                  />
                </button>
              </div>

              <div
                className="lobby-home-rooms-list max-h-56 md:max-h-64 overflow-y-auto thin-scroll space-y-2 pr-0.5"
                style={{ WebkitOverflowScrolling: 'touch' }}
              >
                {publicRooms.length === 0 ? (
                  <div className="py-6 px-3 text-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
                    Nessuna stanza pubblica attiva al momento.
                  </div>
                ) : (
                  publicRooms.map((item) => {
                    const isFull = item.status === 'lobby' && !item.joinable;
                    const statusLabel = item.joinable
                      ? 'In attesa'
                      : isFull
                        ? 'Piena'
                        : 'In corso';
                    const statusBadgeCls = item.joinable
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : isFull
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700';

                    return (
                      <div
                        key={item.code}
                        className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-2.5 transition"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${statusBadgeCls}`}
                            >
                              {statusLabel}
                            </span>
                            <span className="font-mono text-xs font-bold text-white tracking-wide whitespace-nowrap">
                              {item.code}
                            </span>
                            {item.gameMode === 'duel' && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-purple-500/20 text-purple-300 border border-purple-400/40 whitespace-nowrap">
                                1v1
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                item.isOfficialPreset
                                  ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                                  : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                              }`}
                            >
                              {item.isOfficialPreset ? 'Ufficiale' : 'Custom'}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-400">
                            <span className="truncate max-w-[140px]">
                              Host: <span className="text-slate-200 font-medium">{item.hostName}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 whitespace-nowrap">
                              <Users className="w-3 h-3 text-slate-400" />
                              <span className="text-slate-200 font-semibold">
                                {item.playerCount}/{item.maxPlayers}
                              </span>
                              {item.botCount > 0 && (
                                <span className="text-[10px] text-sky-300">
                                  (+{item.botCount} bot)
                                </span>
                              )}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!item.joinable || !connected}
                          onClick={() => handleQuickJoinRoom(item)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 transition ${
                            item.joinable && connected
                              ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-sm'
                              : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          Entra
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="mt-5 pt-3.5 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  connected ? 'bg-emerald-400' : 'bg-rose-400 animate-pulse'
                }`}
              />
              {connected ? 'Server online' : 'Connessione al server...'}
            </span>
            <button
              type="button"
              onClick={onOpenStandaloneDebug}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-300 transition"
            >
              <Wrench className="w-3.5 h-3.5" /> Debug Mappa
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isHost = room.hostSeatId === mySeatId;
  const mySeat = room.seats.find((s) => s.seatId === mySeatId);
  const gameMode: GameMode = room.settings.gameMode === 'duel' ? 'duel' : 'classic';
  const isDuel = gameMode === 'duel';
  const maxPlayers = isDuel ? 2 : 6;
  const canStart =
    isHost &&
    (isDuel ? room.seats.length === 2 : room.seats.length >= 3 && room.seats.length <= 6);
  const isOfficialPreset = isOfficialRisikoPreset(room.settings);

  const BOT_DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
    easy: 'Facile',
    medium: 'Medio',
    hard: 'Difficile',
    expert: 'Estremo',
  };

  const BOT_SPEED_OPTIONS: Array<{ value: BotSpeed; label: string }> = [
    { value: 'normal', label: 'Normale' },
    { value: 'fast', label: 'Veloce' },
    { value: 'instant', label: 'Istantanea' },
  ];

  return (
    <div className="lobby-outer w-full h-full bg-gradient-to-br from-[#132a31] via-[#1c3d46] to-[#0f172a] flex items-center justify-center p-3 sm:p-5 overflow-hidden">
      <div className="lobby-card w-full max-w-2xl max-h-full flex flex-col bg-slate-900/92 border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden backdrop-blur">
        {/* Header stanza */}
        <div className="lobby-header px-5 py-4 bg-slate-950/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Stanza Multiplayer
            </div>
            <div className="flex items-center gap-2.5 mt-0.5">
              <span className="whitespace-nowrap font-mono text-2xl font-extrabold text-amber-400 tracking-wider">
                {room.roomCode}
              </span>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 transition"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" /> Link copiato!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-amber-400" /> Copia link invito
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <VoiceControls variant="lobby" />
            <ChatToggleButton variant="lobby" />
            <button
              type="button"
              onClick={onLeaveRoom}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold transition"
            >
              <LogOut className="w-3.5 h-3.5" /> Esci
            </button>
          </div>
        </div>

        {/* Corpo scrollabile interno */}
        <div
          className="lobby-scroll flex-1 min-h-0 overflow-y-auto thin-scroll p-5 space-y-5"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">
              {errorMsg}
            </div>
          )}

          {/* Scelta Colore Armata */}
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Scegli il colore delle tue armate
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {PLAYER_COLORS.map((col) => {
                const meta = PLAYER_COLOR_META[col];
                const holder = room.seats.find((s) => s.color === col);
                const isMine = holder?.seatId === mySeatId;
                const takenByOtherHuman = Boolean(holder && !isMine && !holder.isBot);

                return (
                  <button
                    key={col}
                    type="button"
                    disabled={takenByOtherHuman}
                    onClick={() => onSetColor(col)}
                    className={`px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                      isMine
                        ? 'border-white ring-2 ring-amber-400 bg-slate-800 text-white'
                        : takenByOtherHuman
                          ? 'border-slate-800 bg-slate-950/50 opacity-40 cursor-not-allowed text-slate-400'
                          : 'border-slate-700 bg-slate-800/60 hover:bg-slate-800 text-slate-200'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-white/40 shrink-0"
                      style={{ backgroundColor: meta.hex }}
                    />
                    <span>{meta.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Skin Territori "Gratta e Vinci" (Preset SVG + Upload Foto compressa <= 250 KB) */}
          {(() => {
            const mySkin: PlayerSkin =
              (mySeatId ? roomSkins[mySeatId] : undefined) ?? { kind: 'classic' };
            const myColor: PlayerColor = mySeat?.color ?? 'red';

            const PRESET_SWATCHES: Record<PresetSkinId, string> = {
              camo_forest: 'linear-gradient(135deg, #1e3822 0%, #4f773b 55%, #5e4b35 100%)',
              camo_desert: 'linear-gradient(135deg, #c4a476 0%, #ebd7b7 50%, #6e5032 100%)',
              carbon: 'linear-gradient(135deg, #12151c 0%, #394256 50%, #101319 100%)',
              obsidian_magma: 'linear-gradient(135deg, #141019 0%, #f97316 55%, #fde047 100%)',
              nebula: 'linear-gradient(135deg, #09061a 0%, #db2777 50%, #06b6d4 100%)',
            };

            return (
              <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-amber-400" /> Skin Territori ("Gratta e
                      Vinci")
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Ogni territorio conquistato rivela la sua fetta esatta della texture o della
                      tua foto sul planisfero.
                    </p>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => void handlePhotoUpload(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isCompressingSkin}
                    onClick={() => fileInputRef.current?.click()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-extrabold transition ${
                      mySkin.kind === 'custom'
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200 ring-1 ring-amber-400/50'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                    }`}
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      {isCompressingSkin
                        ? 'Compressione…'
                        : mySkin.kind === 'custom'
                          ? 'Cambia Foto'
                          : 'Carica Foto'}
                    </span>
                  </button>
                </div>

                {/* Griglia rapida Classico + 5 Preset SVG */}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSkinUploadError(null);
                      setSkinUploadInfo(null);
                      onSetSkin({ kind: 'classic' });
                    }}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                      mySkin.kind === 'classic'
                        ? 'border-white ring-2 ring-amber-400 bg-slate-800 text-white'
                        : 'border-slate-700 bg-slate-900/70 hover:bg-slate-800 text-slate-300'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full border border-white/40 shrink-0"
                      style={{ backgroundColor: PLAYER_COLOR_META[myColor].hex }}
                    />
                    <span>Classico</span>
                  </button>

                  {PRESET_SKIN_IDS.map((pid) => {
                    const active = mySkin.kind === 'preset' && mySkin.presetId === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => {
                          setSkinUploadError(null);
                          setSkinUploadInfo(null);
                          onSetSkin({ kind: 'preset', presetId: pid });
                        }}
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                          active
                            ? 'border-white ring-2 ring-amber-400 bg-slate-800 text-white'
                            : 'border-slate-700 bg-slate-900/70 hover:bg-slate-800 text-slate-300'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-md border border-white/40 shrink-0"
                          style={{ background: PRESET_SWATCHES[pid] }}
                        />
                        <span>{PRESET_SKIN_LABELS[pid]}</span>
                      </button>
                    );
                  })}
                </div>

                {skinUploadError && (
                  <div className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200">
                    {skinUploadError}
                  </div>
                )}

                {/* Anteprima ritagliata sul planisfero quando è attiva una skin o una foto */}
                {mySkin.kind !== 'classic' && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>
                        Anteprima planisfero:{' '}
                        <b className="text-amber-300">
                          {mySkin.kind === 'preset'
                            ? PRESET_SKIN_LABELS[mySkin.presetId]
                            : 'Foto personalizzata'}
                        </b>
                      </span>
                      {mySkin.kind === 'custom' && skinUploadInfo && (
                        <span className="font-mono text-[10px] text-emerald-300">
                          ✓ {skinUploadInfo}
                        </span>
                      )}
                    </div>
                    <SkinPlanispherePreview skin={mySkin} color={myColor} />
                  </div>
                )}
              </div>
            );
          })()}

          {/* Selettore Modalità Partita: Classica (3-6) vs 1 vs 1 (Conquista del Mondo) */}
          <div
            className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
              isDuel
                ? 'bg-purple-500/10 border-purple-400/50'
                : 'bg-slate-950/60 border-slate-800'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Swords
                  className={`w-4 h-4 shrink-0 ${isDuel ? 'text-purple-300' : 'text-amber-400'}`}
                />
                <span className="text-xs font-bold text-white">Modalità</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                    isDuel
                      ? 'bg-purple-500/25 text-purple-200 border-purple-400/50'
                      : 'bg-slate-800 text-slate-300 border-slate-700'
                  }`}
                >
                  {isDuel ? '1 vs 1 — Conquista del Mondo' : 'Classica (3–6)'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {isDuel
                  ? '2 giocatori · 21 territori e 40 armate iniziali a testa · Vince chi conquista tutti i 42 territori.'
                  : 'Da 3 a 6 giocatori con Obiettivi Segreti italiani (35–20 armate iniziali a testa).'}
              </p>
            </div>

            {isHost ? (
              <div className="flex rounded-xl bg-slate-900 p-1 border border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ gameMode: 'classic' })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    !isDuel
                      ? 'bg-amber-500 text-slate-950 shadow'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Classica (3–6)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ gameMode: 'duel' })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    isDuel
                      ? 'bg-purple-500 text-white shadow'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  1 vs 1 (Mondo)
                </button>
              </div>
            ) : (
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 border ${
                  isDuel
                    ? 'bg-purple-500/20 border-purple-400/40 text-purple-200'
                    : 'bg-slate-800 border-slate-700 text-slate-200'
                }`}
              >
                {isDuel ? '1 vs 1 (Mondo)' : 'Classica (3–6)'}
              </span>
            )}
          </div>

          {/* Lista Giocatori */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />{' '}
                {isDuel
                  ? `GIOCATORI (${room.seats.length}/2 — 1 vs 1)`
                  : `Giocatori (${room.seats.length}/6 — minimo 3)`}
              </span>
              {isHost && (
                <button
                  type="button"
                  disabled={room.seats.length >= maxPlayers}
                  onClick={onAddBot}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 disabled:cursor-not-allowed border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition"
                >
                  <Plus className="w-3.5 h-3.5" /> Aggiungi Bot IA
                </button>
              )}
            </div>

            <div className="space-y-2">
              {room.seats.map((seat) => {
                const meta = PLAYER_COLOR_META[seat.color];
                const isMe = seat.seatId === mySeatId;
                const isSpeaking = !seat.isBot && voice.speakingSeatIds.has(seat.seatId);
                const voicePeer = !seat.isBot ? voicePeerBySeat.get(seat.seatId) : undefined;
                return (
                  <div
                    key={seat.seatId}
                    className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between transition ${
                      isSpeaking
                        ? 'bg-slate-800/95 border-emerald-400/80 shadow-[0_0_12px_rgba(52,211,153,0.2)]'
                        : isMe
                          ? 'bg-slate-800/90 border-amber-400/50'
                          : 'bg-slate-950/60 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-4 h-4 rounded-full border-2 border-white/60 shadow transition ${
                          isSpeaking
                            ? 'ring-2 ring-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.95)] scale-110'
                            : ''
                        }`}
                        style={{ backgroundColor: meta.hex }}
                      />
                      <div>
                        <div className="text-sm font-bold text-white flex items-center gap-1.5">
                          <span>{seat.name}</span>
                          {isMe && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                              TU
                            </span>
                          )}
                          {seat.isHost && (
                            <Crown className="w-3.5 h-3.5 text-amber-400" aria-label="Host" />
                          )}
                          {seat.isBot && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                              <Bot className="w-3 h-3" /> IA
                            </span>
                          )}
                          {voicePeer && (
                            <span
                              title={
                                voicePeer.muted
                                  ? 'In vocale (microfono mutato)'
                                  : 'In vocale (microfono attivo)'
                              }
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] ${
                                voicePeer.muted
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : isSpeaking
                                    ? 'bg-emerald-500/25 text-emerald-300'
                                    : 'bg-slate-800 text-emerald-400'
                              }`}
                            >
                              {voicePeer.muted ? (
                                <MicOff className="w-3 h-3" />
                              ) : (
                                <Mic className="w-3 h-3" />
                              )}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Armata {meta.name}
                          {seat.skinSummary && seat.skinSummary !== 'classic' && (
                            <>
                              {' · '}
                              <span className="text-amber-300 font-semibold">
                                Skin:{' '}
                                {seat.skinSummary === 'custom'
                                  ? 'Foto'
                                  : PRESET_SKIN_LABELS[seat.skinSummary]}
                              </span>
                            </>
                          )}
                          {!seat.isBot && (
                            <>
                              {' · '}
                              {seat.autoMaxDefense ? 'Difesa Max Auto' : 'Difesa Manuale (15s)'}
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {seat.isBot && (
                        <div className="flex flex-wrap items-center rounded-lg bg-slate-900 border border-slate-700 p-0.5 gap-0.5">
                          {(['easy', 'medium', 'hard', 'expert'] as const).map((diff) => {
                            const activeDiff = (seat.botDifficulty ?? 'medium') === diff;
                            return (
                              <button
                                key={diff}
                                type="button"
                                disabled={!isHost}
                                onClick={() => onSetBotDifficulty(seat.seatId, diff)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold transition ${
                                  activeDiff
                                    ? diff === 'expert'
                                      ? 'bg-gradient-to-r from-purple-600 to-amber-500 text-white shadow-sm ring-1 ring-amber-300/60'
                                      : diff === 'hard'
                                        ? 'bg-rose-500 text-white'
                                        : diff === 'easy'
                                          ? 'bg-emerald-400 text-slate-950'
                                          : 'bg-sky-400 text-slate-950'
                                    : diff === 'expert'
                                      ? 'text-amber-300/80 hover:text-amber-200'
                                      : 'text-slate-400 hover:text-slate-200'
                                } ${!isHost ? 'opacity-65 cursor-not-allowed' : ''}`}
                              >
                                {diff === 'expert' && <Crown className="w-3 h-3 shrink-0" />}
                                <span>{BOT_DIFFICULTY_LABELS[diff]}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {!seat.connected && !seat.isBot && (
                        <span className="inline-flex items-center gap-1 text-xs text-rose-400">
                          <WifiOff className="w-3.5 h-3.5" /> Offline
                        </span>
                      )}
                      {isHost && seat.seatId !== mySeatId && (
                        <button
                          type="button"
                          onClick={() => onRemoveSeat(seat.seatId)}
                          title="Rimuovi dalla stanza"
                          className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Barra Preset Rapido: RisiKo! Ufficiale vs Personalizzata */}
          <div
            className={`p-3.5 rounded-2xl border flex flex-wrap items-center justify-between gap-3 transition ${
              isOfficialPreset
                ? 'bg-amber-500/10 border-amber-400/60'
                : 'bg-slate-950/60 border-slate-800'
            }`}
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white">Regolamento Partita</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                    isOfficialPreset
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                  }`}
                >
                  {isOfficialPreset ? 'RisiKo! Ufficiale' : 'Personalizzata'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {isOfficialPreset
                  ? 'Attivo: rinforzi già dal 1° giro, scarto carte disattivato, rinforzi floor(n/3) senza minimo 3.'
                  : 'Impostazioni personalizzate attive. Puoi attivare con un tocco il preset RisiKo! Ufficiale.'}
              </p>
            </div>

            <button
              type="button"
              disabled={!isHost}
              onClick={() =>
                onUpdateSettings(
                  isOfficialPreset
                    ? {
                        skipFirstTurnReinforce: DEFAULT_GAME_SETTINGS.skipFirstTurnReinforce,
                        allowDiscardCards: DEFAULT_GAME_SETTINGS.allowDiscardCards,
                        minThreeReinforcement: DEFAULT_GAME_SETTINGS.minThreeReinforcement,
                      }
                    : OFFICIAL_RISIKO_RULES_PATCH
                )
              }
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold shrink-0 transition ${
                isOfficialPreset
                  ? 'bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200'
                  : 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/20'
              } ${!isHost ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
              {isOfficialPreset
                ? 'Torna a Personalizzata'
                : 'Preimpostazione RisiKo! Ufficiale'}
            </button>
          </div>

          {/* Opzioni di Gioco e Preferenza Difesa Personale */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Visibilità Stanza (Pubblica vs Privata) */}
            <div className="sm:col-span-2 p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  {room.isPublic ? (
                    <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  <span>
                    {room.isPublic ? 'Stanza pubblica' : 'Privata (solo con codice)'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {room.isPublic
                    ? 'Visibile nella sezione "Stanze attive" in Home: chiunque può entrare con un clic.'
                    : 'Nascosta dalla Home: accessibile solo inserendo il codice stanza o tramite link d’invito.'}
                </p>
              </div>
              {isHost ? (
                <button
                  type="button"
                  onClick={() => onSetPublic(!room.isPublic)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 border transition ${
                    room.isPublic
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30'
                      : 'bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30'
                  }`}
                >
                  {room.isPublic ? (
                    <>
                      <Globe className="w-3.5 h-3.5" /> Pubblica
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" /> Privata
                    </>
                  )}
                </button>
              ) : (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 border ${
                    room.isPublic
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {room.isPublic ? (
                    <>
                      <Globe className="w-3.5 h-3.5" /> Pubblica
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" /> Privata
                    </>
                  )}
                </span>
              )}
            </div>

            {/* Primo turno senza rinforzi */}
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col justify-between gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-white">1° Giro senza Rinforzi</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {room.settings.skipFirstTurnReinforce
                      ? 'Attivo: nel 1° giro completo tutti saltano il rinforzo e attaccano subito.'
                      : 'Disattivo: tutti ricevono normalmente i rinforzi già dal 1° turno.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() =>
                    onUpdateSettings({
                      skipFirstTurnReinforce: !room.settings.skipFirstTurnReinforce,
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 transition ${
                    room.settings.skipFirstTurnReinforce
                      ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800 border border-slate-700 text-slate-200'
                  } ${!isHost ? 'opacity-60 cursor-not-allowed' : 'hover:brightness-110'}`}
                >
                  {room.settings.skipFirstTurnReinforce ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            {/* Scarto carte armata */}
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col justify-between gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-white">Scarto Carte Armata</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {room.settings.allowDiscardCards
                      ? 'Consentito: puoi scartare carte dalla mano durante la tua fase Rinforzo.'
                      : 'Bloccato (Ufficiale): le carte si rimuovono solo giocando un Tris.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() =>
                    onUpdateSettings({
                      allowDiscardCards: !room.settings.allowDiscardCards,
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 transition ${
                    room.settings.allowDiscardCards
                      ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800 border border-slate-700 text-slate-200'
                  } ${!isHost ? 'opacity-60 cursor-not-allowed' : 'hover:brightness-110'}`}
                >
                  {room.settings.allowDiscardCards ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            {/* Impostazione personale dadi difesa */}
            {mySeat && (
              <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col justify-between gap-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-sky-400" /> Dadi Difesa (Personale)
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {mySeat.autoMaxDefense
                        ? 'Attivo: tiri subito il massimo dei dadi consentito (fino a 3) senza popup.'
                        : 'Manuale: popup di 15s per scegliere 1–3 dadi quando hai almeno 2 armate.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSetAutoMaxDefense(!mySeat.autoMaxDefense)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 transition ${
                      mySeat.autoMaxDefense
                        ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                        : 'bg-amber-500/20 border border-amber-500/40 text-amber-300'
                    }`}
                  >
                    {mySeat.autoMaxDefense ? 'Auto Max' : 'Manuale'}
                  </button>
                </div>
              </div>
            )}

            {/* Variante Rinforzo Minimo 3 */}
            <div className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col justify-between gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-white">Regola Rinforzi</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {room.settings.minThreeReinforcement
                      ? 'Variante: garantito un minimo di 3 armate a inizio turno.'
                      : 'Classico italiano: floor(territori / 3) puro, senza minimo 3.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onToggleMinThree(!room.settings.minThreeReinforcement)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 transition ${
                    room.settings.minThreeReinforcement
                      ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300'
                      : 'bg-slate-800 border border-slate-700 text-slate-200'
                  } ${!isHost ? 'opacity-60 cursor-not-allowed' : 'hover:brightness-110'}`}
                >
                  {room.settings.minThreeReinforcement ? 'Min 3: ON' : 'Classico'}
                </button>
              </div>
            </div>

            {/* Modalità Piazzamento Armate Iniziali (A turni vs Simultaneo) */}
            <div className="sm:col-span-2 p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-white">
                  Piazzamento Armate Iniziali
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {room.settings.initialPlacementMode === 'simultaneous'
                    ? 'Simultaneo (tutti insieme): tutti schierano le proprie armate contemporaneamente senza attendere il turno.'
                    : 'A turni (classico): 3 armate per turno a rotazione finché tutti esauriscono la riserva.'}
                </p>
              </div>
              <div className="flex rounded-xl bg-slate-900 p-1 border border-slate-800 shrink-0">
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onSetInitialPlacementMode('turns')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    room.settings.initialPlacementMode !== 'simultaneous'
                      ? 'bg-amber-500 text-slate-950 shadow'
                      : 'text-slate-300 hover:text-white'
                  } ${!isHost ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  A turni (3x)
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onSetInitialPlacementMode('simultaneous')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    room.settings.initialPlacementMode === 'simultaneous'
                      ? 'bg-emerald-400 text-slate-950 shadow'
                      : 'text-slate-300 hover:text-white'
                  } ${!isHost ? 'opacity-60 cursor-not-allowed' : ''}`}
                >
                  Simultaneo
                </button>
              </div>
            </div>

            {/* Velocità esecuzione turni Bot IA */}
            <div className="sm:col-span-2 p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-white">Velocità Bot IA</div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Si ferma sempre automaticamente se un giocatore umano deve scegliere i dadi di
                  difesa.
                </p>
              </div>
              <div className="flex rounded-xl bg-slate-900 p-1 border border-slate-800 shrink-0">
                {BOT_SPEED_OPTIONS.map((opt) => {
                  const active = (room.settings.botSpeed ?? 'normal') === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onUpdateSettings({ botSpeed: opt.value })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                        active
                          ? 'bg-sky-400 text-slate-950 shadow'
                          : 'text-slate-300 hover:text-white'
                      } ${!isHost ? 'opacity-60 cursor-not-allowed' : ''}`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Avvio Partita (fisso in basso e sempre raggiungibile anche in orizzontale) */}
        <div className="lobby-footer shrink-0 px-5 py-3.5 bg-slate-950/85 border-t border-slate-800 flex items-center justify-between gap-3">
          <div className="text-xs text-slate-400">
            {isDuel
              ? room.seats.length < 2
                ? 'Aggiungi 1 giocatore o Bot IA per iniziare il duello 1 vs 1.'
                : isHost
                  ? 'Duello 1 vs 1 pronto: 21 territori e 40 armate a testa!'
                  : "In attesa che l'host avvii il duello 1 vs 1..."
              : room.seats.length < 3
                ? `Aggiungi ancora ${3 - room.seats.length} giocatore/Bot per iniziare.`
                : isHost
                  ? 'Tutto pronto per distribuire obiettivi e territori!'
                  : "In attesa che l'host avvii la partita..."}
          </div>

          {isHost && (
            <button
              type="button"
              disabled={!canStart}
              onClick={onStartGame}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-extrabold text-sm shadow-lg shadow-amber-500/20 transition"
            >
              <Play className="w-4 h-4 fill-current" /> Avvia Partita
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
