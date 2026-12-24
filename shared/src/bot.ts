import { findValidTrisCombinations } from './cards.js';
import { maxAttackerDice } from './combat.js';
import { ADJACENCY } from './map/adjacency.js';
import { CONTINENTS, type ContinentId } from './map/continents.js';
import { TERRITORIES, TERRITORY_BY_ID, type TerritoryId } from './map/territories.js';
import { OBJECTIVE_BY_ID, getPlayerOwnedTerritories } from './objectives.js';
import type { GameAction, GameState } from './types.js';

function countAdjacentEnemies(state: GameState, territoryId: TerritoryId, playerId: string): number {
  let count = 0;
  for (const n of ADJACENCY[territoryId]) {
    if (state.territories[n].ownerId !== playerId) {
      count++;
    }
  }
  return count;
}

function continentShare(state: GameState, continentId: ContinentId, playerId: string): number {
  const inCont = TERRITORIES.filter((t) => t.continent === continentId);
  const owned = inCont.filter((t) => state.territories[t.id].ownerId === playerId).length;
  return owned / inCont.length;
}

function pickBestReinforceTerritory(state: GameState, botId: string): TerritoryId {
  const owned = getPlayerOwnedTerritories(state.territories, botId);
  const obj = OBJECTIVE_BY_ID[state.players[botId].objectiveId];

  let bestId = owned[0];
  let bestScore = -Infinity;

  for (const tid of owned) {
    const enemyNeighbors = ADJACENCY[tid].filter((n) => state.territories[n].ownerId !== botId);
    if (enemyNeighbors.length === 0) continue; // ignora territori interni se ci sono frontiere

    const cont = TERRITORY_BY_ID[tid].continent;
    let score = continentShare(state, cont, botId) * 10;

    if (obj?.requiredContinents?.includes(cont)) {
      score += 8;
    }
    if (obj?.kind === 'territories_18_min2' && state.territories[tid].armies === 1) {
      score += 12;
    }

    const weakestEnemy = Math.min(...enemyNeighbors.map((n) => state.territories[n].armies));
    score += Math.max(0, 6 - weakestEnemy);
    // Evita di accumulare tutto su un solo territorio già enorme
    score -= state.territories[tid].armies * 0.15;

    if (score > bestScore) {
      bestScore = score;
      bestId = tid;
    }
  }

  return bestId;
}

/**
 * Calcola la prossima azione per un giocatore controllato dall'IA base.
 * Ritorna `null` se non spetta a `botId` agire in questo momento.
 */
