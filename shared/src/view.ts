import { CARD_BY_ID } from './cards.js';
import type { TerritoryId } from './map/territories.js';
import { OBJECTIVE_BY_ID, isDestroyObjectiveFallback } from './objectives.js';
import type {
  BotDifficulty,
  CardDef,
  DiceRollRecord,
  GameLogEntry,
  GamePhase,
  GameSettings,
  GameState,
  ObjectiveDef,
  PendingConquest,
  PendingDefense,
  PlayerColor,
  TerritoryState,
} from './types.js';

export interface PublicPlayerView {
  id: string;
  name: string;
  color: PlayerColor;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  connected: boolean;
  autoMaxDefense: boolean;
  eliminated: boolean;
  eliminatedBy?: string;
  cardCount: number;
  reserveArmies: number;
  initialPlacementDone: boolean;
  territoryCount: number;
  totalArmies: number;
  /** Rivelato solo a fine partita (GAME_OVER) */
  revealedObjective?: ObjectiveDef;
}

export interface PlayerGameView {
  myPlayerId: string | null;
  phase: GamePhase;
  settings: GameSettings;
  turnNumber: number;
  turnOrder: string[];
  currentTurnPlayerId: string;
  players: PublicPlayerView[];
  territories: Record<TerritoryId, TerritoryState>;
  deckCount: number;
  discardCount: number;
  myHand: CardDef[];
  myObjective: ObjectiveDef | null;
  myObjectiveIsFallback24: boolean;
  initialPlacedThisSlice: number;
  conqueredThisTurn: boolean;
  fortifyUsedThisTurn: boolean;
  pendingDefense: PendingDefense | null;
  pendingConquest: PendingConquest | null;
  lastDiceRoll: DiceRollRecord | null;
  winnerId: string | null;
  log: GameLogEntry[];
}

/**
 * Filtra lo stato autoritativo del server per un singolo spettatore/giocatore,
 * nascondendo il mazzo, le carte in mano agli avversari e gli obiettivi segreti altrui.
 */
export function createPlayerView(state: GameState, viewerId: string | null): PlayerGameView {
  const territoryCountByPlayer: Record<string, number> = {};
  const totalArmiesByPlayer: Record<string, number> = {};

  for (const pid of state.turnOrder) {
    territoryCountByPlayer[pid] = 0;
    totalArmiesByPlayer[pid] = 0;
  }

  for (const terr of Object.values(state.territories)) {
    territoryCountByPlayer[terr.ownerId] = (territoryCountByPlayer[terr.ownerId] ?? 0) + 1;
    totalArmiesByPlayer[terr.ownerId] = (totalArmiesByPlayer[terr.ownerId] ?? 0) + terr.armies;
  }

  const isGameOver = state.phase === 'GAME_OVER';

  const players: PublicPlayerView[] = state.turnOrder.map((pid) => {
    const p = state.players[pid];
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      isBot: p.isBot,
      botDifficulty: p.botDifficulty,
      connected: p.connected,
      autoMaxDefense: p.autoMaxDefense,
      eliminated: p.eliminated,
      eliminatedBy: p.eliminatedBy,
      cardCount: p.hand.length,
      reserveArmies: p.reserveArmies,
      initialPlacementDone: p.initialPlacementDone,
      territoryCount: territoryCountByPlayer[pid] ?? 0,
      totalArmies: totalArmiesByPlayer[pid] ?? 0,
      revealedObjective: isGameOver ? OBJECTIVE_BY_ID[p.objectiveId] : undefined,
    };
  });

  const me = viewerId ? state.players[viewerId] : undefined;
  const myHand: CardDef[] = me
    ? me.hand.map((cid) => CARD_BY_ID[cid]).filter((c): c is CardDef => Boolean(c))
    : [];
  const myObjective = me ? (OBJECTIVE_BY_ID[me.objectiveId] ?? null) : null;
  const myObjectiveIsFallback24 =
    me && viewerId ? isDestroyObjectiveFallback(state, viewerId) : false;

  return {
    myPlayerId: viewerId,
    phase: state.phase,
    settings: state.settings,
    turnNumber: state.turnNumber,
    turnOrder: state.turnOrder,
    currentTurnPlayerId: state.currentTurnPlayerId,
    players,
    territories: state.territories,
    deckCount: state.deck.length,
    discardCount: state.discardPile.length,
    myHand,
    myObjective,
    myObjectiveIsFallback24,
    initialPlacedThisSlice: state.initialPlacedThisSlice,
    conqueredThisTurn: state.conqueredThisTurn,
    fortifyUsedThisTurn: state.fortifyUsedThisTurn,
    pendingDefense: state.pendingDefense,
    pendingConquest: state.pendingConquest,
    lastDiceRoll: state.lastDiceRoll,
    winnerId: state.winnerId,
    log: state.log,
  };
}
