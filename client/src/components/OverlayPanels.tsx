import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  Eye,
  EyeOff,
  Globe,
  Layers,
  ScrollText,
  Settings,
  Shield,
  SkipForward,
  Sparkles,
  Swords,
  Target,
  Trash2,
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
import type { TablePreferences } from '../lib/tablePrefs';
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

  const isDuel =
    game.settings.gameMode === 'duel' || game.myObjective?.kind === 'WORLD_DOMINATION';
  const myPlayer = game.players.find((p) => p.id === game.myPlayerId);
  const opponentPlayer = isDuel
    ? game.players.find((p) => p.id !== game.myPlayerId)
    : undefined;
  const myTerritoryCount = myPlayer?.territoryCount ?? 0;
  const totalTerritories = TERRITORIES.length;
  const progressPct = Math.min(100, Math.round((myTerritoryCount / totalTerritories) * 100));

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
        aria-label={isDuel ? 'Conquista del Mondo' : 'Il tuo Obiettivo Segreto'}
        className="modal-card w-full max-w-md bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl"
      >
        {/* Intestazione sempre visibile */}
        <div className="modal-header px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm sm:text-base truncate">
            {isDuel ? (
              <Globe className="w-5 h-5 text-purple-400 shrink-0" />
            ) : (
              <Target className="w-5 h-5 text-amber-400 shrink-0" />
            )}
            <span className="truncate">
              {isDuel ? 'Conquista del Mondo' : 'Il tuo Obiettivo Segreto'}
            </span>
            {isDuel && (
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-purple-500/20 text-purple-300 border border-purple-400/40 shrink-0">
                1v1
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi obiettivo"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo scrollabile */}
        {isDuel ? (
          <>
            <div className="modal-body modal-body-pad p-5 space-y-4">
              <div className="p-4 rounded-2xl bg-slate-950 border border-purple-500/30 text-center space-y-2">
                <div className="text-sm sm:text-base font-extrabold text-white">
                  Conquista del Mondo
                </div>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  Possiedi tutti i 42 territori (elimina l&apos;avversario)
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-200">
                    Territori: <span className="text-amber-400 text-sm">{myTerritoryCount} / {totalTerritories}</span>
                  </span>
                  <span className="font-mono text-slate-400">{progressPct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-purple-500 to-amber-400 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                {opponentPlayer && (
                  <div className="pt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      Avversario ({opponentPlayer.name}):{' '}
                      <b className="text-slate-200">
                        {opponentPlayer.territoryCount} / {totalTerritories}
                      </b>
                    </span>
                    <span>
                      Armate: <b className="text-slate-200">{myPlayer?.totalArmies ?? 0}</b> vs{' '}
                      <b className="text-slate-200">{opponentPlayer.totalArmies}</b>
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="modal-footer px-5 py-3 bg-slate-950/70 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 transition"
              >
                Chiudi
              </button>
            </div>
          </>
        ) : (
          <>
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
          </>
        )}
      </div>
    </div>
  );
};

/* ---------------- 2. PANNELLO CARTE & SCAMBIO TRIS ---------------- */
export const CardsModal: React.FC<{
  game: PlayerGameView;
  onTradeTris: (cardIds: [string, string, string]) => void;
  onDiscardCard?: (cardId: string) => void;
  onSkipTris?: () => void;
  onClose: () => void;
}> = ({ game, onTradeTris, onDiscardCard, onSkipTris, onClose }) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmDiscardCard, setConfirmDiscardCard] = useState<{
    id: string;
    name: string;
  } | null>(null);

  useEscapeToClose(() => {
    if (confirmDiscardCard) {
      setConfirmDiscardCard(null);
    } else {
      onClose();
    }
  });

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
  const myPlayer = game.players.find((p) => p.id === game.myPlayerId);
  const canDiscardNow = Boolean(canTradeNow && game.settings.allowDiscardCards && onDiscardCard);
  const canSkipTrisNow = Boolean(
    canTradeNow &&
      (myPlayer?.reserveArmies ?? 0) === 0 &&
      game.myHand.length < 5 &&
      validCombinations.length > 0 &&
      onSkipTris
  );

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
                const isJoker = card.territoryId === null;
                const ownerId = card.territoryId
                  ? game.territories[card.territoryId]?.ownerId
                  : undefined;
                const ownerPlayer = ownerId
                  ? game.players.find((p) => p.id === ownerId)
                  : undefined;
                const ownerMeta = ownerPlayer ? PLAYER_COLOR_META[ownerPlayer.color] : undefined;
                const isOwned = Boolean(card.territoryId && ownedSet.has(card.territoryId));

                return (
                  <div
                    key={card.id}
                    onClick={() => toggleCard(card.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleCard(card.id);
                      }
                    }}
                    style={
                      isJoker
                        ? undefined
                        : ownerMeta
                          ? {
                              borderColor: isSelected ? '#fbbf24' : ownerMeta.hex,
                              backgroundColor: isSelected
                                ? 'rgba(245, 158, 11, 0.16)'
                                : `${ownerMeta.hex}1c`,
                            }
                          : undefined
                    }
                    className={`relative p-2.5 rounded-2xl border-2 text-left transition flex flex-col justify-between cursor-pointer ${
                      isJoker
                        ? isSelected
                          ? 'bg-amber-500/20 border-amber-300 ring-2 ring-amber-400/60 -translate-y-0.5'
                          : 'bg-amber-500/10 border-amber-400/60 hover:border-amber-300'
                        : isSelected
                          ? 'ring-2 ring-amber-400/60 -translate-y-0.5'
                          : 'bg-slate-950/80 border-slate-700 hover:brightness-110'
                    }`}
                  >
                    {/* Badge +2 ben visibile se il territorio è attualmente tuo */}
                    {isOwned && (
                      <span
                        title="Possiedi questo territorio: +2 armate bonus nel Tris"
                        className="absolute -top-2 -right-1.5 z-10 px-2 py-0.5 rounded-full bg-emerald-400 text-slate-950 text-[11px] font-extrabold shadow-md border border-emerald-200"
                      >
                        +2
                      </span>
                    )}

                    <TerritorySilhouette
                      territoryId={card.territoryId}
                      symbol={card.symbol}
                      ownerColorHex={ownerMeta?.mapFill ?? ownerMeta?.hex}
                      className="w-full h-20 sm:h-24 mb-2"
                    />
                    <div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-xs text-white truncate">{card.name}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1">
                        <span className="text-[10px] text-slate-300 truncate">
                          {SYMBOL_NAMES_IT[card.symbol]}
                        </span>
                        <CardSymbolIcon symbol={card.symbol} className="w-5 h-5 shrink-0" />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-1 min-h-[20px]">
                        {isJoker ? (
                          <span className="text-[10px] font-bold text-amber-300">★ Jolly</span>
                        ) : ownerPlayer && ownerMeta ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-200 min-w-0 truncate">
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
                              style={{ backgroundColor: ownerMeta.hex }}
                            />
                            <span className="truncate">
                              {isOwned ? 'Tuo' : ownerPlayer.name}
                            </span>
                          </span>
                        ) : (
                          <span />
                        )}
                        {canDiscardNow && (
                          <button
                            type="button"
                            title="Scarta questa carta negli scarti"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDiscardCard({ id: card.id, name: card.name });
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-[10px] font-bold transition shrink-0"
                          >
                            <Trash2 className="w-3 h-3" /> Scarta
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Conferma esplicita prima di scartare una carta */}
        {confirmDiscardCard && (
          <div className="shrink-0 px-4 py-2.5 bg-rose-950/90 border-t border-rose-500/50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-rose-100">
              Sei sicuro di voler scartare <b>{confirmDiscardCard.name}</b>? Finirà nel mazzo
              scarti.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDiscardCard(null)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold text-xs"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => {
                  const cid = confirmDiscardCard.id;
                  setSelectedIds((prev) => prev.filter((id) => id !== cid));
                  setConfirmDiscardCard(null);
                  onDiscardCard?.(cid);
                }}
                className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-xs"
              >
                Conferma Scarto
              </button>
            </div>
          </div>
        )}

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

          <div className="flex items-center gap-2 shrink-0">
            {canSkipTrisNow && (
              <button
                type="button"
                onClick={onSkipTris}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 font-bold text-xs transition"
              >
                <SkipForward className="w-3.5 h-3.5" /> Salta Tris → Attacca
              </button>
            )}
            <button
              type="button"
              disabled={!canTradeNow || !currentEval?.valid}
              onClick={() => {
                if (selectedIds.length === 3 && currentEval?.valid) {
                  onTradeTris(selectedIds as [string, string, string]);
                  setSelectedIds([]);
                }
              }}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-35 text-slate-950 font-extrabold text-xs transition"
            >
              {canTradeNow ? 'Scambia Tris' : 'Scambiabile in fase Rinforzo'}
            </button>
          </div>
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
  const isDuel = game.settings.gameMode === 'duel';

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
            {isDuel ? 'Vittoria — Conquista del Mondo!' : 'Vittoria!'}
          </div>
          <h2 className="gameover-title font-display text-3xl text-white mt-0.5">
            {winner?.name ?? 'Vincitore'}{' '}
            <span style={{ color: winMeta.ring }}>({winMeta.name})</span>
          </h2>
          {isDuel ? (
            <p className="text-xs font-semibold text-amber-200 mt-1 max-w-md mx-auto">
              42/42 territori conquistati — Dominio totale sul planisfero!
            </p>
          ) : (
            winner?.revealedObjective && (
              <p className="text-xs text-slate-300 mt-1 max-w-md mx-auto">
                “{winner.revealedObjective.description}”
              </p>
            )
          )}
        </div>

        <div className="modal-body modal-body-pad thin-scroll p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
            {isDuel ? 'Riepilogo Finale 1 vs 1' : 'Obiettivi Segreti Rivelati'}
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
                    {isDuel ? `${p.territoryCount}/42 territori` : `${p.territoryCount} terr.`} ·{' '}
                    {p.totalArmies} armate
                  </span>
                </div>
                <div className="text-[11px] text-slate-300">
                  {isDuel
                    ? isWin
                      ? '42/42 territori conquistati — Conquista del Mondo completata!'
                      : 'Eliminato dal duello 1 vs 1.'
                    : (p.revealedObjective?.description ?? '—')}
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

