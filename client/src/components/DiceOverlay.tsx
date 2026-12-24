import React, { useEffect, useState } from 'react';
import { Shield, Swords, Trophy, X, Zap } from 'lucide-react';
import {
  TERRITORY_BY_ID,
  type DiceRollRecord,
  type PublicPlayerView,
} from '@risiko/shared';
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
  onRollingChange?: (rolling: boolean) => void;
  onConsume: (batchId: number) => void;
}

const ROLL_DURATION_MS = 1350;
const RESULT_PAUSE_MS = 2300;

export const DiceOverlay: React.FC<DiceOverlayProps> = ({
  batch,
  players,
  onRollingChange,
  onConsume,
}) => {
  const [stage, setStage] = useState<'rolling' | 'result'>('rolling');

  useEffect(() => {
    if (!batch) {
      onRollingChange?.(false);
      return;
    }

    setStage('rolling');
    onRollingChange?.(true);

    const landTimer = setTimeout(() => {
      setStage('result');
      onRollingChange?.(false);
    }, ROLL_DURATION_MS);

    const closeTimer = setTimeout(() => {
      onConsume(batch.batchId);
    }, ROLL_DURATION_MS + RESULT_PAUSE_MS);

    return () => {
      clearTimeout(landTimer);
      clearTimeout(closeTimer);
    };
  }, [batch?.batchId]);

  if (!batch) return null;

  const { finalRoll, rollCount, totalAttackerLosses, totalDefenderLosses } = batch;
  const attacker = players.find((p) => p.id === finalRoll.attackerId);
  const defender = players.find((p) => p.id === finalRoll.defenderId);
  const maxRows = Math.max(finalRoll.attackerRolls.length, finalRoll.defenderRolls.length);

  return (
    <div
      key={batch.batchId}
      className="absolute top-14 left-1/2 -translate-x-1/2 z-40 w-[min(92vw,23rem)] bg-slate-900/96 border-2 border-slate-700/90 rounded-3xl p-4 shadow-2xl backdrop-blur-md"
    >
      {/* Intestazione scontro */}
      <div className="flex items-center justify-between text-xs text-slate-200 mb-3">
        <div className="flex items-center gap-1.5 font-bold truncate">
          {rollCount > 1 ? (
            <Zap className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <Swords className="w-4 h-4 text-amber-400 shrink-0" />
          )}
          <span className="truncate">
            {TERRITORY_BY_ID[finalRoll.from].name} → {TERRITORY_BY_ID[finalRoll.to].name}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onRollingChange?.(false);
            onConsume(batch.batchId);
          }}
          className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Etichette Attaccante (Rosso) vs Difensore (Blu) */}
      <div className="grid grid-cols-3 items-center text-[11px] font-bold mb-2.5 px-2">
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
      <div className="rounded-2xl bg-gradient-to-b from-emerald-950/60 to-slate-950/90 border border-emerald-800/40 py-3 px-4 space-y-2.5">
        {Array.from({ length: maxRows }).map((_, idx) => {
          const a = finalRoll.attackerRolls[idx];
          const d = finalRoll.defenderRolls[idx];
          const paired = a !== undefined && d !== undefined;
          const attWins = paired && a > d;

          return (
            <div key={idx} className="grid grid-cols-3 items-center">
              <div className="flex justify-start pl-2">
                {a !== undefined ? (
                  <Die3D
                    role="attack"
                    value={a}
                    state={stage === 'rolling' ? 'rolling' : 'landed'}
                    index={idx}
                    sizePx={42}
                  />
                ) : (
                  <div className="w-[42px] h-[42px] rounded-xl border border-dashed border-slate-800 opacity-30" />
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

              <div className="flex justify-end pr-2">
                {d !== undefined ? (
                  <Die3D
                    role="defense"
                    value={d}
                    state={stage === 'rolling' ? 'rolling' : 'landed'}
                    index={idx + 1}
                    sizePx={42}
                  />
                ) : (
                  <div className="w-[42px] h-[42px] rounded-xl border border-dashed border-slate-800 opacity-30" />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Riepilogo perdite ed eventuale Conquista (mostrato solo a fine rotolamento!) */}
      <div className="mt-3 pt-2.5 border-t border-slate-800 min-h-[2rem] flex flex-col justify-center">
        {stage === 'rolling' ? (
          <div className="text-center text-xs font-semibold text-amber-300 animate-pulse">
            🎲 I dadi stanno rotolando sul tavolo...
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-rose-300">
                Attacco: -{totalAttackerLosses}{' '}
                {totalAttackerLosses === 1 ? 'armata' : 'armate'}
              </span>
              {rollCount > 1 && (
                <span className="text-[10px] text-slate-400">({rollCount} lanci Blitz)</span>
              )}
              <span className="text-sky-300">
                Difesa: -{totalDefenderLosses}{' '}
                {totalDefenderLosses === 1 ? 'armata' : 'armate'}
              </span>
            </div>

            {finalRoll.conquered && (
              <div className="py-1 px-2.5 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-300 text-xs font-extrabold flex items-center justify-center gap-1.5">
                <Trophy className="w-3.5 h-3.5" />
                {TERRITORY_BY_ID[finalRoll.to].name} conquistato!
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
