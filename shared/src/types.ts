import type { ContinentId } from './map/continents.js';
import type { CardSymbol, TerritoryId } from './map/territories.js';

export type PlayerColor = 'red' | 'black' | 'blue' | 'yellow' | 'green' | 'purple';

export interface PlayerColorMeta {
  id: PlayerColor;
  name: string;
  namePlural: string;
  hex: string;
  mapFill: string;
  badgeBg: string;
  badgeText: string;
  ring: string;
}

export const PLAYER_COLORS: readonly PlayerColor[] = [
  'red',
  'black',
  'blue',
  'yellow',
  'green',
  'purple',
] as const;

export const PLAYER_COLOR_META: Record<PlayerColor, PlayerColorMeta> = {
  red: {
    id: 'red',
    name: 'Rosso',
    namePlural: 'ROSSE',
    hex: '#dc2626',
    mapFill: '#e04848',
    badgeBg: '#b91c1c',
    badgeText: '#ffffff',
    ring: '#fca5a5',
  },
  black: {
    id: 'black',
    name: 'Nero',
    namePlural: 'NERE',
    hex: '#1e293b',
    mapFill: '#334155',
    badgeBg: '#0f172a',
    badgeText: '#f8fafc',
    ring: '#94a3b8',
  },
  blue: {
    id: 'blue',
    name: 'Blu',
    namePlural: 'BLU',
    hex: '#2563eb',
    mapFill: '#3b82f6',
    badgeBg: '#1d4ed8',
    badgeText: '#ffffff',
    ring: '#93c5fd',
  },
  yellow: {
    id: 'yellow',
    name: 'Giallo',
    namePlural: 'GIALLE',
    hex: '#eab308',
    mapFill: '#facc15',
    badgeBg: '#eab308',
    badgeText: '#0f172a',
    ring: '#fef08a',
  },
  green: {
    id: 'green',
    name: 'Verde',
    namePlural: 'VERDI',
    hex: '#16a34a',
    mapFill: '#22c55e',
    badgeBg: '#15803d',
    badgeText: '#ffffff',
    ring: '#86efac',
  },
  purple: {
    id: 'purple',
    name: 'Viola',
    namePlural: 'VIOLA',
    hex: '#9333ea',
    mapFill: '#a855f7',
    badgeBg: '#7e22ce',
    badgeText: '#ffffff',
    ring: '#d8b4fe',
  },
};

export type DeckCardSymbol = CardSymbol | 'joker';

export interface CardDef {
  id: string;
  symbol: DeckCardSymbol;
  territoryId: TerritoryId | null;
  name: string;
}

export type ObjectiveKind =
  | 'continents'
  | 'territories_24'
  | 'territories_18_min2'
  | 'destroy_color';

export interface ObjectiveDef {
  id: string;
  description: string;
  kind: ObjectiveKind;
  requiredContinents?: readonly ContinentId[];
  requiresExtraContinent?: boolean;
  targetColor?: PlayerColor;
}

export type InitialPlacementMode = 'turns' | 'simultaneous';

export interface GameSettings {
  /** false = classico italiano floor(n/3) senza minimo 3; true = minimo 3 armate */
  minThreeReinforcement: boolean;
  /** 'turns' = 3 armate per turno (default); 'simultaneous' = tutti insieme contemporaneamente */
  initialPlacementMode: InitialPlacementMode;
}

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  minThreeReinforcement: false,
  initialPlacementMode: 'turns',
};

export type GamePhase =
  | 'INITIAL_PLACEMENT'
  | 'REINFORCE'
  | 'ATTACK'
  | 'DEFENSE_CHOICE'
  | 'CONQUEST_MOVE'
  | 'FORTIFY'
  | 'GAME_OVER';

export interface PlayerState {
  id: string;
  name: string;
  color: PlayerColor;
  isBot: boolean;
  connected: boolean;
  /** Default true: tira automaticamente il massimo dei dadi consentito in difesa */
  autoMaxDefense: boolean;
  eliminated: boolean;
  eliminatedBy?: string;
  objectiveId: string;
  hand: string[];
  reserveArmies: number;
  /** Usato nel piazzamento iniziale simultaneo per indicare che il giocatore ha confermato */
  initialPlacementDone: boolean;
}

export interface TerritoryState {
  ownerId: string;
  armies: number;
}

