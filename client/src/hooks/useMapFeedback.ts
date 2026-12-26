import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PLAYER_COLOR_META,
  TERRITORIES,
  type GameEvent,
  type GamePhase,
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
  eventsPacket: GameEventsPacket | null;
}

const POSITIVE_AGGREGATION_MS = 1450;
const NEGATIVE_AGGREGATION_MS = 1950;
const ATTACK_ARROW_DURATION_MS = 1550;
const IMPACT_PULSE_MS = 700;
const CONQUEST_PULSE_MS = 1150;

/** Calcola la luminanza relativa di un colore #RRGGBB per scegliere testo scuro (#111827) o bianco (#FFFFFF) */
function getContrastTextHex(hex: string): string {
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
  eventsPacket,
}: UseMapFeedbackOptions) {
  const [bubbles, setBubbles] = useState<Partial<Record<TerritoryId, TerritoryDeltaBubble>>>({});
  const [pulses, setPulses] = useState<Partial<Record<TerritoryId, TerritoryPulseEffect>>>({});
  const [activeArrows, setActiveArrows] = useState<ActiveAttackArrow[]>([]);

  const seqRef = useRef(1);
  const bubbleTimersRef = useRef<Map<TerritoryId, ReturnType<typeof setTimeout>>>(new Map());
  const pulseTimersRef = useRef<Map<TerritoryId, ReturnType<typeof setTimeout>>>(new Map());
  const arrowTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const prevTerritoriesRef = useRef<Record<TerritoryId, TerritoryState> | null>(null);
  const prevPhaseRef = useRef<GamePhase>(phase);
  const prevFortifyUsedRef = useRef<boolean>(fortifyUsedThisTurn);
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
      }
    }
  }, [eventsPacket, playerColorById, pushArrow, pushBubble, pushPulse]);

  // 2. Rileva variazioni di armate su game.territories (rinforzi, spostamento strategico, avanzata post-conquista)
  useEffect(() => {
    const prevTerrs = prevTerritoriesRef.current;
    const prevPhase = prevPhaseRef.current;
    const prevFortifyUsed = prevFortifyUsedRef.current;

    prevTerritoriesRef.current = territories;
    prevPhaseRef.current = phase;
    prevFortifyUsedRef.current = fortifyUsedThisTurn;

    if (!prevTerrs) return;

    const isFortifyMove =
      (prevPhase === 'FORTIFY' || phase === 'FORTIFY') &&
      fortifyUsedThisTurn &&
      !prevFortifyUsed;
    const isInitialUndo = prevPhase === 'INITIAL_PLACEMENT' && phase === 'INITIAL_PLACEMENT';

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
        if (before.armies === 0) {
          pushPulse(tid, 'conquest');
        }
      } else if (diff < 0) {
        // Evita doppio conteggio delle perdite già emesse via DICE_ROLLED
        const absLoss = -diff;
        const credit = recentCombatLossCreditRef.current[tid] ?? 0;
        const remaining = Math.max(0, absLoss - credit);
        recentCombatLossCreditRef.current[tid] = Math.max(0, credit - absLoss);

        // Mostra -N sulla partenza per spostamento strategico (FORTIFY) o UNDO_INITIAL col colore di chi sposta
        if (remaining > 0 && (isFortifyMove || isInitialUndo)) {
          const actor = after.ownerId || currentTurnPlayerId;
          pushBubble(tid, -remaining, actor, 1150);
        }
      }
    }

    // Azzera eventuali crediti residui dopo aver sincronizzato il diff
    recentCombatLossCreditRef.current = {};
  }, [territories, currentTurnPlayerId, phase, fortifyUsedThisTurn, pushBubble, pushPulse]);

  // Pulizia timer all'unmount
  useEffect(() => {
    return () => {
      for (const t of bubbleTimersRef.current.values()) clearTimeout(t);
      for (const t of pulseTimersRef.current.values()) clearTimeout(t);
      for (const t of arrowTimersRef.current.values()) clearTimeout(t);
    };
  }, []);

  return {
    bubbles,
    pulses,
    activeArrows,
  };
}
