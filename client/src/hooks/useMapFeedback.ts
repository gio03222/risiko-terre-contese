import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ADJACENCY,
  PLAYER_COLOR_META,
  TERRITORIES,
  type GameEvent,
  type GamePhase,
  type PendingConquest,
  type PlayerColor,
  type TerritoryId,
  type TerritoryState,
} from '@risiko/shared';

export interface TerritoryDeltaBubble {
  territoryId: TerritoryId;
  /** Positivo (+X) o negativo (-X) */
  delta: number;
  /** ID del giocatore che compie l'azione (per accumulo coerente in raffica) */
  actorId: string;
  /** Colore di sfondo del bollino (colore armata dell'attore) */
  bgHex: string;
  /** Colore del testo ad alto contrasto (#111827 su sfondi chiari es. Giallo, #FFFFFF altrimenti) */
  textHex: string;
  /** Incrementato ad ogni somma/raffica per riavviare pulitamente il fade CSS */
  seq: number;
  /** Durata totale in ms (usata per allineare l'animazione CSS) */
  durationMs: number;
}

export interface TerritoryPulseEffect {
  territoryId: TerritoryId;
  kind: 'impact' | 'conquest';
  seq: number;
}

export interface ActiveAttackArrow {
  id: string;
  from: TerritoryId;
  to: TerritoryId;
  colorHex: string;
  isWrap: boolean;
  seq: number;
}

export interface ActiveMoveArrow {
  id: string;
  from: TerritoryId;
  to: TerritoryId;
  count: number;
  colorHex: string;
  textHex: string;
  isWrap: boolean;
  seq: number;
}

export interface GameEventsPacket {
  seq: number;
  events: GameEvent[];
}

interface UseMapFeedbackOptions {
  territories: Record<TerritoryId, TerritoryState>;
  playerColorById: Record<string, PlayerColor>;
  currentTurnPlayerId: string;
  phase: GamePhase;
  fortifyUsedThisTurn: boolean;
  pendingConquest: PendingConquest | null;
  eventsPacket: GameEventsPacket | null;
}

const POSITIVE_AGGREGATION_MS = 1450;
const NEGATIVE_AGGREGATION_MS = 1950;
const ATTACK_ARROW_DURATION_MS = 1550;
const MOVE_ARROW_DURATION_MS = 1850;
const IMPACT_PULSE_MS = 700;
const CONQUEST_PULSE_MS = 1150;

/** Calcola la luminanza relativa di un colore #RRGGBB per scegliere testo scuro (#111827) o bianco (#FFFFFF) */
export function getContrastTextHex(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#FFFFFF';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.52 ? '#111827' : '#FFFFFF';
}

function resolveActorColors(
  actorId: string,
  playerColorById: Record<string, PlayerColor>
): { bgHex: string; textHex: string } {
  const color = playerColorById[actorId];
  const bgHex = color ? PLAYER_COLOR_META[color].hex : '#111827';
  return {
    bgHex,
    textHex: getContrastTextHex(bgHex),
  };
}

function isPacificWrap(from: TerritoryId, to: TerritoryId): boolean {
  return (
    (from === 'alaska' && to === 'kamchatka') ||
    (from === 'kamchatka' && to === 'alaska')
  );
}

/**
 * Gestisce i feedback visivi non invasivi direttamente sulla mappa SVG:
 * - Bollini circolari scuri +X (rinforzi, spostamenti, conquiste) con somma entro ~1,5 s
 * - Bollini circolari scuri -X (perdite combattimento / partenza spostamento) con accumulo raffica entro ~2 s
 * - Impulsi impatto/conquista sul badge del territorio
 * - Frecce curve di attacco attive (~1,55 s) anche con banner dadi spento
 */