export interface PendingDefense {
  from: TerritoryId;
  to: TerritoryId;
  attackerId: string;
  defenderId: string;
  attackerDice: 1 | 2 | 3;
  maxDefenderDice: 2 | 3;
  blitzRequested: boolean;
  /** Timestamp epoch ms entro cui il difensore deve scegliere (15s) */
  deadlineMs: number;
}

export interface PendingConquest {
  from: TerritoryId;
  to: TerritoryId;
  minArmies: number;
  maxArmies: number;
}

export interface DiceRollRecord {
  id: number;
  from: TerritoryId;
  to: TerritoryId;
  attackerId: string;
  defenderId: string;
  attackerRolls: number[];
  defenderRolls: number[];
  attackerLosses: number;
  defenderLosses: number;
  conquered: boolean;
  timestamp: number;
}

export interface GameLogEntry {
  id: number;
  timestamp: number;
  type:
    | 'setup'
    | 'turn'
    | 'reinforce'
    | 'tris'
    | 'attack'
    | 'conquest'
    | 'elimination'
    | 'card'
    | 'fortify'
    | 'victory';
  message: string;
  playerId?: string;
  dice?: {
    attackerRolls: number[];
    defenderRolls: number[];
    attackerLosses: number;
    defenderLosses: number;
  };
}

export interface GameState {
  phase: GamePhase;
  settings: GameSettings;
  turnNumber: number;
  turnOrder: string[];
  currentTurnPlayerId: string;
  players: Record<string, PlayerState>;
  territories: Record<TerritoryId, TerritoryState>;
  deck: string[];
  discardPile: string[];
  /** Quante armate ha piazzato il giocatore corrente nel giro attuale di setup (0..2) */
  initialPlacedThisSlice: number;
  /** Se il giocatore di turno ha conquistato almeno 1 territorio in questo turno */
  conqueredThisTurn: boolean;
  /** Se lo spostamento strategico (max 1 per turno) è già stato effettuato */
  fortifyUsedThisTurn: boolean;
  pendingDefense: PendingDefense | null;
  pendingConquest: PendingConquest | null;
  lastDiceRoll: DiceRollRecord | null;
  winnerId: string | null;
  nextEventId: number;
  log: GameLogEntry[];
}

export type GameAction =
  | { type: 'PLACE_INITIAL'; territory: TerritoryId; count: number }
  | { type: 'UNDO_INITIAL'; territory: TerritoryId; count: number }
  | { type: 'CONFIRM_INITIAL_PLACEMENT' }
  | { type: 'TRADE_CARDS'; cardIds: [string, string, string] }
  | { type: 'PLACE_REINFORCEMENT'; territory: TerritoryId; count: number }
  | { type: 'END_REINFORCE' }
  | { type: 'ATTACK'; from: TerritoryId; to: TerritoryId; dice: 1 | 2 | 3; blitz?: boolean }
  | { type: 'DEFEND_DICE'; dice: 1 | 2 | 3; enableAutoMax?: boolean; isTimeout?: boolean }
  | { type: 'MOVE_AFTER_CONQUEST'; count: number }
  | { type: 'END_ATTACK' }
  | { type: 'FORTIFY'; from: TerritoryId; to: TerritoryId; count: number }
  | { type: 'SKIP_FORTIFY' }
  | { type: 'END_TURN' }
  | { type: 'SET_AUTO_MAX_DEFENSE'; autoMaxDefense: boolean };

export type GameEvent =
  | {
      type: 'DICE_ROLLED';
      roll: DiceRollRecord;
    }
  | {
      type: 'DEFENSE_REQUESTED';
      pendingDefense: PendingDefense;
    }
  | {
      type: 'CONQUERED';
      from: TerritoryId;
      to: TerritoryId;
      attackerId: string;
      defenderId: string;
      autoMovedArmies?: number;
    }
  | {
      type: 'ELIMINATED';
      eliminatedId: string;
      byId: string;
      inheritedCardsCount: number;
    }
  | {
      type: 'TRIS_TRADED';
      playerId: string;
      cardIds: [string, string, string];
      baseArmies: number;
      territoryBonusArmies: number;
      totalArmies: number;
    }
  | {
      type: 'CARD_DRAWN';
      playerId: string;
      cardId: string;
    }
  | {
      type: 'TURN_STARTED';
      playerId: string;
      turnNumber: number;
      reinforcements: number;
    }
  | {
      type: 'GAME_WON';
      winnerId: string;
      objectiveId: string;
    };

/** Random integer generator: returns integer in [min, max] inclusive */
export type RandomIntFn = (min: number, max: number) => number;
