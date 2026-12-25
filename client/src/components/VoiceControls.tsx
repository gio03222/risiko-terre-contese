import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useComms } from '../context/CommsContext';
import type { PeerConnectionStatus } from '../hooks/useVoiceChat';

const ARMY_COLOR_HEX: Record<string, string> = {
  red: '#dc2626',
  black: '#1e293b',
  blue: '#2563eb',
  yellow: '#eab308',
  green: '#16a34a',
  purple: '#9333ea',
};

function getColorHex(color: string): string {
  return ARMY_COLOR_HEX[color] ?? '#94a3b8';
}

const STATUS_META: Record<
  PeerConnectionStatus,
  { label: string; badgeClass: string }
> = {
  connecting: {
    label: 'Connessione…',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
  connected: {
    label: 'Connesso',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  failed: {
    label: 'Rete fallita',
    badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
};

interface VoiceControlsProps {
  variant?: 'header' | 'lobby';
}

/**
 * Controllo compatto per la Chat Vocale WebRTC (Header Tavolo e Lobby):
 * mostra sempre lo stato del proprio microfono + anello verde "sta parlando"
 * ed espande un popover con Entra/Esci, Muta, Deafen e volumi/stato per singolo partecipante.
 */
export const VoiceControls: React.FC<VoiceControlsProps> = ({ variant = 'header' }) => {
  const { mySeatId, participants, voice } = useComms();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  // Chiudi popover al click esterno o tasto Esc
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Apri automaticamente il popover se compare un errore microfono o blocco autoplay iOS
  useEffect(() => {
    if (voice.voiceError || voice.autoplayBlocked) {
      setOpen(true);
    }
  }, [voice.voiceError, voice.autoplayBlocked]);

  const humanBySeatId = new Map(
    participants.filter((p) => !p.isBot).map((p) => [p.seatId, p])
  );
  const activeHumanVoicePeers = voice.voicePeers.filter((vp) => humanBySeatId.has(vp.seatId));
  const amISpeaking = Boolean(mySeatId && voice.speakingSeatIds.has(mySeatId));

  // Stile del bottone compatto anche a popover chiuso
  const buttonClass = voice.inVoice
    ? voice.isMuted
      ? 'bg-rose-500/20 border-rose-500/50 text-rose-200 hover:bg-rose-500/30'
      : amISpeaking
        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 ring-2 ring-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.75)]'
        : 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200 hover:bg-emerald-500/25'
    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200';

  return (
    <div ref={wrapperRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={
          voice.inVoice
            ? voice.isMuted
              ? 'Vocale attiva (Microfono mutato)'
              : 'Vocale attiva (Microfono acceso)'
            : 'Canale Vocale'
        }
        className={`relative rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
          variant === 'lobby' ? 'px-3 py-1.5' : 'px-2.5 py-1'
        } ${buttonClass}`}
      >
        {voice.inVoice ? (
          voice.isMuted ? (
            <MicOff className="w-3.5 h-3.5 text-rose-400" />
          ) : (
            <Mic className="w-3.5 h-3.5 text-emerald-400" />
          )
        ) : (
          <Headphones className="w-3.5 h-3.5 text-sky-400" />
        )}

        {voice.isDeafened && <VolumeX className="w-3.5 h-3.5 text-amber-400" />}

        <span className={variant === 'lobby' ? 'inline' : 'hidden sm:inline'}>
          {voice.inVoice ? (voice.isMuted ? 'Mutato' : 'In Vocale') : 'Vocale'}
        </span>

        {activeHumanVoicePeers.length > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-slate-950/80 text-[10px] font-mono text-emerald-300">
            {activeHumanVoicePeers.length}
          </span>
        )}

        {(voice.autoplayBlocked || voice.voiceError) && (
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping" />
        )}
      </button>

      {open && (
        <div
          style={{
            maxHeight: 'calc(100vh - 3.75rem)',
          }}
          className="fixed sm:absolute right-2 sm:right-0 top-12 sm:top-full sm:mt-1.5 z-50 w-72 sm:w-80 max-w-[calc(100vw-1rem)] overflow-y-auto thin-scroll bg-slate-900/98 border border-slate-700 rounded-2xl shadow-2xl p-3.5 space-y-3 backdrop-blur"
        >
          {/* Header Popover */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-1.5">
              <Headphones className="w-4 h-4 text-sky-400" />
              <span className="text-xs font-extrabold uppercase tracking-wider text-white">
                Chat Vocale
              </span>
              <span className="text-[11px] text-slate-400">
                ({activeHumanVoicePeers.length} conness{activeHumanVoicePeers.length === 1 ? 'o' : 'i'})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Chiudi pannello vocale"
              className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Messaggio errore microfono / HTTPS in italiano */}
          {voice.voiceError && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-[11px] text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="flex-1 leading-snug">{voice.voiceError}</div>
              <button
                type="button"
                onClick={voice.clearVoiceError}
                className="text-rose-300 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Pulsante sblocco audio per iOS Safari / PWA se autoplay viene bloccato */}
          {voice.autoplayBlocked && (
            <button
              type="button"
              onClick={() => void voice.unlockAudio()}
              className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 shadow"
            >
              <Volume2 className="w-4 h-4" /> Attiva audio chiamata
            </button>
          )}

          {/* Azioni principali */}
          {!voice.inVoice ? (
            <button
              type="button"
              disabled={voice.isJoining}
              onClick={() => void voice.joinVoice()}
              className="w-full py-2.5 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition"
            >
              <Mic className="w-4 h-4" />
              {voice.isJoining ? 'Attivazione microfono…' : 'Entra in vocale'}
            </button>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={voice.toggleMute}
                className={`py-2 px-2 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition ${
                  voice.isMuted
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-emerald-300'
                }`}
              >
                {voice.isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                <span>{voice.isMuted ? 'Attiva Mic' : 'Muta Mic'}</span>
              </button>

              <button
                type="button"
                onClick={voice.toggleDeafen}
                className={`py-2 px-2 rounded-xl border text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition ${
                  voice.isDeafened
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                }`}
              >
                {voice.isDeafened ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
                <span>{voice.isDeafened ? 'Audio OFF' : 'Audio ON'}</span>
              </button>

              <button
                type="button"
                onClick={voice.leaveVoice}
                className="py-2 px-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition"
              >
                <PhoneOff className="w-4 h-4" />
                <span>Esci</span>
              </button>
            </div>
          )}

          {/* Lista partecipanti nel canale vocale (esclusi i Bot) */}
          <div className="space-y-2 pt-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Partecipanti in vocale
            </div>

            {activeHumanVoicePeers.length === 0 ? (
              <p className="text-xs text-slate-500 py-1">
                Nessun generale è ancora nel canale vocale. L’ingresso è sempre facoltativo
                (opt-in).
              </p>
            ) : (
              activeHumanVoicePeers.map((vp) => {
                const info = humanBySeatId.get(vp.seatId);
                if (!info) return null;
                const isMe = vp.seatId === mySeatId;
                const isSpeaking = voice.speakingSeatIds.has(vp.seatId);
                const status: PeerConnectionStatus | null = isMe
                  ? null
                  : (voice.peerStatuses[vp.seatId] ?? 'connecting');
                const localMuted = Boolean(voice.peerLocalMuted[vp.seatId]);
                const volumePct = Math.round((voice.peerVolumes[vp.seatId] ?? 1) * 100);

                return (
                  <div
                    key={vp.seatId}
                    className="p-2 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-3.5 h-3.5 rounded-full border border-white/60 shrink-0 transition ${
                            isSpeaking
                              ? 'ring-2 ring-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] scale-110'
                              : ''
                          }`}
                          style={{ backgroundColor: getColorHex(info.color) }}
                        />
                        <span className="text-xs font-bold text-white truncate">
                          {info.name}
                          {isMe ? ' (Tu)' : ''}
                        </span>
                        {vp.muted ? (
                          <MicOff
                            className="w-3.5 h-3.5 text-rose-400 shrink-0"
                            aria-label="Microfono disattivato"
                          />
                        ) : (
                          <Mic
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isSpeaking ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                            aria-label="Microfono attivo"
                          />
                        )}
                      </div>

                      {!isMe && voice.inVoice && status && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold shrink-0 ${STATUS_META[status].badgeClass}`}
                        >
                          {STATUS_META[status].label}
                        </span>
                      )}
                    </div>

                    {/* Controlli volume / mute locale per i giocatori remoti */}
                    {!isMe && voice.inVoice && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => voice.togglePeerLocalMute(vp.seatId)}
                          title={localMuted ? 'Riattiva audio giocatore' : 'Silenzia per te'}
                          className={`p-1 rounded-lg border text-xs transition ${
                            localMuted
                              ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                              : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                          }`}
                        >
                          {localMuted ? (
                            <VolumeX className="w-3.5 h-3.5" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={localMuted ? 0 : volumePct}
                          onChange={(e) => {
                            const val = Number(e.target.value) / 100;
                            if (localMuted && val > 0) {
                              voice.togglePeerLocalMute(vp.seatId);
                            }
                            voice.setPeerVolume(vp.seatId, val);
                          }}
                          className="flex-1 h-1.5 accent-sky-400"
                        />
                        <span className="text-[10px] font-mono text-slate-400 w-8 text-right">
                          {localMuted ? '0%' : `${volumePct}%`}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