/* ---------------- 6. IMPOSTAZIONI PERSONALI TAVOLO (LOCALSTORAGE) ---------------- */
export const TableSettingsModal: React.FC<{
  prefs: TablePreferences;
  mutedForThisMatch: boolean;
  onUpdatePrefs: (patch: Partial<TablePreferences>) => void;
  onResetMatchMute: () => void;
  onClose: () => void;
}> = ({ prefs, mutedForThisMatch, onUpdatePrefs, onResetMatchMute, onClose }) => {
  useEscapeToClose(onClose);

  const effectiveBannerOn = prefs.diceBannerEnabled && !mutedForThisMatch;

  return (
    <div onClick={onClose} className="modal-backdrop z-50 bg-slate-950/75 backdrop-blur-sm">
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Impostazioni Tavolo"
        className="modal-card w-full max-w-md bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl"
      >
        <div className="modal-header px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm sm:text-base truncate">
            <Settings className="w-5 h-5 text-amber-400 shrink-0" />
            <span className="truncate">Impostazioni Tavolo</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi impostazioni"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="modal-body modal-body-pad thin-scroll p-4 space-y-3">
          {/* Toggle Banner battaglia / dadi */}
          <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-white">Banner battaglia / dadi</div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {mutedForThisMatch
                  ? 'Disattivato per questa partita. Riattivalo qui quando vuoi.'
                  : effectiveBannerOn
                    ? 'Attivo: mostra il riepilogo dei lanci dadi.'
                    : 'Spento: nessun banner sui lanci dadi, solo aggiornamenti sulla mappa.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (effectiveBannerOn) {
                  onUpdatePrefs({ diceBannerEnabled: false });
                } else {
                  onResetMatchMute();
                  onUpdatePrefs({ diceBannerEnabled: true });
                }
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border shrink-0 transition ${
                effectiveBannerOn
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              {effectiveBannerOn ? 'ON' : 'OFF'}
            </button>
          </div>

          {/* Stile banner: Compatto (default) vs Esteso */}
          <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-white">Stile banner dadi</div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Compatto lascia libera la mappa; Esteso apre il popup 3D classico.
              </p>
            </div>
            <div className="flex rounded-xl bg-slate-900 p-0.5 border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => onUpdatePrefs({ diceBannerStyle: 'compact' })}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                  prefs.diceBannerStyle === 'compact'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Compatto
              </button>
              <button
                type="button"
                onClick={() => onUpdatePrefs({ diceBannerStyle: 'full' })}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                  prefs.diceBannerStyle === 'full'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Esteso
              </button>
            </div>
          </div>

          {/* Toggle combattimenti avversari */}
          <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-white">Banner combattimenti avversari</div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Se OFF, non appare alcun banner quando combattono altri giocatori/bot.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdatePrefs({
                  showOpponentCombatBanner: !prefs.showOpponentCombatBanner,
                })
              }
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border shrink-0 transition ${
                prefs.showOpponentCombatBanner
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              {prefs.showOpponentCombatBanner ? 'ON' : 'OFF'}
            </button>
          </div>

          {/* Toggle skin personalizzate altrui */}
          <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-white">Mostra skin personalizzate altrui</div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Se OFF, i territori degli altri giocatori usano i colori piatti classici.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdatePrefs({
                  showOpponentSkins: !prefs.showOpponentSkins,
                })
              }
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border shrink-0 transition ${
                prefs.showOpponentSkins
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              {prefs.showOpponentSkins ? 'ON' : 'OFF'}
            </button>
          </div>

          {/* Toggle percentuali di attacco */}
          <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-white">Mostra percentuali di attacco</div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Calcolo esatto (regole italiane 3 dadi difesa) per singolo lancio e conquista Blitz.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdatePrefs({
                  showAttackOdds: !prefs.showAttackOdds,
                })
              }
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border shrink-0 transition ${
                prefs.showAttackOdds
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              {prefs.showAttackOdds ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="px-3 py-2 rounded-xl bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-200 flex items-start gap-2">
            <Shield className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              Il popup interattivo per scegliere i dadi di difesa (quando Difesa Auto è disattivo)
              compare sempre se vieni attaccato.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ---------------- 7. CONFERMA SALTO TRIS DISPONIBILE ---------------- */
export const SkipTrisConfirmModal: React.FC<{
  onOpenCards: () => void;
  onConfirmAttack: () => void;
  onClose: () => void;
}> = ({ onOpenCards, onConfirmAttack, onClose }) => {
  useEscapeToClose(onClose);

  return (
    <div onClick={onClose} className="modal-backdrop z-50 bg-slate-950/75 backdrop-blur-sm">
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Tris di carte disponibile"
        className="modal-card w-full max-w-sm bg-slate-900 border-2 border-amber-400/70 rounded-3xl shadow-2xl"
      >
        <div className="modal-header px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-amber-300 text-sm">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>Tris disponibile!</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi avviso tris"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="modal-body modal-body-pad p-4 text-xs sm:text-sm text-slate-200 leading-relaxed">
          Hai un tris di carte disponibile! Vuoi passare all&apos;Attacco senza giocarlo?
        </div>

        <div className="modal-footer px-4 py-3 bg-slate-950/80 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onOpenCards}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs transition"
          >
            <Layers className="w-3.5 h-3.5" /> Apri Carte
          </button>
          <button
            type="button"
            onClick={onConfirmAttack}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs transition"
          >
            <Swords className="w-3.5 h-3.5" /> Passa ad Attacco
          </button>
        </div>
      </div>
    </div>
  );
};
