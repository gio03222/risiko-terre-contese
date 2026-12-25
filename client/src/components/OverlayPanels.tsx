import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  Eye,
  EyeOff,
  Globe,
  Layers,
  ScrollText,
  Sparkles,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import {
  CONTINENTS,
  PLAYER_COLOR_META,
  SYMBOL_NAMES_IT,
  TERRITORIES,
  evaluateTris,
  findValidTrisCombinations,
  type PlayerGameView,
  type TerritoryId,
} from '@risiko/shared';
import { CardSymbolIcon, TerritorySilhouette } from './Icons';

/** Hook comune per chiudere qualsiasi modale informativo con il tasto Escape */
function useEscapeToClose(onClose: () => void) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
}

/* ---------------- 1. PANNELLO OBIETTIVO SEGRETO ---------------- */
export const ObjectiveModal: React.FC<{
  game: PlayerGameView;
  onClose: () => void;
}> = ({ game, onClose }) => {
  const [holding, setHolding] = useState(false);
  const [pinned, setPinned] = useState(false);
  const activePointerIdRef = useRef<number | null>(null);
  const visible = holding || pinned;

  useEscapeToClose(onClose);

  // Sicurezza extra: se la finestra perde il focus mentre si tiene premuto, rilascia la visualizzazione
  useEffect(() => {
    const resetHold = () => {
      activePointerIdRef.current = null;
      setHolding(false);
    };
    window.addEventListener('blur', resetHold);
    return () => window.removeEventListener('blur', resetHold);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    // Su mouse accetta solo il tasto sinistro
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore se il browser non supporta setPointerCapture su questo target
    }
    setHolding(true);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }
    e.preventDefault();
    activePointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setHolding(false);
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLElement>) => {
    // Se il pointer è catturato dall'elemento non interrompere; altrimenti chiudi uscendo dall'area
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        return;
      }
    } catch {
      // ignore
    }
    if (activePointerIdRef.current === e.pointerId) {
      activePointerIdRef.current = null;
      setHolding(false);
    }
  };

  const handleLostCapture = () => {
    activePointerIdRef.current = null;
    setHolding(false);
  };

  return (
    <div
      onClick={onClose}
      className="modal-backdrop z-50 bg-slate-950/75 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Il tuo Obiettivo Segreto"
        className="modal-card w-full max-w-md bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl"
      >
        {/* Intestazione sempre visibile */}
        <div className="modal-header px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm sm:text-base truncate">
            <Target className="w-5 h-5 text-amber-400 shrink-0" />
            <span className="truncate">Il tuo Obiettivo Segreto</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi obiettivo segreto"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo scrollabile */}
        <div className="modal-body modal-body-pad p-5">
          <div
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onPointerLeave={handlePointerLeave}
            onLostPointerCapture={handleLostCapture}
            onContextMenu={(e) => e.preventDefault()}
            className="objective-hold-box no-callout p-5 rounded-2xl bg-slate-950 border border-slate-800 h-44 flex flex-col items-center justify-center text-center cursor-pointer overflow-y-auto thin-scroll"
          >
            {visible ? (
              <div className="pointer-events-none">
                <p className="text-xs sm:text-sm font-semibold text-slate-100 leading-relaxed">
                  {game.myObjective?.description ?? 'Nessun obiettivo assegnato (spettatore).'}
                </p>
                {game.myObjectiveIsFallback24 && (
                  <div className="mt-2 px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-300 text-xs font-bold">
                    ⚠️ Fallback attivo: il tuo obiettivo attuale è conquistare 24 territori!
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-400 space-y-1 pointer-events-none">
                <EyeOff className="w-6 h-6 mx-auto text-slate-500 mb-0.5" />
                <div className="font-semibold text-slate-300">
                  Obiettivo protetto da sguardi vicini
                </div>
                <div>Tieni premuto qui o sul pulsante sotto per leggerlo</div>
              </div>
            )}
          </div>
        </div>

        {/* Footer pulsanti sempre visibile */}
        <div className="modal-footer px-5 py-3 bg-slate-950/70 border-t border-slate-800 flex gap-2">
          <div
            role="button"
            tabIndex={0}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onPointerLeave={handlePointerLeave}
            onLostPointerCapture={handleLostCapture}
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => e.preventDefault()}
            className={`no-callout flex-1 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              holding
                ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-200'
                : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
            }`}
          >
            <Eye className="w-4 h-4 pointer-events-none" />
            <span className="pointer-events-none">
              {holding ? 'Rilascia per nascondere' : 'Tieni premuto per mostrare'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPinned((p) => !p)}
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition ${
              pinned
                ? 'bg-slate-800 border-amber-400 text-amber-300'
                : 'bg-slate-800/70 border-slate-700 text-slate-300'
            }`}
          >
            {pinned ? 'Nascondi' : 'Fissa'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------------- 2. PANNELLO CARTE & SCAMBIO TRIS ---------------- */
export const CardsModal: React.FC<{
  game: PlayerGameView;
  onTradeTris: (cardIds: [string, string, string]) => void;
  onClose: () => void;
}> = ({ game, onTradeTris, onClose }) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEscapeToClose(onClose);

  const ownedSet = useMemo(() => {
    const s = new Set<TerritoryId>();
    if (!game.myPlayerId) return s;
    for (const [tid, st] of Object.entries(game.territories) as Array<
      [TerritoryId, { ownerId: string; armies: number }]
    >) {
      if (st.ownerId === game.myPlayerId) s.add(tid);
    }
    return s;
  }, [game.territories, game.myPlayerId]);

  const validCombinations = useMemo(
    () => findValidTrisCombinations(game.myHand.map((c) => c.id), ownedSet),
    [game.myHand, ownedSet]
  );

  const currentEval = useMemo(
    () => (selectedIds.length === 3 ? evaluateTris(selectedIds, ownedSet) : null),
    [selectedIds, ownedSet]
  );

  const canTradeNow =
    game.myPlayerId === game.currentTurnPlayerId && game.phase === 'REINFORCE';

  const toggleCard = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [prev[1], prev[2], id];
      return [...prev, id];
    });
  };

  return (
    <div
      onClick={onClose}
      className="modal-backdrop z-50 bg-slate-950/75 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Le tue Carte"
        className="modal-card w-full max-w-2xl bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl"
      >
        <div className="modal-header px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm sm:text-base min-w-0">
            <Layers className="w-5 h-5 text-amber-400 shrink-0" />
            <span className="truncate">Le tue Carte ({game.myHand.length})</span>
            {game.myHand.length >= 5 && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 shrink-0">
                Scambio obbligatorio (5+)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi carte"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Valori di riferimento Tris italiani */}
        <div className="shrink-0 px-5 py-1.5 bg-slate-950/60 border-b border-slate-800 text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            <b>Tris:</b> 3 Carri <b>+4</b> · 3 Fanti <b>+6</b> · 3 Cavalieri <b>+8</b> · 1+1+1{' '}
            <b>+10</b> · Jolly+2 <b>+12</b>
          </span>
          <span className="text-amber-300 font-semibold">+2 per territorio posseduto</span>
        </div>

        <div className="modal-body modal-body-pad thin-scroll p-4">
          {game.myHand.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              Non hai ancora carte. Conquista almeno un territorio nel tuo turno per pescare dal
              Mazzo Atlante!
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {game.myHand.map((card) => {
                const isSelected = selectedIds.includes(card.id);
                const isOwned = Boolean(card.territoryId && ownedSet.has(card.territoryId));
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => toggleCard(card.id)}
                    className={`p-2.5 rounded-2xl border text-left transition flex flex-col justify-between ${
                      isSelected
                        ? 'bg-amber-500/15 border-amber-400 ring-2 ring-amber-400/50 -translate-y-0.5'
                        : 'bg-slate-950/80 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <TerritorySilhouette
                      territoryId={card.territoryId}
                      symbol={card.symbol}
                      className="w-full h-20 sm:h-24 mb-2"
                    />
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-xs text-white truncate">{card.name}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      </div>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-[10px] text-slate-400">
                          {SYMBOL_NAMES_IT[card.symbol]}
                        </span>
                        <CardSymbolIcon symbol={card.symbol} className="w-5 h-5" />
                      </div>
                      {isOwned && (
                        <div className="mt-1.5 text-[10px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded px-1.5 py-0.5 inline-block">
                          ★ Posseduto (+2)
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer selezione e scambio */}
        <div className="modal-footer px-5 py-3 bg-slate-950/80 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {validCombinations.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds([...validCombinations[0].cardIds])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-amber-300 shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" /> Miglior Tris (+
                {validCombinations[0].evaluation.totalArmies})
              </button>
            )}
            <div className="text-xs text-slate-300 truncate">
              {currentEval ? (
                currentEval.valid ? (
                  <span className="text-emerald-300 font-semibold">
                    {currentEval.label}: +{currentEval.baseArmies}
                    {currentEval.territoryBonusArmies > 0 &&
                      ` + ${currentEval.territoryBonusArmies} bonus`}{' '}
                    = <b>+{currentEval.totalArmies} armate</b>
                  </span>
                ) : (
                  <span className="text-rose-300">{currentEval.reason}</span>
                )
              ) : (
                <span className="text-slate-400">Seleziona 3 carte per verificare il Tris.</span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={!canTradeNow || !currentEval?.valid}
            onClick={() => {
              if (selectedIds.length === 3 && currentEval?.valid) {
                onTradeTris(selectedIds as [string, string, string]);
                setSelectedIds([]);
              }
            }}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-35 text-slate-950 font-extrabold text-xs transition shrink-0"
          >
            {canTradeNow ? 'Scambia Tris' : 'Scambiabile in fase Rinforzo'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------------- 3. TABELLA BONUS CONTINENTI ---------------- */
export const ContinentsModal: React.FC<{
  game: PlayerGameView;
  onClose: () => void;
}> = ({ game, onClose }) => {
  useEscapeToClose(onClose);

  return (
    <div
      onClick={onClose}
      className="modal-backdrop z-50 bg-slate-950/75 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Bonus Continenti"
        className="modal-card continents-modal-card w-full max-w-lg bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl"
      >
        <div className="modal-header px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm sm:text-base truncate">
            <Globe className="w-5 h-5 text-amber-400 shrink-0" />
            <span className="truncate">Bonus Continenti ("Terre Contese")</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi bonus continenti"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="modal-body modal-body-pad thin-scroll p-4">
          <div className="continents-grid flex flex-col gap-2">
            {CONTINENTS.map((cont) => {
              const terrs = TERRITORIES.filter((t) => t.continent === cont.id);
              const owners = new Set(terrs.map((t) => game.territories[t.id]?.ownerId));
              const soleOwnerId = owners.size === 1 ? [...owners][0] : null;
              const soleOwner = soleOwnerId
                ? game.players.find((p) => p.id === soleOwnerId)
                : undefined;

              const myOwnedInCont = game.myPlayerId
                ? terrs.filter((t) => game.territories[t.id]?.ownerId === game.myPlayerId).length
                : 0;

              return (
                <div
                  key={cont.id}
                  className="continents-item px-3.5 py-2.5 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-2 min-w-0"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="continents-bonus-badge w-9 h-8 rounded-xl font-extrabold text-sm text-slate-950 flex items-center justify-center shrink-0"
                      style={{ backgroundColor: cont.color }}
                    >
                      +{cont.bonus}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-bold text-white truncate">
                        {cont.name}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {cont.expectedTerritories} terr.
                        {game.myPlayerId && ` · Tuoi: ${myOwnedInCont}/${cont.expectedTerritories}`}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {soleOwner ? (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border max-w-[7rem] truncate"
                        style={{
                          backgroundColor: `${PLAYER_COLOR_META[soleOwner.color].hex}25`,
                          borderColor: PLAYER_COLOR_META[soleOwner.color].hex,
                          color: '#ffffff',
                        }}
                      >
                        <Award className="w-3 h-3 shrink-0" />
                        <span className="truncate">{soleOwner.name}</span>
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500">Conteso</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

/* ---------------- 4. LOG AZIONI & STORICO DADI ---------------- */
export const LogModal: React.FC<{
  game: PlayerGameView;
  onClose: () => void;
}> = ({ game, onClose }) => {
  useEscapeToClose(onClose);
  const reversed = [...game.log].reverse();

  return (
    <div
      onClick={onClose}
      className="modal-backdrop z-50 bg-slate-950/75 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Registro Azioni e Dadi"
        className="modal-card w-full max-w-lg bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl"
      >
        <div className="modal-header px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm sm:text-base truncate">
            <ScrollText className="w-5 h-5 text-amber-400 shrink-0" />
            <span className="truncate">Registro Azioni & Dadi</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi registro azioni"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="modal-body modal-body-pad thin-scroll p-4 space-y-2">
          {reversed.map((entry) => {
            const p = entry.playerId
              ? game.players.find((pl) => pl.id === entry.playerId)
              : undefined;
            const dotColor = p ? PLAYER_COLOR_META[p.color].hex : '#94a3b8';

            return (
              <div
                key={entry.id}
                className="px-3 py-2 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-200 flex items-start gap-2.5"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full mt-1 shrink-0"
                  style={{ backgroundColor: dotColor }}
                />
                <div className="flex-1">{entry.message}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ---------------- 5. MODALE FINE PARTITA (OBIETTIVI RIVELATI) ---------------- */
export const GameOverModal: React.FC<{
  game: PlayerGameView;
  isHost: boolean;
  onBackToLobby: () => void;
  onInspectMap: () => void;
}> = ({ game, isHost, onBackToLobby, onInspectMap }) => {
  useEscapeToClose(onInspectMap);

  const winner = game.players.find((p) => p.id === game.winnerId);
  const winMeta = winner ? PLAYER_COLOR_META[winner.color] : PLAYER_COLOR_META.yellow;

  return (
    <div
      onClick={onInspectMap}
      className="modal-backdrop z-50 bg-slate-950/80 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Riepilogo Vittoria"
        className="modal-card w-full max-w-xl bg-slate-900 border-2 border-amber-400/70 rounded-3xl shadow-2xl"
      >
        <div className="modal-header gameover-hero relative p-5 text-center bg-gradient-to-b from-amber-500/20 to-transparent border-b border-slate-800">
          <button
            type="button"
            onClick={onInspectMap}
            aria-label="Chiudi riepilogo e osserva mappa"
            className="modal-close-btn absolute top-2.5 right-2.5 rounded-xl hover:bg-slate-800/80 text-slate-300 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
          <Trophy className="gameover-trophy-icon w-10 h-10 text-amber-400 mx-auto mb-1.5" />
          <div className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
            Vittoria!
          </div>
          <h2 className="gameover-title font-display text-3xl text-white mt-0.5">
            {winner?.name ?? 'Vincitore'}{' '}
            <span style={{ color: winMeta.ring }}>({winMeta.name})</span>
          </h2>
          {winner?.revealedObjective && (
            <p className="text-xs text-slate-300 mt-1 max-w-md mx-auto">
              “{winner.revealedObjective.description}”
            </p>
          )}
        </div>

        <div className="modal-body modal-body-pad thin-scroll p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
            Obiettivi Segreti Rivelati
          </div>
          {game.players.map((p) => {
            const meta = PLAYER_COLOR_META[p.color];
            const isWin = p.id === game.winnerId;
            return (
              <div
                key={p.id}
                className={`p-3 rounded-2xl border ${
                  isWin
                    ? 'bg-amber-500/10 border-amber-400/50'
                    : 'bg-slate-950/70 border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold text-white mb-1">
                  <span className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: meta.hex }}
                    />
                    {p.name} {isWin && '🏆'} {p.eliminated && '(Eliminato)'}
                  </span>
                  <span className="text-slate-400 font-normal">
                    {p.territoryCount} terr. · {p.totalArmies} armate
                  </span>
                </div>
                <div className="text-[11px] text-slate-300">
                  {p.revealedObjective?.description ?? '—'}
                </div>
              </div>
            );
          })}
        </div>

        <div className="modal-footer px-5 py-3 bg-slate-950/80 border-t border-slate-800 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onInspectMap}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
          >
            Osserva Mappa
          </button>
          {isHost && (
            <button
              type="button"
              onClick={onBackToLobby}
              className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-xs font-extrabold text-slate-950"
            >
              Torna alla Lobby (Rivincita)
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
