import React, { useCallback, useEffect, useState } from 'react';
import { EyeOff, Shield, Swords, Trophy, X, Zap } from 'lucide-react';
import {
  TERRITORY_BY_ID,
  type DiceRollRecord,
  type PublicPlayerView,
} from '@risiko/shared';
import type { DiceBannerStyle } from '../lib/tablePrefs';
import { Die3D } from './Die3D';

export interface CombatRollBatch {
  batchId: number;
  finalRoll: DiceRollRecord;
  rollCount: number;
  totalAttackerLosses: number;
  totalDefenderLosses: number;
}

interface DiceOverlayProps {
  batch: CombatRollBatch | null;
  players: PublicPlayerView[];
  myPlayerId: string | null;
  enabled: boolean;
  style: DiceBannerStyle;
  showOpponentCombat: boolean;
  onMuteForMatch: () => void;
  onRollingChange?: (rolling: boolean) => void;
  onConsume: (batchId: number) => void;
}

const ROLL_DURATION_FULL_MS = 1350;
const ROLL_DURATION_COMPACT_MS = 850;
const RESULT_PAUSE_MS = 2400;
const LANDSCAPE_COMPACT_QUERY = '(orientation: landscape) and (max-height: 540px)';

export const DiceOverlay: React.FC<DiceOverlayProps> = ({
  batch,
  players,
  myPlayerId,
  enabled,
  style,
  showOpponentCombat,
  onMuteForMatch,
  onRollingChange,
  onConsume,
}) => {
  const [stage, setStage] = useState<'rolling' | 'result'>('rolling');
  const [showCloseMenu, setShowCloseMenu] = useState(false);
  const [isLandscapeCompact, setIsLandscapeCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(LANDSCAPE_COMPACT_QUERY).matches
      : false
  );

  // Rileva orientamento landscape compatto per scalare i dadi 3D in modalità 'full'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(LANDSCAPE_COMPACT_QUERY);
    const update = () => setIsLandscapeCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const isMyCombat = Boolean(
    batch &&
      myPlayerId &&
      (batch.finalRoll.attackerId === myPlayerId || batch.finalRoll.defenderId === myPlayerId)
  );
  const shouldSuppress = Boolean(batch && (!enabled || (!showOpponentCombat && !isMyCombat)));

  const handleCloseNow = useCallback(() => {
    if (!batch) return;
    setShowCloseMenu(false);
    onRollingChange?.(false);
    onConsume(batch.batchId);
  }, [batch, onRollingChange, onConsume]);

  const handleMuteForMatch = useCallback(() => {
    setShowCloseMenu(false);
    onMuteForMatch();
    if (batch) {
      onRollingChange?.(false);
      onConsume(batch.batchId);
    }
  }, [batch, onMuteForMatch, onRollingChange, onConsume]);

  // Se il banner è disabilitato o filtrato per combattimenti avversari, consuma subito il batch senza bloccare la UI
  useEffect(() => {
    if (!batch) {
      onRollingChange?.(false);
      setShowCloseMenu(false);
      return;
    }

    if (shouldSuppress) {
      onRollingChange?.(false);
      setShowCloseMenu(false);
      onConsume(batch.batchId);
      return;
    }

    setShowCloseMenu(false);
    setStage('rolling');
    onRollingChange?.(true);

    const rollMs = style === 'full' ? ROLL_DURATION_FULL_MS : ROLL_DURATION_COMPACT_MS;
    const landTimer = setTimeout(() => {
      setStage('result');
      onRollingChange?.(false);
    }, rollMs);

    return () => {
      clearTimeout(landTimer);
    };
  }, [batch?.batchId, shouldSuppress, style]);

  // Auto-chiusura dopo la pausa sul risultato (sospesa mentre l'utente sta scegliendo nel mini-menu di X)
  useEffect(() => {
    if (!batch || shouldSuppress || stage !== 'result' || showCloseMenu) return;
    const closeTimer = setTimeout(() => {
      onConsume(batch.batchId);
    }, RESULT_PAUSE_MS);
    return () => clearTimeout(closeTimer);
  }, [batch?.batchId, shouldSuppress, stage, showCloseMenu, onConsume]);

  // Chiusura rapida anche con tasto Escape
  useEffect(() => {
    if (!batch || shouldSuppress) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleCloseNow();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [batch, shouldSuppress, handleCloseNow]);

  if (!batch || shouldSuppress) return null;

  const { finalRoll, rollCount, totalAttackerLosses, totalDefenderLosses } = batch;
  const attacker = players.find((p) => p.id === finalRoll.attackerId);
  const defender = players.find((p) => p.id === finalRoll.defenderId);
  const fromName = TERRITORY_BY_ID[finalRoll.from].name;
  const toName = TERRITORY_BY_ID[finalRoll.to].name;

  /* ---------------- MODALITÀ COMPATTA (DEFAULT, NON INVASIVA) ---------------- */
  if (style === 'compact') {
    return (
      <div
        key={batch.batchId}
        className="absolute top-2 left-1/2 -translate-x-1/2 z-30 max-w-[min(94vw,34rem)] pointer-events-auto"
      >
        <div className="bg-slate-900/92 border border-slate-700/90 rounded-2xl px-2.5 py-1.5 shadow-xl backdrop-blur-md text-[11px] text-slate-100">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {/* Territori coinvolti */}
            <div className="flex items-center gap-1 font-bold text-slate-100 min-w-0 max-w-[11rem] sm:max-w-[14rem]">
              {rollCount > 1 ? (
                <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Swords className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              )}
              <span className="truncate">
                {fromName} → {toName}
              </span>
            </div>

            {/* Dadi sintetici Rossi vs Blu */}
            {stage === 'rolling' ? (
              <span className="text-amber-300 font-semibold animate-pulse whitespace-nowrap">
                🎲 Lancio dadi…
              </span>
            ) : (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center gap-0.5">
                  {finalRoll.attackerRolls.map((v, i) => (
                    <span
                      key={i}
                      className="w-4 h-4 rounded bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow-sm"
                    >
                      {v}
                    </span>
                  ))}
                </span>
                <span className="text-slate-500 text-[10px] font-bold">vs</span>
                <span className="inline-flex items-center gap-0.5">
                  {finalRoll.defenderRolls.map((v, i) => (
                    <span
                      key={i}
                      className="w-4 h-4 rounded bg-sky-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center shadow-sm"
                    >
                      {v}
                    </span>
                  ))}
                </span>

                <span className="text-rose-300 font-bold whitespace-nowrap">
                  Att -{totalAttackerLosses}
                </span>
                <span className="text-sky-300 font-bold whitespace-nowrap">
                  Dif -{totalDefenderLosses}
                </span>
                {rollCount > 1 && (
                  <span className="text-slate-400 text-[10px] whitespace-nowrap">
                    ({rollCount} lanci Blitz)
                  </span>
                )}

                {finalRoll.conquered && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-300 font-extrabold text-[10px] whitespace-nowrap">
                    <Trophy className="w-3 h-3" /> Conquistato!
                  </span>
                )}
              </div>
            )}

            {/* Pulsante X con micro-scelta rapida */}
            <button
              type="button"
              onClick={() => setShowCloseMenu((v) => !v)}
              aria-label="Opzioni chiusura banner battaglia"
              className="ml-auto w-7 h-7 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white inline-flex items-center justify-center shrink-0 transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Micro-scelta contestuale quando si clicca X */}
          {showCloseMenu && (
            <div className="mt-1.5 pt-1.5 border-t border-slate-800 flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={handleCloseNow}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-[11px] font-bold transition"
              >
                Chiudi ora
              </button>
              <button
                type="button"
                onClick={handleMuteForMatch}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-[11px] font-bold transition"
              >
                <EyeOff className="w-3 h-3" /> Non mostrare più in questa partita
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  /* ---------------- MODALITÀ ESTESA (OPZIONALE, POPUP DADI 3D) ---------------- */
  const maxRows = Math.max(finalRoll.attackerRolls.length, finalRoll.defenderRolls.length);
  const dieSizePx = isLandscapeCompact ? 36 : 42;

  return (
    <div
      key={batch.batchId}
      onClick={handleCloseNow}
      className="modal-backdrop z-50 bg-slate-950/50 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Esito lancio dadi"
        className="modal-card dice-modal-card w-[min(92vw,23rem)] bg-slate-900/96 border-2 border-slate-700/90 rounded-3xl shadow-2xl backdrop-blur-md"
      >
        {/* Intestazione scontro (sempre visibile, X >= 36x36px) */}
        <div className="modal-header dice-modal-header px-4 pt-3 pb-2 border-b border-slate-800/80 flex items-center justify-between gap-2 text-xs text-slate-200">
          <div className="flex items-center gap-1.5 font-bold min-w-0">
            {rollCount > 1 ? (
              <Zap className="w-4 h-4 text-amber-400 shrink-0" />
            ) : (
              <Swords className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span className="truncate">
              {fromName} → {toName}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowCloseMenu((v) => !v)}
            aria-label="Opzioni chiusura riepilogo dadi"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Micro-scelta rapida cliccando X */}
        {showCloseMenu && (
          <div className="shrink-0 px-3 py-2 bg-slate-950/90 border-b border-slate-800 flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={handleCloseNow}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-[11px] font-bold transition"
            >
              Chiudi ora
            </button>
            <button
              type="button"
              onClick={handleMuteForMatch}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-[11px] font-bold transition"
            >
              <EyeOff className="w-3 h-3" /> Non mostrare più in questa partita
            </button>
          </div>
        )}

        {/* Corpo centrale: etichette + arena dadi 3D */}
        <div className="modal-body dice-modal-body thin-scroll px-4 py-2.5">
          {/* Etichette Attaccante (Rosso) vs Difensore (Blu) */}
          <div className="dice-labels-row grid grid-cols-3 items-center text-[11px] font-bold mb-2 px-1">
            <div className="text-rose-400 truncate flex items-center gap-1">
              <Swords className="w-3 h-3 shrink-0" />
              <span className="truncate">{attacker?.name ?? 'Attacco'}</span>
            </div>
            <div className="text-center text-[10px] uppercase tracking-wider text-slate-400">
              {stage === 'rolling' ? 'Rotolano...' : 'Esito'}
            </div>
            <div className="text-sky-400 truncate flex items-center justify-end gap-1">
              <span className="truncate">{defender?.name ?? 'Difesa'}</span>
              <Shield className="w-3 h-3 shrink-0" />
            </div>
          </div>

          {/* Arena 3D dei dadi Rossi (Attacco) vs Blu (Difesa) */}
          <div className="dice-arena rounded-2xl bg-gradient-to-b from-emerald-950/60 to-slate-950/90 border border-emerald-800/40 py-3 px-4 flex flex-col gap-2.5">
            {Array.from({ length: maxRows }).map((_, idx) => {
              const a = finalRoll.attackerRolls[idx];
              const d = finalRoll.defenderRolls[idx];
              const paired = a !== undefined && d !== undefined;
              const attWins = paired && a > d;

              return (
                <div key={idx} className="grid grid-cols-3 items-center">
                  <div className="flex justify-start pl-1.5">
                    {a !== undefined ? (
                      <Die3D
                        role="attack"
                        value={a}
                        state={stage === 'rolling' ? 'rolling' : 'landed'}
                        index={idx}
                        sizePx={dieSizePx}
                      />
                    ) : (
                      <div
                        style={{ width: dieSizePx, height: dieSizePx }}
                        className="rounded-xl border border-dashed border-slate-800 opacity-30"
                      />
                    )}
                  </div>

                  <div className="flex flex-col items-center justify-center">
                    {stage === 'rolling' ? (
                      <span className="text-xs text-amber-300/80 font-mono animate-pulse">•••</span>
                    ) : paired ? (
                      attWins ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[11px] font-extrabold">
                          {a} &gt; {d}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-500/40 text-sky-300 text-[11px] font-extrabold">
                          {a === d ? `${a} = ${d}` : `${a} < ${d}`}
                        </span>
                      )
                    ) : (
                      <span className="text-xs text-slate-600">—</span>
                    )}
                  </div>

                  <div className="flex justify-end pr-1.5">
                    {d !== undefined ? (
                      <Die3D
                        role="defense"
                        value={d}
                        state={stage === 'rolling' ? 'rolling' : 'landed'}
                        index={idx + 1}
                        sizePx={dieSizePx}
                      />
                    ) : (
                      <div
                        style={{ width: dieSizePx, height: dieSizePx }}
                        className="rounded-xl border border-dashed border-slate-800 opacity-30"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer riepilogo perdite ed eventuale Conquista (sempre visibile, shrink-0) */}
        <div className="modal-footer dice-modal-footer px-4 py-2.5 border-t border-slate-800 min-h-[2.25rem] flex flex-col justify-center">
          {stage === 'rolling' ? (
            <div className="text-center text-xs font-semibold text-amber-300 animate-pulse">
              🎲 I dadi stanno rotolando sul tavolo...
            </div>
          ) : (
            <div className="space-y-1">
              <div className="dice-losses-row flex items-center justify-between text-xs font-bold">
                <span className="text-rose-300">
                  Attacco: -{totalAttackerLosses}{' '}
                  {totalAttackerLosses === 1 ? 'armata' : 'armate'}
                </span>
                {rollCount > 1 && (
                  <span className="text-[10px] text-slate-400">({rollCount} Blitz)</span>
                )}
                <span className="text-sky-300">
                  Difesa: -{totalDefenderLosses}{' '}
                  {totalDefenderLosses === 1 ? 'armata' : 'armate'}
                </span>
              </div>

              {finalRoll.conquered && (
                <div className="dice-conquest-banner py-1 px-2.5 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-300 text-xs font-extrabold flex items-center justify-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{toName} conquistato!</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
