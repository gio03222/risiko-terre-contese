import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Smartphone } from 'lucide-react';
import {
  DEFENSE_CHOICE_TIMEOUT_MS,
  PLAYER_COLOR_META,
  TERRITORY_BY_ID,
  type PendingDefense,
  type PublicPlayerView,
  type TerritoryId,
  type TerritoryState,
} from '@risiko/shared';
import { useShakeToRoll } from '../lib/useShake';
import { Die3D } from './Die3D';

interface DefenseChoiceModalProps {
  pending: PendingDefense;
  myPlayerId: string | null;
  players: PublicPlayerView[];
  territories: Record<TerritoryId, TerritoryState>;
  onChooseDefenseDice: (dice: 1 | 2 | 3, enableAutoMax: boolean) => void;
}

export const DefenseChoiceModal: React.FC<DefenseChoiceModalProps> = ({
  pending,
  myPlayerId,
  players,
  territories,
  onChooseDefenseDice,
}) => {
  const [now, setNow] = useState(() => Date.now());
  const [selectedDice, setSelectedDice] = useState<1 | 2 | 3>(pending.maxDefenderDice);
  const [enableAutoMax, setEnableAutoMax] = useState(false);

  useEffect(() => {
    setSelectedDice(pending.maxDefenderDice);
  }, [pending.maxDefenderDice, pending.from, pending.to]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, []);

  const isDefenderMe = myPlayerId === pending.defenderId;

  const triggerDefenseRoll = useCallback(() => {
    if (!isDefenderMe) return;
    onChooseDefenseDice(selectedDice, enableAutoMax);
  }, [isDefenderMe, onChooseDefenseDice, selectedDice, enableAutoMax]);

  const { shakeSupported, shakePermission, requestShakePermission } = useShakeToRoll({
    enabled: isDefenderMe,
    onShake: triggerDefenseRoll,
  });

  const remainingMs = Math.max(0, pending.deadlineMs - now);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const pct = Math.min(100, (remainingMs / DEFENSE_CHOICE_TIMEOUT_MS) * 100);

  const attacker = players.find((p) => p.id === pending.attackerId);
  const defender = players.find((p) => p.id === pending.defenderId);
  const fromName = TERRITORY_BY_ID[pending.from].name;
  const toName = TERRITORY_BY_ID[pending.to].name;
  const fromArmies = territories[pending.from]?.armies ?? 0;
  const toArmies = territories[pending.to]?.armies ?? 0;

  if (!isDefenderMe) {
    return (
      <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 w-[min(92vw,26rem)] bg-slate-900/95 border border-sky-500/50 rounded-2xl px-4 py-2.5 shadow-2xl backdrop-blur">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-200 font-medium">
            🛡️ <b>{defender?.name}</b> sta preparando i dadi blu per difendere <b>{toName}</b>...
          </span>
          <span className="font-mono font-bold text-amber-300 shrink-0">{remainingSec}s</span>
        </div>
        <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mt-2">
          <div
            className="h-full bg-sky-400 transition-[width] duration-100"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    );
  }

  const attColor = attacker ? PLAYER_COLOR_META[attacker.color].hex : '#ef4444';
  const diceOptions = ([1, 2, 3] as const).filter((d) => d <= pending.maxDefenderDice);

  return (
    <div className="modal-backdrop z-50 bg-slate-950/75 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Difendi ${toName}`}
        className="modal-card w-full max-w-md bg-slate-900 border-2 border-sky-400/70 rounded-3xl shadow-2xl"
      >
        <div className="modal-header px-5 pt-3.5 pb-2.5 border-b border-slate-800">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2 text-amber-300 font-bold text-sm truncate">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              <span className="truncate">Difendi {toName}!</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-mono text-xs font-extrabold shrink-0">
              {remainingSec}s
            </span>
          </div>

          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-sky-400 transition-[width] duration-100"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div className="modal-body modal-body-pad thin-scroll p-4 space-y-2.5">
          <div className="p-2.5 rounded-2xl bg-slate-950/80 border border-slate-800 text-xs text-slate-200 flex items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: attColor }}
                />
                <span className="truncate">
                  <b>{attacker?.name}</b> attacca da <b>{fromName}</b> ({fromArmies})
                </span>
              </div>
              <div className="text-slate-400 pl-4 truncate">
                Tuo presidio su <b>{toName}</b>: <b>{toArmies} armate</b>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0" title="Dadi dell'attaccante">
              {Array.from({ length: pending.attackerDice }).map((_, i) => (
                <Die3D key={i} role="attack" value={6 - i} state="idle" index={i} sizePx={26} />
              ))}
            </div>
          </div>

          {/* Scelta numero dadi difesa (1..max) */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-300">Quanti dadi blu tiri?</span>
            <div className="flex gap-1.5">
              {diceOptions.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSelectedDice(d)}
                  className={`px-3 py-1.5 rounded-xl font-extrabold text-xs border transition ${
                    selectedDice === d
                      ? 'bg-sky-500 border-sky-300 text-slate-950 shadow'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200'
                  }`}
                >
                  {d} {d === 1 ? 'Dado' : 'Dadi'}
                </button>
              ))}
            </div>
          </div>

          {/* Tappetino interattivo dei Dadi Blu 3D: clicca/tocca i dadi per lanciare */}
          <button
            type="button"
            onClick={triggerDefenseRoll}
            className="defense-roll-mat w-full py-3.5 px-4 rounded-2xl bg-gradient-to-b from-sky-950/70 to-slate-950 border-2 border-sky-500/60 hover:border-sky-300 active:scale-[0.99] transition flex flex-col items-center justify-center gap-2 shadow-lg shadow-sky-500/15 group cursor-pointer"
          >
            <div className="flex items-center justify-center gap-3.5 group-hover:scale-105 transition-transform">
              {Array.from({ length: selectedDice }).map((_, i) => (
                <Die3D key={i} role="defense" value={6 - i} state="idle" index={i} sizePx={38} />
              ))}
            </div>
            <div className="text-xs font-extrabold text-sky-300">
              🎲 Tocca i dadi per lanciare ({selectedDice} {selectedDice === 1 ? 'dado' : 'dadi'})
              {shakeSupported && shakePermission === 'granted' && ' · oppure scuoti il telefono!'}
            </div>
          </button>

          {shakeSupported && shakePermission === 'prompt' && (
            <button
              type="button"
              onClick={() => void requestShakePermission()}
              className="w-full py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-amber-300 flex items-center justify-center gap-1.5"
            >
              <Smartphone className="w-3.5 h-3.5" /> Attiva lancio scuotendo il telefono (Shake)
            </button>
          )}

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer select-none p-1.5 rounded-xl hover:bg-slate-800/60">
            <input
              type="checkbox"
              checked={enableAutoMax}
              onChange={(e) => setEnableAutoMax(e.target.checked)}
              className="w-4 h-4 rounded accent-amber-400 shrink-0"
            />
            <span>Riattiva difesa automatica al massimo per i prossimi attacchi</span>
          </label>
        </div>
      </div>
    </div>
  );
};
