import React, { useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  LogOut,
  Mic,
  MicOff,
  Play,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  Users,
  WifiOff,
  Wrench,
} from 'lucide-react';
import {
  PLAYER_COLORS,
  PLAYER_COLOR_META,
  type InitialPlacementMode,
  type PlayerColor,
  type RoomPublicState,
} from '@risiko/shared';
import { useComms } from '../context/CommsContext';
import { ChatToggleButton } from './ChatPanel';
import { VoiceControls } from './VoiceControls';

interface LobbyViewProps {
  connected: boolean;
  room: RoomPublicState | null;
  mySeatId: string | null;
  initialJoinCode: string;
  savedName: string;
  errorMsg: string | null;
  onCreateRoom: (name: string) => void;
  onJoinRoom: (roomCode: string, name: string) => void;
  onLeaveRoom: () => void;
  onSetColor: (color: PlayerColor) => void;
  onSetAutoMaxDefense: (autoMax: boolean) => void;
  onAddBot: () => void;
  onRemoveSeat: (seatId: string) => void;
  onToggleMinThree: (val: boolean) => void;
  onSetInitialPlacementMode: (mode: InitialPlacementMode) => void;
  onStartGame: () => void;
  onOpenStandaloneDebug: () => void;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  connected,
  room,
  mySeatId,
  initialJoinCode,
  savedName,
  errorMsg,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSetColor,
  onSetAutoMaxDefense,
  onAddBot,
  onRemoveSeat,
  onToggleMinThree,
  onSetInitialPlacementMode,
  onStartGame,
  onOpenStandaloneDebug,
}) => {
  const [name, setName] = useState(savedName || '');
  const [joinCode, setJoinCode] = useState(initialJoinCode || '');
  const [copiedLink, setCopiedLink] = useState(false);
  const { voice } = useComms();
  const voicePeerBySeat = new Map(voice.voicePeers.map((vp) => [vp.seatId, vp]));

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
          className="lobby-card lobby-home-card w-full max-w-md max-h-full overflow-y-auto thin-scroll bg-slate-900/90 border border-slate-700/80 rounded-3xl shadow-2xl p-6 backdrop-blur"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <div className="text-center mb-6">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-xs font-semibold mb-2">
              <Sparkles className="w-3.5 h-3.5" /> Regole Classiche Italiane
            </div>
            <h1 className="font-display text-4xl tracking-wide text-white">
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

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Il tuo nome da Generale
              </label>
              <input
                type="text"
                maxLength={20}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Es. Gioele"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <button
              type="button"
              disabled={!connected}
              onClick={() => onCreateRoom(name || 'Generale')}
              className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/20 transition"
            >
              Crea Nuova Stanza
            </button>

            <div className="relative flex items-center py-1">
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
                className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={!connected || !joinCode.trim()}
                className="px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition"
              >
                Entra
              </button>
            </form>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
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
  const canStart = isHost && room.seats.length >= 3 && room.seats.length <= 6;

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

          {/* Lista Giocatori (3-6) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" /> Giocatori ({room.seats.length}/6 — minimo 3)
              </span>
              {isHost && room.seats.length < 6 && (
                <button
                  type="button"
                  onClick={onAddBot}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition"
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

          {/* Opzioni di Gioco e Preferenza Difesa Personale */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
          </div>
        </div>

        {/* Footer Avvio Partita (fisso in basso e sempre raggiungibile anche in orizzontale) */}
        <div className="lobby-footer shrink-0 px-5 py-3.5 bg-slate-950/85 border-t border-slate-800 flex items-center justify-between gap-3">
          <div className="text-xs text-slate-400">
            {room.seats.length < 3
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