export function chooseBotAction(state: GameState, botId: string): GameAction | null {
  if (state.phase === 'GAME_OVER') return null;

  // Caso difesa pendente (es. bot subentrato a umano disconnesso durante DEFENSE_CHOICE)
  if (state.phase === 'DEFENSE_CHOICE') {
    if (state.pendingDefense?.defenderId === botId) {
      return {
        type: 'DEFEND_DICE',
        dice: state.pendingDefense.maxDefenderDice,
      };
    }
    return null;
  }

  // Caso piazzamento iniziale SIMULTANEO: tutti i bot piazzano senza aspettare currentTurnPlayerId
  if (
    state.phase === 'INITIAL_PLACEMENT' &&
    state.settings.initialPlacementMode === 'simultaneous'
  ) {
    const bot = state.players[botId];
    if (!bot || bot.eliminated || bot.initialPlacementDone) return null;
    if (bot.reserveArmies > 0) {
      const count = Math.min(4, bot.reserveArmies);
      const target = pickBestReinforceTerritory(state, botId);
      return { type: 'PLACE_INITIAL', territory: target, count };
    }
    return { type: 'CONFIRM_INITIAL_PLACEMENT' };
  }

  if (state.currentTurnPlayerId !== botId) return null;
  const bot = state.players[botId];
  if (!bot || bot.eliminated) return null;

  switch (state.phase) {
    case 'INITIAL_PLACEMENT': {
      const count = Math.min(3 - state.initialPlacedThisSlice, bot.reserveArmies);
      if (count <= 0) return null;
      const target = pickBestReinforceTerritory(state, botId);
      return { type: 'PLACE_INITIAL', territory: target, count };
    }

    case 'REINFORCE': {
      const owned = getPlayerOwnedTerritories(state.territories, botId);
      const trisList = findValidTrisCombinations(bot.hand, new Set(owned));
      if (trisList.length > 0 && (bot.hand.length >= 5 || trisList[0].evaluation.totalArmies >= 6)) {
        return { type: 'TRADE_CARDS', cardIds: trisList[0].cardIds };
      }

      if (bot.reserveArmies > 0) {
        const target = pickBestReinforceTerritory(state, botId);
        // Piazza a blocchi fino a 5 per rendere visibile ma rapido il turno del bot
        const count = Math.min(bot.reserveArmies, Math.max(1, Math.ceil(bot.reserveArmies / 2)));
        return { type: 'PLACE_REINFORCEMENT', territory: target, count };
      }

      return { type: 'END_REINFORCE' };
    }

    case 'ATTACK': {
      const owned = getPlayerOwnedTerritories(state.territories, botId);
      const obj = OBJECTIVE_BY_ID[bot.objectiveId];

      let bestAttack: { from: TerritoryId; to: TerritoryId; score: number } | null = null;

      for (const from of owned) {
        const fromArmies = state.territories[from].armies;
        if (fromArmies < 3) continue; // attacca solo con almeno 3 armate (2 dadi)

        // Se l'obiettivo è 18 territori con >= 2 armate, evita di svuotare sotto 3 se non conveniente
        for (const to of ADJACENCY[from]) {
          const toState = state.territories[to];
          if (toState.ownerId === botId) continue;

          const diff = fromArmies - toState.armies;
          // Soglia base di vantaggio per attaccare
          const wantCardBoost = !state.conqueredThisTurn ? 1 : 0;
          if (diff + wantCardBoost < 2 && !(fromArmies >= 5 && toState.armies <= 2)) {
            continue;
          }

          let score = diff * 3;
          const toCont = TERRITORY_BY_ID[to].continent;
          score += continentShare(state, toCont, botId) * 8;

          if (obj?.requiredContinents?.includes(toCont)) {
            score += 6;
          }
          const defender = state.players[toState.ownerId];
          if (obj?.kind === 'destroy_color' && obj.targetColor === defender.color) {
            score += 12;
          }
          // Bonus se è l'ultimo territorio di un giocatore (eredita carte!)
          const defTerrCount = getPlayerOwnedTerritories(state.territories, defender.id).length;
          if (defTerrCount === 1) {
            score += 20 + defender.hand.length * 4;
          }

          if (!bestAttack || score > bestAttack.score) {
            bestAttack = { from, to, score };
          }
        }
      }

      if (bestAttack) {
        const dice = maxAttackerDice(state.territories[bestAttack.from].armies) as 1 | 2 | 3;
        return {
          type: 'ATTACK',
          from: bestAttack.from,
          to: bestAttack.to,
          dice,
          blitz: false,
        };
      }

      return { type: 'END_ATTACK' };
    }

    case 'CONQUEST_MOVE': {
      const pc = state.pendingConquest;
      if (!pc) return null;
      const obj = OBJECTIVE_BY_ID[bot.objectiveId];
      const fromEnemies = countAdjacentEnemies(state, pc.from, botId);
      const toEnemies = countAdjacentEnemies(state, pc.to, botId);

      let count = pc.maxArmies;
      if (obj?.kind === 'territories_18_min2') {
        // Cerca di lasciare almeno 2 armate su `from` se possibile
        const totalOnFrom = state.territories[pc.from].armies;
        if (totalOnFrom - pc.minArmies >= 2 && pc.minArmies >= 2) {
          count = Math.min(pc.maxArmies, totalOnFrom - 2);
        }
      } else if (fromEnemies > 0 && toEnemies > 0) {
        count = Math.max(pc.minArmies, Math.floor((pc.minArmies + pc.maxArmies) / 2));
      } else if (fromEnemies > 0 && toEnemies === 0) {
        count = pc.minArmies;
      }

      count = Math.max(pc.minArmies, Math.min(pc.maxArmies, count));
      return { type: 'MOVE_AFTER_CONQUEST', count };
    }

    case 'FORTIFY': {
      if (state.fortifyUsedThisTurn) {
        return { type: 'END_TURN' };
      }

      const owned = getPlayerOwnedTerritories(state.territories, botId);
      let bestMove: { from: TerritoryId; to: TerritoryId; count: number; score: number } | null =
        null;

      for (const from of owned) {
        const armies = state.territories[from].armies;
        if (armies < 3) continue;
        const fromEnemies = countAdjacentEnemies(state, from, botId);
        if (fromEnemies > 0) continue; // sposta solo da retrovie sicure

        for (const to of ADJACENCY[from]) {
          if (state.territories[to].ownerId !== botId) continue;
          const toEnemies = countAdjacentEnemies(state, to, botId);
          if (toEnemies === 0) continue;

          const count = armies - 1;
          const score = count * 2 + toEnemies;
          if (!bestMove || score > bestMove.score) {
            bestMove = { from, to, count, score };
          }
        }
      }

      if (bestMove) {
        return {
          type: 'FORTIFY',
          from: bestMove.from,
          to: bestMove.to,
          count: bestMove.count,
        };
      }

      return { type: 'SKIP_FORTIFY' };
    }
  }
}

/** Esporta una costante per evitare import inutilizzati di CONTINENTS se esteso in futuro */
export const BOT_SUPPORTED_CONTINENTS = CONTINENTS.length;
