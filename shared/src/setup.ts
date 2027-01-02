import { ALL_CARDS, shuffleArray } from './cards.js';
import { ALL_TERRITORY_IDS, type TerritoryId } from './map/territories.js';
import { OBJECTIVES, WORLD_DOMINATION_OBJECTIVE } from './objectives.js';
import {
  DEFAULT_GAME_SETTINGS,
  type BotDifficulty,
  type GameMode,
  type GameSettings,
  type GameState,
  type PlayerColor,
  type PlayerState,
  type RandomIntFn,
  type TerritoryState,
} from './types.js';

export interface SetupPlayerInput {
  id: string;
  name: string;
  color: PlayerColor;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  connected?: boolean;
  autoMaxDefense?: boolean;
}

/**
 * Armate iniziali per giocatore (formula italiana RisiKo! 50 - 5*n):
 * 2 (duel 1v1)->40, 3->35, 4->30, 5->25, 6->20
 */
export function getInitialArmiesCount(
  playerCount: number,
  gameMode: GameMode = playerCount === 2 ? 'duel' : 'classic'
): number {
  if (gameMode === 'duel') {
    if (playerCount !== 2) {
      throw new Error(
        `Numero di giocatori non valido per 1 vs 1 (${playerCount}): richiesti esattamente 2 giocatori.`
      );
    }
    return 40;
  }
  switch (playerCount) {
    case 3:
      return 35;
    case 4:
      return 30;
    case 5:
      return 25;
    case 6:
      return 20;
    default:
      throw new Error(`Numero di giocatori non valido (${playerCount}): richiesti da 3 a 6 giocatori.`);
  }
}

export interface CreateGameOptions {
  settings?: Partial<GameSettings>;
  shuffleTurnOrder?: boolean;
  nowMs?: number;
}

/**
 * Inizializza una nuova partita di RisiKo! (regole italiane):
 * - 3..6 giocatori con colori distinti
 * - Assegna 1 Obiettivo Segreto casuale tra i 14 classici italiani a ciascun giocatore
 * - Distribuisce casualmente i 42 territori (escludendo i 2 Jolly) con 1 armata ciascuno
 * - Calcola la riserva residua da piazzare a turno (3 armate per volta in INITIAL_PLACEMENT)
 * - Mescola tutte le 44 carte (42 territori + 2 Jolly) per formare il Mazzo Atlante
 */
export function createInitialGameState(
  playersInput: readonly SetupPlayerInput[],
  rng: RandomIntFn,
  options: CreateGameOptions = {}
): GameState {
  const nowMs = options.nowMs ?? Date.now();
  const settings: GameSettings = {
    ...DEFAULT_GAME_SETTINGS,
    ...options.settings,
  };
  const isDuel = settings.gameMode === 'duel';

  if (isDuel) {
    if (playersInput.length !== 2) {
      throw new Error('La modalità 1 vs 1 richiede esattamente 2 giocatori.');
    }
  } else if (playersInput.length < 3 || playersInput.length > 6) {
    throw new Error('Una partita di RisiKo! classica richiede da 3 a 6 giocatori.');
  }

  const usedColors = new Set<PlayerColor>();
  const usedIds = new Set<string>();
  for (const p of playersInput) {
    if (usedIds.has(p.id)) throw new Error(`ID giocatore duplicato: ${p.id}`);
    if (usedColors.has(p.color)) throw new Error(`Colore giocatore duplicato: ${p.color}`);
    usedIds.add(p.id);
    usedColors.add(p.color);
  }

  const orderedPlayers =
    options.shuffleTurnOrder === false ? [...playersInput] : shuffleArray(playersInput, rng);
  const turnOrder = orderedPlayers.map((p) => p.id);

  // In modalità 'duel' non si pescano obiettivi segreti: entrambi hanno WORLD_DOMINATION (42 territori)
  const shuffledObjectives = isDuel ? [] : shuffleArray(OBJECTIVES, rng);
  const initialTotalArmies = getInitialArmiesCount(playersInput.length, settings.gameMode);

  // Distribuisci casualmente i 42 territori a rotazione
  const shuffledTerritories = shuffleArray(ALL_TERRITORY_IDS, rng);
  const territories = {} as Record<TerritoryId, TerritoryState>;
  const territoryCountsByPlayer: Record<string, number> = {};
  for (const pid of turnOrder) {
    territoryCountsByPlayer[pid] = 0;
  }

  shuffledTerritories.forEach((tid, index) => {
    const ownerId = turnOrder[index % turnOrder.length];
    territories[tid] = {
      ownerId,
      armies: 1,
    };
    territoryCountsByPlayer[ownerId]++;
  });

  const players: Record<string, PlayerState> = {};
  orderedPlayers.forEach((p, idx) => {
    const assignedCount = territoryCountsByPlayer[p.id];
    players[p.id] = {
      id: p.id,
      name: p.name,
      color: p.color,
      isBot: p.isBot,
      botDifficulty: p.isBot ? (p.botDifficulty ?? 'medium') : undefined,
      connected: p.connected ?? true,
      autoMaxDefense: p.autoMaxDefense ?? true,
      eliminated: false,
      objectiveId: isDuel ? WORLD_DOMINATION_OBJECTIVE.id : shuffledObjectives[idx].id,
      hand: [],
      reserveArmies: initialTotalArmies - assignedCount,
      initialPlacementDone: false,
    };
  });

  // Mazzo Atlante completo: 42 territori + 2 Jolly
  const deck = shuffleArray(
    ALL_CARDS.map((c) => c.id),
    rng
  );

  return {
    phase: 'INITIAL_PLACEMENT',
    settings,
    turnNumber: 0,
    turnOrder,
    currentTurnPlayerId: turnOrder[0],
    players,
    territories,
    deck,
    discardPile: [],
    initialPlacedThisSlice: 0,
    conqueredThisTurn: false,
    fortifyUsedThisTurn: false,
    pendingDefense: null,
    pendingConquest: null,
    lastDiceRoll: null,
    winnerId: null,
    nextEventId: 2,
    log: [
      {
        id: 1,
        timestamp: nowMs,
        type: 'setup',
        message: `${
          isDuel ? 'Duello 1 vs 1 — Conquista del Mondo avviato' : `Partita avviata con ${playersInput.length} giocatori`
        } (${initialTotalArmies} armate iniziali a testa${isDuel ? ', 21 territori ciascuno' : ''}). Piazzamento iniziale: ${
          settings.initialPlacementMode === 'simultaneous'
            ? 'simultaneo (tutti insieme)'
            : 'a turni (3 armate per turno)'
        }.`,
      },
    ],
  };
}