export function useMapFeedback({
  territories,
  playerColorById,
  currentTurnPlayerId,
  phase,
  fortifyUsedThisTurn,
  pendingConquest,
  eventsPacket,
}: UseMapFeedbackOptions) {
  const [bubbles, setBubbles] = useState<Partial<Record<TerritoryId, TerritoryDeltaBubble>>>({});
  const [pulses, setPulses] = useState<Partial<Record<TerritoryId, TerritoryPulseEffect>>>({});
  const [activeArrows, setActiveArrows] = useState<ActiveAttackArrow[]>([]);
  const [activeMoveArrows, setActiveMoveArrows] = useState<ActiveMoveArrow[]>([]);

  const seqRef = useRef(1);
  const bubbleTimersRef = useRef<Map<TerritoryId, ReturnType<typeof setTimeout>>>(new Map());
  const pulseTimersRef = useRef<Map<TerritoryId, ReturnType<typeof setTimeout>>>(new Map());
  const arrowTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const moveArrowTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const prevTerritoriesRef = useRef<Record<TerritoryId, TerritoryState> | null>(null);
  const prevPhaseRef = useRef<GamePhase>(phase);
  const prevFortifyUsedRef = useRef<boolean>(fortifyUsedThisTurn);
  const prevPendingConquestRef = useRef<PendingConquest | null>(pendingConquest);
  const lastEventsSeqRef = useRef<number>(0);

  // Tiene traccia delle perdite già contabilizzate via DICE_ROLLED nell'ultimo packet per evitare doppi conteggi
  const recentCombatLossCreditRef = useRef<Partial<Record<TerritoryId, number>>>({});

  const pushBubble = useCallback(
    (territoryId: TerritoryId, delta: number, actorId: string, durationMs: number) => {
      if (delta === 0) return;

      const existingTimer = bubbleTimersRef.current.get(territoryId);
      if (existingTimer) clearTimeout(existingTimer);

      const { bgHex, textHex } = resolveActorColors(actorId, playerColorById);
      const nextSeq = seqRef.current++;

      setBubbles((prev) => {
        const current = prev[territoryId];
        // Somma nello stesso bollino SOLO se segno, attore e colore coincidono nella finestra di raffica
        const canAggregate =
          current &&
          Math.sign(current.delta) === Math.sign(delta) &&
          current.actorId === actorId &&
          current.bgHex === bgHex;
        const nextDelta = canAggregate ? current.delta + delta : delta;
        return {
          ...prev,
          [territoryId]: {
            territoryId,
            delta: nextDelta,
            actorId,
            bgHex,
            textHex,
            seq: nextSeq,
            durationMs,
          },
        };
      });

      const timer = setTimeout(() => {
        bubbleTimersRef.current.delete(territoryId);
        setBubbles((prev) => {
          if (!prev[territoryId] || prev[territoryId]?.seq !== nextSeq) return prev;
          const copy = { ...prev };
          delete copy[territoryId];
          return copy;
        });
      }, durationMs);
      bubbleTimersRef.current.set(territoryId, timer);
    },
    [playerColorById]
  );

  const pushPulse = useCallback((territoryId: TerritoryId, kind: 'impact' | 'conquest') => {
    const existingTimer = pulseTimersRef.current.get(territoryId);
    if (existingTimer) clearTimeout(existingTimer);

    const nextSeq = seqRef.current++;
    const durationMs = kind === 'conquest' ? CONQUEST_PULSE_MS : IMPACT_PULSE_MS;
    setPulses((prev) => ({
      ...prev,
      [territoryId]: { territoryId, kind, seq: nextSeq },
    }));

    const timer = setTimeout(() => {
      pulseTimersRef.current.delete(territoryId);
      setPulses((prev) => {
        if (!prev[territoryId] || prev[territoryId]?.seq !== nextSeq) return prev;
        const copy = { ...prev };
        delete copy[territoryId];
        return copy;
      });
    }, durationMs);
    pulseTimersRef.current.set(territoryId, timer);
  }, []);

  const pushArrow = useCallback((from: TerritoryId, to: TerritoryId, colorHex: string) => {
    const id = `${from}->${to}`;
    const existingTimer = arrowTimersRef.current.get(id);
    if (existingTimer) clearTimeout(existingTimer);

    const nextSeq = seqRef.current++;
    const entry: ActiveAttackArrow = {
      id,
      from,
      to,
      colorHex,
      isWrap: isPacificWrap(from, to),
      seq: nextSeq,
    };

    setActiveArrows((prev) => [...prev.filter((a) => a.id !== id), entry]);

    const timer = setTimeout(() => {
      arrowTimersRef.current.delete(id);
      setActiveArrows((prev) => prev.filter((a) => !(a.id === id && a.seq === nextSeq)));
    }, ATTACK_ARROW_DURATION_MS);
    arrowTimersRef.current.set(id, timer);
  }, []);

  const pushMoveArrow = useCallback(
    (from: TerritoryId, to: TerritoryId, count: number, actorId: string) => {
      if (count <= 0) return;
      const id = `move:${from}->${to}`;
      const existingTimer = moveArrowTimersRef.current.get(id);
      if (existingTimer) clearTimeout(existingTimer);

      const { bgHex, textHex } = resolveActorColors(actorId, playerColorById);
      const nextSeq = seqRef.current++;
      const entry: ActiveMoveArrow = {
        id,
        from,
        to,
        count,
        colorHex: bgHex,
        textHex,
        isWrap: isPacificWrap(from, to),
        seq: nextSeq,
      };

      setActiveMoveArrows((prev) => [...prev.filter((a) => a.id !== id), entry]);

      const timer = setTimeout(() => {
        moveArrowTimersRef.current.delete(id);
        setActiveMoveArrows((prev) => prev.filter((a) => !(a.id === id && a.seq === nextSeq)));
      }, MOVE_ARROW_DURATION_MS);
      moveArrowTimersRef.current.set(id, timer);
    },
    [playerColorById]
  );

  // 1. Processa eventi di combattimento e conquista (indipendentemente dallo stato del banner dadi!)
  useEffect(() => {
    if (!eventsPacket || eventsPacket.seq <= lastEventsSeqRef.current) return;
    lastEventsSeqRef.current = eventsPacket.seq;

    for (const ev of eventsPacket.events) {
      if (ev.type === 'DICE_ROLLED') {
        const { roll } = ev;
        const attackerColor = playerColorById[roll.attackerId];
        const colorHex = attackerColor ? PLAYER_COLOR_META[attackerColor].hex : '#f59e0b';

        pushArrow(roll.from, roll.to, colorHex);
        pushPulse(roll.to, roll.conquered ? 'conquest' : 'impact');

        if (roll.attackerLosses > 0) {
          pushBubble(roll.from, -roll.attackerLosses, roll.attackerId, NEGATIVE_AGGREGATION_MS);
          recentCombatLossCreditRef.current[roll.from] =
            (recentCombatLossCreditRef.current[roll.from] ?? 0) + roll.attackerLosses;
        }
        if (roll.defenderLosses > 0) {
          // Colore dell'attaccante anche sul bollino perdite del difensore
          pushBubble(roll.to, -roll.defenderLosses, roll.attackerId, NEGATIVE_AGGREGATION_MS);
          recentCombatLossCreditRef.current[roll.to] =
            (recentCombatLossCreditRef.current[roll.to] ?? 0) + roll.defenderLosses;
        }
      } else if (ev.type === 'CONQUERED') {
        pushPulse(ev.to, 'conquest');
        if (ev.autoMovedArmies && ev.autoMovedArmies > 0) {
          pushMoveArrow(ev.from, ev.to, ev.autoMovedArmies, ev.attackerId);
        }
      }
    }
  }, [eventsPacket, playerColorById, pushArrow, pushMoveArrow, pushBubble, pushPulse]);

  // 2. Rileva variazioni di armate su game.territories (rinforzi, spostamento strategico, avanzata post-conquista)
  useEffect(() => {
    const prevTerrs = prevTerritoriesRef.current;
    const prevPhase = prevPhaseRef.current;
    const prevFortifyUsed = prevFortifyUsedRef.current;
    const prevPending = prevPendingConquestRef.current;

    prevTerritoriesRef.current = territories;
    prevPhaseRef.current = phase;
    prevFortifyUsedRef.current = fortifyUsedThisTurn;
    prevPendingConquestRef.current = pendingConquest;

    if (!prevTerrs) return;

    const isFortifyMove =
      (prevPhase === 'FORTIFY' || phase === 'FORTIFY') &&
      fortifyUsedThisTurn &&
      !prevFortifyUsed;
    const isInitialUndo = prevPhase === 'INITIAL_PLACEMENT' && phase === 'INITIAL_PLACEMENT';

    // Traccia eventuali variazioni negative/positive nette per identificare spostamenti strategici (FORTIFY)
    const netDecreases: Array<{ tid: TerritoryId; amount: number; ownerId: string }> = [];
    const netIncreases: Array<{ tid: TerritoryId; amount: number; ownerId: string }> = [];

    for (const t of TERRITORIES) {
      const tid = t.id;
      const before = prevTerrs[tid];
      const after = territories[tid];
      if (!before || !after) continue;

      const ownerChanged = before.ownerId !== after.ownerId;
      if (ownerChanged) {
        // Territorio conquistato: colore dell'attaccante (nuovo proprietario after.ownerId)
        const actor = after.ownerId || currentTurnPlayerId;
        pushPulse(tid, 'conquest');
        if (after.armies > 0) {
          pushBubble(tid, after.armies, actor, POSITIVE_AGGREGATION_MS);
        }
        continue;
      }

      const diff = after.armies - before.armies;
      if (diff > 0) {
        // Rinforzo, piazzamento iniziale, arrivo spostamento strategico o armate entrate post-conquista
        const actor = after.ownerId || currentTurnPlayerId;
        pushBubble(tid, diff, actor, POSITIVE_AGGREGATION_MS);
        netIncreases.push({ tid, amount: diff, ownerId: after.ownerId });
        if (before.armies === 0) {
          pushPulse(tid, 'conquest');
        }
      } else if (diff < 0) {
        // Evita doppio conteggio delle perdite già emesse via DICE_ROLLED
        const absLoss = -diff;
        const credit = recentCombatLossCreditRef.current[tid] ?? 0;
        const remaining = Math.max(0, absLoss - credit);
        recentCombatLossCreditRef.current[tid] = Math.max(0, credit - absLoss);

        if (remaining > 0) {
          netDecreases.push({ tid, amount: remaining, ownerId: after.ownerId });
          // Mostra -N sulla partenza per spostamento strategico (FORTIFY) o UNDO_INITIAL col colore di chi sposta
          if (isFortifyMove || isInitialUndo) {
            const actor = after.ownerId || currentTurnPlayerId;
            pushBubble(tid, -remaining, actor, 1150);
          }
        }
      }
    }

    // Caso A: Completamento MOVE_AFTER_CONQUEST (umano o bot) rilevato da prevPendingConquest
    if (
      prevPending &&
      (!pendingConquest ||
        pendingConquest.from !== prevPending.from ||
        pendingConquest.to !== prevPending.to)
    ) {
      const beforeTo = prevTerrs[prevPending.to];
      const afterTo = territories[prevPending.to];
      if (beforeTo && afterTo && beforeTo.armies === 0 && afterTo.armies > 0) {
        const actor = afterTo.ownerId || currentTurnPlayerId;
        pushMoveArrow(prevPending.from, prevPending.to, afterTo.armies, actor);
      }
    }

    // Caso B: Spostamento strategico FORTIFY (umano o bot, inclusi casi rapidi)
    if (isFortifyMove || (prevPhase === 'FORTIFY' && netDecreases.length === 1 && netIncreases.length === 1)) {
      for (const dec of netDecreases) {
        const matchInc = netIncreases.find(
          (inc) =>
            inc.ownerId === dec.ownerId &&
            inc.amount === dec.amount &&
            ADJACENCY[dec.tid].includes(inc.tid)
        );
        if (matchInc) {
          pushMoveArrow(dec.tid, matchInc.tid, dec.amount, dec.ownerId || currentTurnPlayerId);
          // Se era un bot veloce che ha fatto FORTIFY + END_TURN nello stesso tick, mostra anche -N sulla partenza
          if (!isFortifyMove) {
            pushBubble(dec.tid, -dec.amount, dec.ownerId || currentTurnPlayerId, 1150);
          }
          break;
        }
      }
    }

    // Azzera eventuali crediti residui dopo aver sincronizzato il diff
    recentCombatLossCreditRef.current = {};
  }, [
    territories,
    currentTurnPlayerId,
    phase,
    fortifyUsedThisTurn,
    pendingConquest,
    pushBubble,
    pushPulse,
    pushMoveArrow,
  ]);

  // Pulizia timer all'unmount
  useEffect(() => {
    return () => {
      for (const t of bubbleTimersRef.current.values()) clearTimeout(t);
      for (const t of pulseTimersRef.current.values()) clearTimeout(t);
      for (const t of arrowTimersRef.current.values()) clearTimeout(t);
      for (const t of moveArrowTimersRef.current.values()) clearTimeout(t);
    };
  }, []);

  return {
    bubbles,
    pulses,
    activeArrows,
    activeMoveArrows,
  };
}
