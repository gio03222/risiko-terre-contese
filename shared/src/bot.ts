import { CARD_BY_ID, findValidTrisCombinations, type TrisEvaluation } from './cards.js';
import { maxAttackerDice, maxDefenderDice } from './combat.js';
import { ADJACENCY } from './map/adjacency.js';
import { CONTINENT_BY_ID, CONTINENTS, type ContinentId } from './map/continents.js';
import { TERRITORIES, TERRITORY_BY_ID, type TerritoryId } from './map/territories.js';
import {
  OBJECTIVE_BY_ID,
  getPlayerOwnedTerritories,
  isDestroyObjectiveFallback,
} from './objectives.js';
import { calculateBlitzOdds, getSingleRollOdds } from './odds.js';
import type {
  BotDifficulty,
  GameAction,
  GameState,
  RandomIntFn,
  TerritoryState,
} from './types.js';
import { createPlayerView, type PlayerGameView, type PublicPlayerView } from './view.js';

const TERRITORIES_BY_CONTINENT: Record<ContinentId, TerritoryId[]> = (() => {
  const map = {} as Record<ContinentId, TerritoryId[]>;
  for (const c of CONTINENTS) {
    map[c.id] = [];
  }
  for (const t of TERRITORIES) {
    map[t.continent].push(t.id);
  }
  return map;
})();

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/** Generatore pseudo-casuale deterministico derivato dallo stato corrente se non viene iniettato un RNG esterno */
function makeStateSeededRng(state: GameState, botId: string): RandomIntFn {
  const bot = state.players[botId];
  let seed =
    (Math.imul(state.nextEventId + 1, 2654435761) ^
      Math.imul(state.turnNumber + 7, 40503) ^
      Math.imul((bot?.reserveArmies ?? 0) + 13, 65537) ^
      hashString(botId)) >>>
    0;
  if (seed === 0) seed = 123456789;
  return (min: number, max: number) => {
    if (min >= max) return min;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + (seed % (max - min + 1));
  };
}

function clampRng(rng: RandomIntFn): RandomIntFn {
  return (min: number, max: number) => {
    if (min >= max) return min;
    const val = rng(min, max);
    return Math.max(min, Math.min(max, Math.trunc(val)));
  };
}

function countAdjacentEnemies(
  state: GameState,
  territoryId: TerritoryId,
  playerId: string
): number {
  let count = 0;
  for (const n of ADJACENCY[territoryId]) {
    if (state.territories[n].ownerId !== playerId) {
      count++;
    }
  }
  return count;
}

function sumAdjacentEnemyArmies(
  state: GameState,
  territoryId: TerritoryId,
  playerId: string
): number {
  let sum = 0;
  for (const n of ADJACENCY[territoryId]) {
    if (state.territories[n].ownerId !== playerId) {
      sum += state.territories[n].armies;
    }
  }
  return sum;
}

function continentShare(state: GameState, continentId: ContinentId, playerId: string): number {
  const inCont = TERRITORIES_BY_CONTINENT[continentId];
  const owned = inCont.filter((tid) => state.territories[tid].ownerId === playerId).length;
  return owned / inCont.length;
}

/** Individua i continenti interamente posseduti da un singolo avversario (bonus attivo da spezzare!) */
function getEnemyControlledContinents(
  state: GameState,
  botId: string
): Map<ContinentId, string> {
  const map = new Map<ContinentId, string>();
  for (const c of CONTINENTS) {
    const tids = TERRITORIES_BY_CONTINENT[c.id];
    const firstOwner = state.territories[tids[0]]?.ownerId;
    if (!firstOwner || firstOwner === botId) continue;
    if (tids.every((tid) => state.territories[tid].ownerId === firstOwner)) {
      map.set(c.id, firstOwner);
    }
  }
  return map;
}

/** Individua i continenti in cui a un singolo avversario manca 1 solo territorio per il controllo totale */
function getEnemyNearCompleteContinents(
  state: GameState,
  botId: string
): Set<ContinentId> {
  const set = new Set<ContinentId>();
  for (const c of CONTINENTS) {
    const tids = TERRITORIES_BY_CONTINENT[c.id];
    const counts = new Map<string, number>();
    for (const tid of tids) {
      const owner = state.territories[tid].ownerId;
      if (owner === botId) continue;
      counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
    for (const cnt of counts.values()) {
      if (cnt >= tids.length - 1) {
        set.add(c.id);
      }
    }
  }
  return set;
}

/* ============================================================================
 * 1. LIVELLO FACILE ('easy')
 * - Piazzamento semi-casuale (non pianifica continenti né obiettivi)
 * - Attacchi anche con basso/nullo vantaggio (es. parità o -1)
 * - Spostamento post-conquista e strategico casuali
 * ============================================================================ */

function pickEasyReinforceTerritory(
  state: GameState,
  botId: string,
  rng: RandomIntFn
): TerritoryId {
  const owned = getPlayerOwnedTerritories(state.territories, botId);
  const borders = owned.filter((tid) => countAdjacentEnemies(state, tid, botId) > 0);
  // 50% su un territorio qualsiasi (anche interno), 50% su un confine casuale
  if (borders.length > 0 && rng(0, 1) === 1) {
    return borders[rng(0, borders.length - 1)];
  }
  return owned[rng(0, owned.length - 1)];
}

function chooseEasyBotAction(
  state: GameState,
  botId: string,
  rng: RandomIntFn
): GameAction | null {
  const bot = state.players[botId];

  switch (state.phase) {
    case 'INITIAL_PLACEMENT': {
      const maxSlice =
        state.settings.initialPlacementMode === 'simultaneous'
          ? Math.min(3, bot.reserveArmies)
          : Math.min(3 - state.initialPlacedThisSlice, bot.reserveArmies);
      if (maxSlice <= 0) return null;
      const target = pickEasyReinforceTerritory(state, botId, rng);
      const count = rng(1, maxSlice);
      return { type: 'PLACE_INITIAL', territory: target, count };
    }

    case 'REINFORCE': {
      const owned = getPlayerOwnedTerritories(state.territories, botId);
      const trisList = findValidTrisCombinations(bot.hand, new Set(owned));
      // Scambia solo se obbligato (5+ carte) o semi-casualmente senza ottimizzare
      if (trisList.length > 0 && (bot.hand.length >= 5 || rng(0, 2) === 0)) {
        const chosen = trisList[rng(0, trisList.length - 1)];
        return { type: 'TRADE_CARDS', cardIds: chosen.cardIds };
      }

      if (bot.reserveArmies > 0) {
        const target = pickEasyReinforceTerritory(state, botId, rng);
        const count = Math.min(bot.reserveArmies, rng(1, Math.max(1, Math.min(3, bot.reserveArmies))));
        return { type: 'PLACE_REINFORCEMENT', territory: target, count };
      }

      return { type: 'END_REINFORCE' };
    }

    case 'ATTACK': {
      const owned = getPlayerOwnedTerritories(state.territories, botId);
      const candidates: Array<{ from: TerritoryId; to: TerritoryId }> = [];

      for (const from of owned) {
        const fromArmies = state.territories[from].armies;
        if (fromArmies < 2) continue; // attacca anche con sole 2 armate (1 dado)!
        for (const to of ADJACENCY[from]) {
          const toState = state.territories[to];
          if (toState.ownerId === botId) continue;
          // Attacca anche con basso vantaggio o lieve svantaggio (diff >= -1)
          if (fromArmies - toState.armies >= -1) {
            candidates.push({ from, to });
          }
        }
      }

      // Se ha già conquistato in questo turno, ha una probabilità di fermarsi casualmente
      if (candidates.length === 0 || (state.conqueredThisTurn && rng(0, 3) === 0)) {
        return { type: 'END_ATTACK' };
      }

      const pick = candidates[rng(0, candidates.length - 1)];
      const dice = maxAttackerDice(state.territories[pick.from].armies) as 1 | 2 | 3;
      return {
        type: 'ATTACK',
        from: pick.from,
        to: pick.to,
        dice,
        blitz: false,
      };
    }

    case 'CONQUEST_MOVE': {
      const pc = state.pendingConquest;
      if (!pc) return null;
      const count = rng(pc.minArmies, pc.maxArmies);
      return { type: 'MOVE_AFTER_CONQUEST', count };
    }

    case 'FORTIFY': {
      if (state.fortifyUsedThisTurn) {
        return { type: 'END_TURN' };
      }
      const owned = getPlayerOwnedTerritories(state.territories, botId);
      const possibleMoves: Array<{ from: TerritoryId; to: TerritoryId; maxCount: number }> = [];

      for (const from of owned) {
        const armies = state.territories[from].armies;
        if (armies < 2) continue;
        for (const to of ADJACENCY[from]) {
          if (state.territories[to].ownerId === botId) {
            possibleMoves.push({ from, to, maxCount: armies - 1 });
          }
        }
      }

      if (possibleMoves.length === 0 || rng(0, 2) === 0) {
        return { type: 'SKIP_FORTIFY' };
      }

      const chosen = possibleMoves[rng(0, possibleMoves.length - 1)];
      return {
        type: 'FORTIFY',
        from: chosen.from,
        to: chosen.to,
        count: rng(1, chosen.maxCount),
      };
    }

    default:
      return null;
  }
}

/* ============================================================================
 * 2. LIVELLO MEDIO ('medium')
 * - Comportamento equilibrato: difende i confini, completa continenti vicini,
 *   attacca per fare carta con vantaggio sensato, gioca tris convenienti (>=6).
 * ============================================================================ */

function pickMediumReinforceTerritory(state: GameState, botId: string): TerritoryId {
  const owned = getPlayerOwnedTerritories(state.territories, botId);
  let bestId = owned[0];
  let bestScore = -Infinity;

  for (const tid of owned) {
    const enemyNeighbors = ADJACENCY[tid].filter((n) => state.territories[n].ownerId !== botId);
    if (enemyNeighbors.length === 0) continue;

    const cont = TERRITORY_BY_ID[tid].continent;
    let score = continentShare(state, cont, botId) * 10;
    const weakestEnemy = Math.min(...enemyNeighbors.map((n) => state.territories[n].armies));
    score += Math.max(0, 6 - weakestEnemy);
    score -= state.territories[tid].armies * 0.18;

    if (score > bestScore) {
      bestScore = score;
      bestId = tid;
    }
  }

  return bestId;
}

function chooseMediumBotAction(state: GameState, botId: string): GameAction | null {
  const bot = state.players[botId];

  switch (state.phase) {
    case 'INITIAL_PLACEMENT': {
      const count =
        state.settings.initialPlacementMode === 'simultaneous'
          ? Math.min(4, bot.reserveArmies)
          : Math.min(3 - state.initialPlacedThisSlice, bot.reserveArmies);
      if (count <= 0) return null;
      const target = pickMediumReinforceTerritory(state, botId);
      return { type: 'PLACE_INITIAL', territory: target, count };
    }

    case 'REINFORCE': {
      const owned = getPlayerOwnedTerritories(state.territories, botId);
      const trisList = findValidTrisCombinations(bot.hand, new Set(owned));
      if (
        trisList.length > 0 &&
        (bot.hand.length >= 5 || trisList[0].evaluation.totalArmies >= 6)
      ) {
        return { type: 'TRADE_CARDS', cardIds: trisList[0].cardIds };
      }

      if (bot.reserveArmies > 0) {
        const target = pickMediumReinforceTerritory(state, botId);
        const count = Math.min(bot.reserveArmies, Math.max(1, Math.ceil(bot.reserveArmies / 2)));
        return { type: 'PLACE_REINFORCEMENT', territory: target, count };
      }

      return { type: 'END_REINFORCE' };
    }

    case 'ATTACK': {
      const owned = getPlayerOwnedTerritories(state.territories, botId);
      let bestAttack: { from: TerritoryId; to: TerritoryId; score: number } | null = null;

      for (const from of owned) {
        const fromArmies = state.territories[from].armies;
        if (fromArmies < 3) continue;

        for (const to of ADJACENCY[from]) {
          const toState = state.territories[to];
          if (toState.ownerId === botId) continue;

          const diff = fromArmies - toState.armies;
          const wantCardBoost = !state.conqueredThisTurn ? 1 : 0;
          if (diff + wantCardBoost < 2 && !(fromArmies >= 5 && toState.armies <= 2)) {
            continue;
          }

          let score = diff * 3;
          const toCont = TERRITORY_BY_ID[to].continent;
          score += continentShare(state, toCont, botId) * 8;

          const defender = state.players[toState.ownerId];
          const defTerrCount = getPlayerOwnedTerritories(state.territories, defender.id).length;
          if (defTerrCount === 1) {
            score += 18 + defender.hand.length * 3;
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
      const fromEnemies = countAdjacentEnemies(state, pc.from, botId);
      const toEnemies = countAdjacentEnemies(state, pc.to, botId);

      let count = pc.maxArmies;
      if (fromEnemies > 0 && toEnemies > 0) {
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
        if (countAdjacentEnemies(state, from, botId) > 0) continue;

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

    default:
      return null;
  }
}

/* ============================================================================
 * 3. LIVELLO DIFFICILE ('hard')
 * - Punta esplicitamente a completare il proprio continente / obiettivo segreto
 *   e a ROMPERE i continenti controllati dagli avversari
 * - Concentra le truppe sui fronti caldi attivi
 * - Evita attacchi sconvenienti (soglie vantaggio rigorose)
 * - Ottimizza il Tris privilegiando i bonus +2 sui territori posseduti
 * - Sposta truppe dall'interno verso i fronti caldi (BFS multi-hop su rete propria)
 * ============================================================================ */

interface HardStrategicContext {
  owned: TerritoryId[];
  ownedSet: Set<TerritoryId>;
  targetContinents: Set<ContinentId>;
  enemyControlledContinents: Map<ContinentId, string>;
  enemyNearCompleteContinents: Set<ContinentId>;
  destroyTargetPlayerId: string | null;
  is18Min2: boolean;
}

function buildHardContext(state: GameState, botId: string): HardStrategicContext {
  const bot = state.players[botId];
  const owned = getPlayerOwnedTerritories(state.territories, botId);
  const ownedSet = new Set(owned);
  const obj = OBJECTIVE_BY_ID[bot.objectiveId];

  const targetContinents = new Set<ContinentId>();
  if (obj?.kind === 'continents' && obj.requiredContinents) {
    for (const c of obj.requiredContinents) {
      targetContinents.add(c);
    }
    if (obj.requiresExtraContinent) {
      // Sceglie il 3° continente dove ha già la quota migliore e più facile da chiudere
      let bestExtra: ContinentId | null = null;
      let bestExtraScore = -Infinity;
      for (const c of CONTINENTS) {
        if (targetContinents.has(c.id)) continue;
        const share = continentShare(state, c.id, botId);
        const score = share * 20 - c.expectedTerritories;
        if (score > bestExtraScore) {
          bestExtraScore = score;
          bestExtra = c.id;
        }
      }
      if (bestExtra) targetContinents.add(bestExtra);
    }
  } else {
    // Anche con obiettivi non-continente (24 terr, 18x2, distruggi, WORLD_DOMINATION 1v1),
    // punta ai continenti vicini al completamento o col miglior ROI bonus/confini
    let bestRoiCont: ContinentId | null = null;
    let bestRoiScore = -Infinity;
    for (const c of CONTINENTS) {
      const share = continentShare(state, c.id, botId);
      if (share >= 0.5 && share < 1) {
        targetContinents.add(c.id);
      }
      if (share < 1 && obj?.kind === 'WORLD_DOMINATION') {
        const sc = share * 24 + c.bonus * 2.5 - c.expectedTerritories;
        if (sc > bestRoiScore) {
          bestRoiScore = sc;
          bestRoiCont = c.id;
        }
      }
    }
    if (targetContinents.size === 0 && bestRoiCont) {
      targetContinents.add(bestRoiCont);
    }
  }

  let destroyTargetPlayerId: string | null = null;
  if (obj?.kind === 'destroy_color' && obj.targetColor && !isDestroyObjectiveFallback(state, botId)) {
    const targetP = Object.values(state.players).find(
      (p) => p.color === obj.targetColor && !p.eliminated && p.id !== botId
    );
    destroyTargetPlayerId = targetP?.id ?? null;
  }

  return {
    owned,
    ownedSet,
    targetContinents,
    enemyControlledContinents: getEnemyControlledContinents(state, botId),
    enemyNearCompleteContinents: getEnemyNearCompleteContinents(state, botId),
    destroyTargetPlayerId,
    is18Min2: obj?.kind === 'territories_18_min2',
  };
}

/** Calcola l'importanza strategica ("calore") di un territorio di confine posseduto dal bot */
function evaluateHardFrontHeat(
  state: GameState,
  tid: TerritoryId,
  botId: string,
  ctx: HardStrategicContext
): number {
  const enemyNeighbors = ADJACENCY[tid].filter((n) => state.territories[n].ownerId !== botId);
  if (enemyNeighbors.length === 0) return 0;

  let heat = 5;
  const myCont = TERRITORY_BY_ID[tid].continent;

  // Difesa di un continente già interamente controllato dal bot
  if (continentShare(state, myCont, botId) === 1) {
    heat += 14 + CONTINENT_BY_ID[myCont].bonus * 2;
  } else if (ctx.targetContinents.has(myCont)) {
    heat += 12 + continentShare(state, myCont, botId) * 14;
  }

  for (const enemyTid of enemyNeighbors) {
    const enemyState = state.territories[enemyTid];
    const enemyCont = TERRITORY_BY_ID[enemyTid].continent;

    // Priorità massima: confine diretto con un continente controllato al 100% da un avversario (rompere il bonus!)
    if (ctx.enemyControlledContinents.has(enemyCont)) {
      heat += 32 + CONTINENT_BY_ID[enemyCont].bonus * 4;
    } else if (ctx.enemyNearCompleteContinents.has(enemyCont)) {
      heat += 16 + CONTINENT_BY_ID[enemyCont].bonus * 2;
    }

    // Confine verso un territorio mancante del proprio continente obiettivo
    if (ctx.targetContinents.has(enemyCont)) {
      const share = continentShare(state, enemyCont, botId);
      heat += 18 + share * 20;
    }

    // Confine verso il colore bersaglio dell'obiettivo segreto
    if (ctx.destroyTargetPlayerId && enemyState.ownerId === ctx.destroyTargetPlayerId) {
      heat += 24;
    }

    // Opportunità di eliminare un avversario ed ereditarne le carte
    const enemyTerrCount = getPlayerOwnedTerritories(state.territories, enemyState.ownerId).length;
    if (enemyTerrCount <= 2) {
      heat += 22 + state.players[enemyState.ownerId].hand.length * 4;
    }
  }

  return heat;
}

function pickHardReinforceTerritory(state: GameState, botId: string): TerritoryId {
  const ctx = buildHardContext(state, botId);
  let bestId = ctx.owned[0];
  let bestScore = -Infinity;

  // Per l'obiettivo 18 territori con >=2 armate, se è molto vicino alla vittoria porta a 2 i territori rimasti a 1
  if (ctx.is18Min2) {
    const with2 = ctx.owned.filter((t) => state.territories[t].armies >= 2).length;
    const ones = ctx.owned.filter((t) => state.territories[t].armies === 1);
    if (ctx.owned.length >= 18 && with2 >= 14 && ones.length > 0) {
      // Porta subito a 2 armate i territori a 1, partendo da quelli più esposti
      ones.sort(
        (a, b) => countAdjacentEnemies(state, b, botId) - countAdjacentEnemies(state, a, botId)
      );
      return ones[0];
    }
  }

  for (const tid of ctx.owned) {
    const enemyNeighbors = ADJACENCY[tid].filter((n) => state.territories[n].ownerId !== botId);
    if (enemyNeighbors.length === 0) continue;

    let score = evaluateHardFrontHeat(state, tid, botId, ctx);
    const myArmies = state.territories[tid].armies;
    const weakestEnemy = Math.min(...enemyNeighbors.map((n) => state.territories[n].armies));

    // Concentra le truppe dove servono per sfondare (es. contro un continente nemico presidiato o per chiudere il proprio)
    if (myArmies <= weakestEnemy + 2) {
      score += 12;
    } else {
      // Lieve penalità solo se ha già una superiorità schiacciante su quel singolo nodo
      score -= (myArmies - weakestEnemy) * 0.4;
    }

    if (ctx.is18Min2 && myArmies === 1) {
      score += 15;
    }

    if (score > bestScore) {
      bestScore = score;
      bestId = tid;
    }
  }

  return bestId;
}

/** Seleziona il miglior Tris per il Bot Difficile privilegiando esplicitamente i bonus +2 sui territori posseduti e risparmiando i Jolly a parità */
function pickBestHardTris(
  hand: readonly string[],
  ownedSet: ReadonlySet<TerritoryId>
): { cardIds: [string, string, string]; evaluation: TrisEvaluation } | null {
  const combos = findValidTrisCombinations(hand, ownedSet);
  if (combos.length === 0) return null;

  combos.sort((a, b) => {
    const aJokers = a.cardIds.filter((id) => CARD_BY_ID[id]?.symbol === 'joker').length;
    const bJokers = b.cardIds.filter((id) => CARD_BY_ID[id]?.symbol === 'joker').length;
    const scoreA =
      a.evaluation.totalArmies * 10 +
      a.evaluation.territoryBonusArmies * 4 -
      aJokers * 2;
    const scoreB =
      b.evaluation.totalArmies * 10 +
      b.evaluation.territoryBonusArmies * 4 -
      bJokers * 2;
    return scoreB - scoreA;
  });

  return combos[0];
}

/** Distanza BFS lungo territori propri verso i fronti caldi di confine */
function computeDistanceToHotFronts(
  state: GameState,
  botId: string,
  ctx: HardStrategicContext
): { dist: Map<TerritoryId, number>; heat: Map<TerritoryId, number> } {
  const dist = new Map<TerritoryId, number>();
  const heat = new Map<TerritoryId, number>();
  const queue: TerritoryId[] = [];

  for (const tid of ctx.owned) {
    const h = evaluateHardFrontHeat(state, tid, botId, ctx);
    heat.set(tid, h);
    if (h > 0) {
      dist.set(tid, 0);
      queue.push(tid);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curDist = dist.get(cur)!;
    for (const n of ADJACENCY[cur]) {
      if (state.territories[n].ownerId !== botId) continue;
      if (!dist.has(n)) {
        dist.set(n, curDist + 1);
        queue.push(n);
      }
    }
  }

  return { dist, heat };
}

function chooseHardBotAction(state: GameState, botId: string): GameAction | null {
  const bot = state.players[botId];

  switch (state.phase) {
    case 'INITIAL_PLACEMENT': {
      const count =
        state.settings.initialPlacementMode === 'simultaneous'
          ? Math.min(3, bot.reserveArmies)
          : Math.min(3 - state.initialPlacedThisSlice, bot.reserveArmies);
      if (count <= 0) return null;
      const target = pickHardReinforceTerritory(state, botId);
      return { type: 'PLACE_INITIAL', territory: target, count };
    }

    case 'REINFORCE': {
      const ctx = buildHardContext(state, botId);
      const bestTris = pickBestHardTris(bot.hand, ctx.ownedSet);

      if (bestTris) {
        const urgentEnemyContinent = ctx.enemyControlledContinents.size > 0;
        const goodValue =
          bestTris.evaluation.territoryBonusArmies >= 2 ||
          bestTris.evaluation.totalArmies >= 8;
        if (bot.hand.length >= 5 || goodValue || urgentEnemyContinent) {
          return { type: 'TRADE_CARDS', cardIds: bestTris.cardIds };
        }
      }

      if (bot.reserveArmies > 0) {
        const target = pickHardReinforceTerritory(state, botId);
        // Concentra in blocchi mirati per ricalcolare la distribuzione ottimale se ha molte armate
        const count =
          ctx.is18Min2 && state.territories[target].armies === 1
            ? 1
            : Math.min(bot.reserveArmies, Math.max(2, Math.ceil(bot.reserveArmies / 2)));
        return { type: 'PLACE_REINFORCEMENT', territory: target, count };
      }

      return { type: 'END_REINFORCE' };
    }

    case 'ATTACK': {
      const ctx = buildHardContext(state, botId);
      let bestAttack: { from: TerritoryId; to: TerritoryId; score: number } | null = null;

      for (const from of ctx.owned) {
        const fromArmies = state.territories[from].armies;
        if (fromArmies < 3) continue; // Mai attaccare con 1 solo dado in modalità Difficile

        // Per 18 territori con >=2 armate, evita di scendere sotto 2 armate su `from` se non ha margine
        if (ctx.is18Min2 && fromArmies < 4 && ctx.owned.length >= 16) continue;

        for (const to of ADJACENCY[from]) {
          const toState = state.territories[to];
          if (toState.ownerId === botId) continue;

          const toArmies = toState.armies;
          const diff = fromArmies - toArmies;
          const toCont = TERRITORY_BY_ID[to].continent;
          const defender = state.players[toState.ownerId];
          const defTerrCount = getPlayerOwnedTerritories(state.territories, defender.id).length;

          const breaksEnemyContinent = ctx.enemyControlledContinents.has(toCont);
          const inContTerrs = TERRITORIES_BY_CONTINENT[toCont];
          const botOwnedInCont = inContTerrs.filter(
            (t) => state.territories[t].ownerId === botId
          ).length;
          const completesOwnContinent = botOwnedInCont === inContTerrs.length - 1;
          const eliminatesDefender = defTerrCount === 1;
          const isDestroyTarget = ctx.destroyTargetPlayerId === defender.id;
          const easyCardGrab = !state.conqueredThisTurn && toArmies === 1 && fromArmies >= 4;

          const highStrategicTarget =
            breaksEnemyContinent ||
            completesOwnContinent ||
            eliminatesDefender ||
            easyCardGrab;

          // Evita attacchi sconvenienti: richiede vantaggio netto (diff >= 2 e rapporto favorevole),
          // tollerando diff >= 1 (con >= 4 armate) SOLO su obiettivi strategici prioritari
          const favorableStandard =
            fromArmies >= 4 && diff >= 2 && fromArmies >= Math.ceil(toArmies * 1.35);
          const favorableStrategic =
            highStrategicTarget && ((fromArmies >= 4 && diff >= 1) || (fromArmies >= 3 && toArmies === 1));

          if (!favorableStandard && !favorableStrategic) {
            continue;
          }

          let score = diff * 4 - toArmies * 1.5;

          if (breaksEnemyContinent) {
            score += 42 + CONTINENT_BY_ID[toCont].bonus * 5;
          } else if (ctx.enemyNearCompleteContinents.has(toCont)) {
            score += 18 + CONTINENT_BY_ID[toCont].bonus * 2;
          }

          if (completesOwnContinent) {
            score += 36 + CONTINENT_BY_ID[toCont].bonus * 4;
          } else if (ctx.targetContinents.has(toCont)) {
            score += 16 + continentShare(state, toCont, botId) * 18;
          } else {
            score += continentShare(state, toCont, botId) * 8;
          }

          if (isDestroyTarget) {
            score += 26;
          }
          if (eliminatesDefender) {
            score += 48 + defender.hand.length * 6;
          }
          if (!state.conqueredThisTurn) {
            score += 12;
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
      const ctx = buildHardContext(state, botId);
      const fromThreat = sumAdjacentEnemyArmies(state, pc.from, botId);
      const toThreat = sumAdjacentEnemyArmies(state, pc.to, botId);
      const totalPool = state.territories[pc.from].armies; // armate attualmente rimaste su `from` prima dello spostamento

      let count = pc.maxArmies;

      if (ctx.is18Min2 && totalPool - pc.minArmies >= 2) {
        if (fromThreat === 0) {
          // Lascia esattamente 2 armate nella retrovia per l'obiettivo 18x2 e porta il resto avanti
          count = Math.max(pc.minArmies, Math.min(pc.maxArmies, totalPool - 2));
        } else {
          const desiredOnTo =
            toThreat + fromThreat > 0
              ? Math.round(((totalPool - 2) * toThreat) / (toThreat + fromThreat)) + 1
              : pc.minArmies;
          count = Math.max(pc.minArmies, Math.min(totalPool - 2, desiredOnTo));
        }
      } else if (fromThreat === 0) {
        // `from` è ormai interno: sposta tutte le armate disponibili sul nuovo fronte!
        count = pc.maxArmies;
      } else if (toThreat === 0) {
        // `to` è un cul-de-sac sicuro mentre `from` resta esposto: lascia il minimo su `to`
        count = pc.minArmies;
      } else {
        // Entrambi esposti: ripartisci proporzionalmente al calore/minaccia dei due fronti
        const fromHeat = evaluateHardFrontHeat(state, pc.from, botId, ctx) + fromThreat * 2;
        const toHeat = evaluateHardFrontHeat(state, pc.to, botId, ctx) + toThreat * 2;
        const ratio = toHeat / Math.max(1, fromHeat + toHeat);
        const desired = Math.round((totalPool - 1) * ratio);
        count = Math.max(pc.minArmies, Math.min(pc.maxArmies, desired));
      }

      count = Math.max(pc.minArmies, Math.min(pc.maxArmies, count));
      return { type: 'MOVE_AFTER_CONQUEST', count };
    }

    case 'FORTIFY': {
      if (state.fortifyUsedThisTurn) {
        return { type: 'END_TURN' };
      }

      const ctx = buildHardContext(state, botId);
      const { dist, heat } = computeDistanceToHotFronts(state, botId, ctx);
      const minKeep = ctx.is18Min2 ? 2 : 1;

      let bestMove: { from: TerritoryId; to: TerritoryId; count: number; score: number } | null =
        null;

      for (const from of ctx.owned) {
        const armies = state.territories[from].armies;
        if (armies <= minKeep) continue;
        const movable = armies - minKeep;
        const fromDist = dist.get(from) ?? 99;
        const fromHeat = heat.get(from) ?? 0;
        const fromEnemies = countAdjacentEnemies(state, from, botId);

        // Privilegia territori interni (fromEnemies === 0), oppure fronti freddi con forte surplus verso un fronte molto più caldo
        for (const to of ADJACENCY[from]) {
          if (state.territories[to].ownerId !== botId) continue;
          const toDist = dist.get(to) ?? 99;
          const toHeat = heat.get(to) ?? 0;

          let score = -Infinity;
          if (fromEnemies === 0) {
            // Sposta dall'interno verso il passo BFS più vicino al fronte caldo (o direttamente sul fronte caldo più prioritario)
            if (toDist < fromDist) {
              score = movable * 10 + (fromDist - toDist) * 15 + toHeat;
            }
          } else if (toHeat > fromHeat + 20 && armies >= sumAdjacentEnemyArmies(state, from, botId) + 3) {
            // Sposta surplus da un confine secondario a un fronte caldo adiacente molto più urgente
            const safeSurplus = Math.min(
              movable,
              armies - Math.max(minKeep, sumAdjacentEnemyArmies(state, from, botId) + 1)
            );
            if (safeSurplus >= 2) {
              score = safeSurplus * 5 + (toHeat - fromHeat);
              if (!bestMove || score > bestMove.score) {
                bestMove = { from, to, count: safeSurplus, score };
              }
              continue;
            }
          }

          if (score > -Infinity && (!bestMove || score > bestMove.score)) {
            bestMove = { from, to, count: movable, score };
          }
        }
      }

      if (bestMove && bestMove.count >= 1) {
        return {
          type: 'FORTIFY',
          from: bestMove.from,
          to: bestMove.to,
          count: bestMove.count,
        };
      }

      return { type: 'SKIP_FORTIFY' };
    }

    default:
      return null;
  }
}

/* ============================================================================
 * 4. LIVELLO ESTREMO ('expert') — ZERO TRUCCHI (usa SOLO createPlayerView + odds.ts)
 * - Rinforzi 100% sulle frontiere critiche, pesati per bonus/confini del continente,
 *   Obiettivo Segreto proprio e rottura continenti avversari (posseduti o a 1-2 territori) via BFS
 * - Gestione intelligente dei Tris: massimizza base + 2*posseduti, risparmia il Jolly
 *   e con <5 carte scambia solo se sblocca una giocata decisiva nel turno
 * - Attacchi guidati dalle probabilità esatte (calculateBlitzOdds & getSingleRollOdds):
 *   caccia alle carte (avversari con >=3 carte e pochi territori), almeno 1 carta a turno
 *   col miglior rapporto rischio/rendimento, disciplina ferrea post-carta e ri-valutazione
 *   dinamica lancio per lancio per interrompere attacchi sfortunati
 * - Spostamento post-conquista e FORTIFY dalla riserva interna "morta" più grande
 *   verso il fronte strategico più caldo
 * ============================================================================ */

/** Numero di territori di confine (choke points) da difendere per ciascun continente */
const CONTINENT_CHOKE_COUNT: Record<ContinentId, number> = (() => {
  const out = {} as Record<ContinentId, number>;
  for (const c of CONTINENTS) {
    const tids = TERRITORIES_BY_CONTINENT[c.id];
    let chokes = 0;
    for (const tid of tids) {
      if (ADJACENCY[tid].some((n) => TERRITORY_BY_ID[n].continent !== c.id)) {
        chokes++;
      }
    }
    out[c.id] = Math.max(1, chokes);
  }
  return out;
})();

interface EnemyContinentThreat {
  continentId: ContinentId;
  enemyId: string;
  missingCount: number; // 0 = già posseduto al 100%, 1..2 = quasi completato
  urgency: number;
}

interface ExpertContext {
  view: PlayerGameView;
  botId: string;
  me: PublicPlayerView;
  owned: TerritoryId[];
  ownedSet: Set<TerritoryId>;
  frontiers: TerritoryId[];
  targetContinents: Set<ContinentId>;
  controlledByMe: Set<ContinentId>;
  enemyThreats: EnemyContinentThreat[];
  /** Distanza BFS su tutta la mappa (in salti) verso un territorio nemico che rompe un continente avversario minaccioso */
  breakHopDist: Map<TerritoryId, { hops: number; urgency: number }>;
  /** Avversari vulnerabili ricchi di carte (>=3 carte e pochi territori) o bersaglio destroy_color */
  eliminationTargets: Map<string, { priority: number; totalArmies: number; cardCount: number }>;
  destroyTargetId: string | null;
  is18Min2: boolean;
  isWorldDomination: boolean;
}

function viewEnemyNeighbors(
  territories: Record<TerritoryId, TerritoryState>,
  tid: TerritoryId,
  botId: string
): TerritoryId[] {
  return ADJACENCY[tid].filter((n) => territories[n].ownerId !== botId);
}

function viewContinentOwnedCount(
  territories: Record<TerritoryId, TerritoryState>,
  continentId: ContinentId,
  playerId: string
): number {
  const tids = TERRITORIES_BY_CONTINENT[continentId];
  let cnt = 0;
  for (const tid of tids) {
    if (territories[tid].ownerId === playerId) cnt++;
  }
  return cnt;
}

function buildExpertContext(view: PlayerGameView, botId: string): ExpertContext | null {
  const me = view.players.find((p) => p.id === botId);
  if (!me || me.eliminated) return null;

  const territories = view.territories;
  const owned = getPlayerOwnedTerritories(territories, botId);
  const ownedSet = new Set(owned);
  const frontiers = owned.filter((tid) => viewEnemyNeighbors(territories, tid, botId).length > 0);

  const obj = view.myObjective;
  const is18Min2 = obj?.kind === 'territories_18_min2';
  const isWorldDomination =
    obj?.kind === 'WORLD_DOMINATION' || view.settings.gameMode === 'duel';

  let destroyTargetId: string | null = null;
  if (obj?.kind === 'destroy_color' && obj.targetColor && !view.myObjectiveIsFallback24) {
    const tp = view.players.find(
      (p) => p.color === obj.targetColor && !p.eliminated && p.id !== botId
    );
    destroyTargetId = tp?.id ?? null;
  }

  const controlledByMe = new Set<ContinentId>();
  for (const c of CONTINENTS) {
    if (viewContinentOwnedCount(territories, c.id, botId) === c.expectedTerritories) {
      controlledByMe.add(c.id);
    }
  }

  // 1. Selezione continenti obiettivo pesata per rapporto (bonus / confini da difendere) + quota attuale
  const targetContinents = new Set<ContinentId>();
  if (obj?.kind === 'continents' && obj.requiredContinents) {
    for (const c of obj.requiredContinents) {
      targetContinents.add(c);
    }
    if (obj.requiresExtraContinent) {
      let bestExtra: ContinentId | null = null;
      let bestExtraScore = -Infinity;
      for (const c of CONTINENTS) {
        if (targetContinents.has(c.id)) continue;
        const myCnt = viewContinentOwnedCount(territories, c.id, botId);
        const share = myCnt / c.expectedTerritories;
        const efficiency = c.bonus / CONTINENT_CHOKE_COUNT[c.id];
        const enemyArmiesInCont = TERRITORIES_BY_CONTINENT[c.id]
          .filter((t) => territories[t].ownerId !== botId)
          .reduce((s, t) => s + territories[t].armies, 0);
        const score = share * 28 + efficiency * 9 - enemyArmiesInCont * 0.7;
        if (score > bestExtraScore) {
          bestExtraScore = score;
          bestExtra = c.id;
        }
      }
      if (bestExtra) targetContinents.add(bestExtra);
    }
  } else {
    // Scegli i continenti con miglior rapporto efficienza (bonus / confini) in cui abbiamo già una buona base.
    // In 1 vs 1 (WORLD_DOMINATION) seleziona sempre almeno il prossimo continente ad alto ROI finché non controlla 42/42.
    let bestOpportunistic: ContinentId | null = null;
    let bestOppScore = isWorldDomination ? -Infinity : 12;
    for (const c of CONTINENTS) {
      if (controlledByMe.has(c.id)) continue;
      const myCnt = viewContinentOwnedCount(territories, c.id, botId);
      const share = myCnt / c.expectedTerritories;
      const efficiency = c.bonus / CONTINENT_CHOKE_COUNT[c.id];
      const enemyArmiesInCont = TERRITORIES_BY_CONTINENT[c.id]
        .filter((t) => territories[t].ownerId !== botId)
        .reduce((s, t) => s + territories[t].armies, 0);
      const score = share * 26 + efficiency * 8 - enemyArmiesInCont * 0.65;
      if (share >= 0.5) targetContinents.add(c.id);
      if (score > bestOppScore) {
        bestOppScore = score;
        bestOpportunistic = c.id;
      }
    }
    if (bestOpportunistic) targetContinents.add(bestOpportunistic);
  }

  // 2. Identifica continenti posseduti da un avversario o a 1-2 territori dal completamento
  const threatBoost = isWorldDomination ? 1.15 : 1;
  const enemyThreats: EnemyContinentThreat[] = [];
  for (const c of CONTINENTS) {
    const tids = TERRITORIES_BY_CONTINENT[c.id];
    for (const p of view.players) {
      if (p.id === botId || p.eliminated) continue;
      const cnt = viewContinentOwnedCount(territories, c.id, p.id);
      const missing = tids.length - cnt;
      if (missing === 0) {
        enemyThreats.push({
          continentId: c.id,
          enemyId: p.id,
          missingCount: 0,
          urgency: (58 + c.bonus * 8) * threatBoost,
        });
      } else if (missing === 1) {
        // Se l'unico territorio mancante non è già fortemente presidiato da noi, è una minaccia imminente
        const blocker = tids.find((t) => territories[t].ownerId !== p.id)!;
        const myStrongBlock =
          territories[blocker].ownerId === botId && territories[blocker].armies >= 5;
        if (!myStrongBlock) {
          enemyThreats.push({
            continentId: c.id,
            enemyId: p.id,
            missingCount: 1,
            urgency: (30 + c.bonus * 4.5) * threatBoost,
          });
        }
      } else if (missing === 2 && tids.length >= 6) {
        enemyThreats.push({
          continentId: c.id,
          enemyId: p.id,
          missingCount: 2,
          urgency: (14 + c.bonus * 2.5) * threatBoost,
        });
      }
    }
  }

  // BFS multi-sorgente per trovare i confini propri più vicini a rompere i continenti avversari minacciosi
  // (e, se l'obiettivo è destroy_color e il bersaglio non confina ancora con noi, per raggiungerlo!)
  const breakHopDist = new Map<TerritoryId, { hops: number; urgency: number }>();
  const bfsTargets: Array<{ nodes: TerritoryId[]; urgency: number; maxDepth: number }> = [];
  for (const threat of enemyThreats) {
    bfsTargets.push({
      nodes: TERRITORIES_BY_CONTINENT[threat.continentId].filter(
        (t) => territories[t].ownerId === threat.enemyId
      ),
      urgency: threat.urgency,
      maxDepth: 4,
    });
  }
  if (destroyTargetId) {
    const destroyTerrs = getPlayerOwnedTerritories(territories, destroyTargetId);
    if (destroyTerrs.length > 0) {
      bfsTargets.push({
        nodes: destroyTerrs,
        urgency: 52,
        maxDepth: 6,
      });
    }
  }

  for (const bt of bfsTargets) {
    const dist = new Map<TerritoryId, number>();
    const queue: TerritoryId[] = [];
    for (const tn of bt.nodes) {
      dist.set(tn, 0);
      queue.push(tn);
    }
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const d = dist.get(cur)!;
      if (d >= bt.maxDepth) continue;
      for (const n of ADJACENCY[cur]) {
        if (!dist.has(n)) {
          dist.set(n, d + 1);
          queue.push(n);
        }
      }
    }
    for (const myFront of frontiers) {
      const h = dist.get(myFront);
      if (h !== undefined && h >= 1) {
        const effUrg = bt.urgency / h;
        const prev = breakHopDist.get(myFront);
        if (!prev || effUrg > prev.urgency) {
          breakHopDist.set(myFront, { hops: h, urgency: effUrg });
        }
      }
    }
  }

  // 3. Caccia alle carte ed eliminazioni (usa solo cardCount, territoryCount e totalArmies pubblici!)
  const myAttackingSurplus = frontiers.reduce(
    (s, t) => s + Math.max(0, territories[t].armies - 1),
    0
  );
  const eliminationTargets = new Map<
    string,
    { priority: number; totalArmies: number; cardCount: number }
  >();
  for (const p of view.players) {
    if (p.id === botId || p.eliminated) continue;
    const isDestroyGoal = destroyTargetId === p.id;
    const richInCards = p.cardCount >= 3 && p.territoryCount <= 3;
    const lastStandWithCards = p.territoryCount === 1 && p.cardCount >= 1;
    const duelEndgameSweep = isWorldDomination && p.territoryCount <= 5;

    if (!isDestroyGoal && !richInCards && !lastStandWithCards && !duelEndgameSweep) continue;

    const feasible = myAttackingSurplus + me.reserveArmies >= p.totalArmies * 1.2 + 2;
    if (feasible || isDestroyGoal || duelEndgameSweep) {
      let priority = p.cardCount * 11 - p.territoryCount * 4;
      if (isDestroyGoal) priority += 65;
      if (duelEndgameSweep) priority += 48;
      if (richInCards) priority += 26;
      if (p.territoryCount === 1) priority += 28;
      eliminationTargets.set(p.id, {
        priority: Math.max(12, priority),
        totalArmies: p.totalArmies,
        cardCount: p.cardCount,
      });
    }
  }

  return {
    view,
    botId,
    me,
    owned,
    ownedSet,
    frontiers,
    targetContinents,
    controlledByMe,
    enemyThreats,
    breakHopDist,
    eliminationTargets,
    destroyTargetId,
    is18Min2,
    isWorldDomination,
  };
}

/** Valore strategico di una frontiera posseduta da expert (per rinforzi e spostamento strategico) */
function scoreExpertFrontier(ctx: ExpertContext, tid: TerritoryId): number {
  const territories = ctx.view.territories;
  const enemies = viewEnemyNeighbors(territories, tid, ctx.botId);
  if (enemies.length === 0) return 0;

  let score = 6;
  const myArmies = territories[tid].armies;
  const myCont = TERRITORY_BY_ID[tid].continent;
  const myContMeta = CONTINENT_BY_ID[myCont];
  const myContEff = myContMeta.bonus / CONTINENT_CHOKE_COUNT[myCont];

  // Difesa choke-point di un continente già controllato al 100%
  if (ctx.controlledByMe.has(myCont)) {
    const maxAdjEnemy = Math.max(...enemies.map((e) => territories[e].armies));
    // Con difesa italiana a 3 dadi basta ~85% delle truppe nemiche + 1 per reggere bene
    const needed = Math.ceil(maxAdjEnemy * 0.85) + 1;
    if (myArmies < needed) {
      score += 34 + myContMeta.bonus * 4 + (needed - myArmies) * 3;
    } else {
      score += 8 + myContMeta.bonus;
    }
  } else if (ctx.targetContinents.has(myCont)) {
    const share =
      viewContinentOwnedCount(territories, myCont, ctx.botId) /
      myContMeta.expectedTerritories;
    score += 14 + share * 22 + myContEff * 6;
  }

  // Avvicinamento BFS per rompere un continente avversario
  const breakInfo = ctx.breakHopDist.get(tid);
  if (breakInfo) {
    score += breakInfo.urgency;
  }

  // Valuta i bersagli nemici direttamente adiacenti
  for (const eTid of enemies) {
    const eState = territories[eTid];
    const eCont = TERRITORY_BY_ID[eTid].continent;
    const eContMeta = CONTINENT_BY_ID[eCont];

    if (ctx.targetContinents.has(eCont)) {
      const myCnt = viewContinentOwnedCount(territories, eCont, ctx.botId);
      const missing = eContMeta.expectedTerritories - myCnt;
      const eff = eContMeta.bonus / CONTINENT_CHOKE_COUNT[eCont];
      score += (missing === 1 ? 34 : 18) + eff * 6;
    }

    const elim = ctx.eliminationTargets.get(eState.ownerId);
    if (elim) {
      score += elim.priority;
    }

    // Bonus se concentrare armate qui porta la probabilità Blitz sopra la soglia critica (70%)
    const currentWin = calculateBlitzOdds(myArmies, eState.armies).winProbability;
    const boostedWin = calculateBlitzOdds(
      myArmies + Math.max(3, ctx.me.reserveArmies),
      eState.armies
    ).winProbability;
    if (currentWin < 0.68 && boostedWin >= 0.68) {
      score += 16;
    }
  }

  // Concentra su una punta di sfondamento evitando però stack inutilmente giganteschi fronte a nemici da 1 armata
  const totalAdjEnemyArmies = enemies.reduce((s, e) => s + territories[e].armies, 0);
  if (myArmies > totalAdjEnemyArmies * 2.5 + 8) {
    score -= (myArmies - totalAdjEnemyArmies) * 0.8;
  }

  return score;
}

function pickExpertReinforceTerritory(ctx: ExpertContext): {
  territory: TerritoryId;
  count: number;
} {
  const territories = ctx.view.territories;
  const reserve = ctx.me.reserveArmies;

  // Regola speciale obiettivo 18 territori con >= 2 armate:
  // quando vicino alla soglia (>=15 territori posseduti), porta a 2 armate i territori a 1 più difendibili!
  if (ctx.is18Min2) {
    const with2 = ctx.owned.filter((t) => territories[t].armies >= 2).length;
    const at1 = ctx.owned.filter((t) => territories[t].armies === 1);
    if (ctx.owned.length >= 16 && with2 + reserve >= 17 && at1.length > 0) {
      // Prioritizza quelli difendibili (interni o con nemici deboli adiacenti) così restano a >= 2
      at1.sort((a, b) => {
        const threatA = viewEnemyNeighbors(territories, a, ctx.botId).reduce(
          (s, e) => s + territories[e].armies,
          0
        );
        const threatB = viewEnemyNeighbors(territories, b, ctx.botId).reduce(
          (s, e) => s + territories[e].armies,
          0
        );
        return threatA - threatB;
      });
      return { territory: at1[0], count: 1 };
    }
  }

  // Zero sprechi sui territori interni: usa SOLO le frontiere (fallback a owned[0] solo se possiede 100% mappa)
  const candidates = ctx.frontiers.length > 0 ? ctx.frontiers : ctx.owned;
  let bestTid = candidates[0];
  let bestScore = -Infinity;

  for (const tid of candidates) {
    const sc = scoreExpertFrontier(ctx, tid);
    if (sc > bestScore) {
      bestScore = sc;
      bestTid = tid;
    }
  }

  const count = Math.min(reserve, Math.max(1, Math.ceil(reserve / 2)));
  return { territory: bestTid, count };
}

/** Seleziona il Tris ottimo per expert: massimizza base + 2*posseduti e conserva il Jolly a parità (o quasi) */
function pickExpertTris(
  handIds: readonly string[],
  ownedSet: ReadonlySet<TerritoryId>,
  mandatory: boolean
): { cardIds: [string, string, string]; evaluation: TrisEvaluation } | null {
  const combos = findValidTrisCombinations(handIds, ownedSet);
  if (combos.length === 0) return null;

  combos.sort((a, b) => {
    const aJokers = a.cardIds.filter((id) => CARD_BY_ID[id]?.symbol === 'joker').length;
    const bJokers = b.cardIds.filter((id) => CARD_BY_ID[id]?.symbol === 'joker').length;
    // Se non è obbligato (<5 carte), penalizza leggermente di più il consumo del Jolly (35 punti ~= 3.5 armate)
    const jokerPenalty = mandatory ? 8 : 25;
    const scoreA =
      a.evaluation.totalArmies * 10 +
      a.evaluation.territoryBonusArmies * 3 -
      aJokers * jokerPenalty;
    const scoreB =
      b.evaluation.totalArmies * 10 +
      b.evaluation.territoryBonusArmies * 3 -
      bJokers * jokerPenalty;
    return scoreB - scoreA;
  });

  return combos[0];
}

function shouldPlayExpertTrisNow(
  ctx: ExpertContext,
  bestTris: { cardIds: [string, string, string]; evaluation: TrisEvaluation }
): boolean {
  const handCount = ctx.view.myHand.length;
  if (handCount >= 5) return true; // Obbligatorio da regolamento

  const gain = bestTris.evaluation.totalArmies;
  const territories = ctx.view.territories;
  const bestFrontArmies =
    ctx.frontiers.length > 0
      ? Math.max(...ctx.frontiers.map((t) => territories[t].armies))
      : 1;
  const effectiveStack = bestFrontArmies + ctx.me.reserveArmies + gain;

  // 1) Consente di rompere in questo turno un continente avversario attivo o imminente a portata (<= 2 salti)?
  const canStrikeThreatSoon = Array.from(ctx.breakHopDist.values()).some((b) => b.hops <= 2);
  if (ctx.enemyThreats.some((th) => th.missingCount <= 1) && canStrikeThreatSoon) {
    return true;
  }

  // 2) Consente di eliminare un giocatore ricco di carte (>=3 carte) o il bersaglio dell'obiettivo?
  if (ctx.eliminationTargets.size > 0) {
    return true;
  }

  // 3) Consente verosimilmente di chiudere un proprio continente obiettivo in questo turno?
  for (const cId of ctx.targetContinents) {
    if (ctx.controlledByMe.has(cId)) continue;
    const tids = TERRITORIES_BY_CONTINENT[cId];
    const enemyInCont = tids.filter((t) => territories[t].ownerId !== ctx.botId);
    const enemyArmies = enemyInCont.reduce((s, t) => s + territories[t].armies, 0);
    if (
      enemyInCont.length <= 3 &&
      calculateBlitzOdds(effectiveStack, enemyArmies + enemyInCont.length - 1).winProbability >= 0.62
    ) {
      return true;
    }
  }

  // 4) Consente di vincere subito per 24 territori, 18x2 o chiusura finale 42/42 in 1 vs 1?
  if (
    (ctx.view.myObjective?.kind === 'territories_24' || ctx.view.myObjectiveIsFallback24) &&
    ctx.owned.length >= 21
  ) {
    return true;
  }
  if (ctx.is18Min2 && ctx.owned.length >= 16) {
    return true;
  }
  if (ctx.isWorldDomination && ctx.owned.length >= 34) {
    return true;
  }

  // 5) Se siamo gravemente sotto-armati rispetto alla media tavolo, o in dominio schiacciante per chiudere la partita, incassa un tris ricco (>=8, o >=6 in 1v1 dominante)
  const alivePlayers = ctx.view.players.filter((p) => !p.eliminated);
  const totalTableArmies = alivePlayers.reduce((s, p) => s + p.totalArmies, 0);
  const avgTableArmies = totalTableArmies / Math.max(1, alivePlayers.length);
  const usesJoker = bestTris.cardIds.some((id) => CARD_BY_ID[id]?.symbol === 'joker');

  if (ctx.me.totalArmies + ctx.me.reserveArmies < avgTableArmies * 0.75 && gain >= 8) {
    return true;
  }
  if (ctx.me.totalArmies > totalTableArmies * 0.5 && gain >= 8 && !usesJoker) {
    return true;
  }
  if (ctx.isWorldDomination && ctx.me.totalArmies > totalTableArmies * 0.55 && gain >= 6 && !usesJoker) {
    return true;
  }

  // Altrimenti attendi (conservando carte e Jolly per una combinazione migliore o il turno decisivo)
  return false;
}

/** Verifica se conquistare `to` completerebbe istantaneamente l'Obiettivo Segreto del bot */
function wouldConquestWinImmediately(
  ctx: ExpertContext,
  from: TerritoryId,
  to: TerritoryId
): boolean {
  const territories = ctx.view.territories;
  const defId = territories[to].ownerId;
  const defPlayer = ctx.view.players.find((p) => p.id === defId);
  const eliminatesDef = defPlayer?.territoryCount === 1;
  const newOwnedCount = ctx.owned.length + 1;

  if (newOwnedCount >= TERRITORIES.length) return true;

  const obj = ctx.view.myObjective;
  if (!obj) return false;

  if (obj.kind === 'territories_24' || (obj.kind === 'destroy_color' && ctx.view.myObjectiveIsFallback24)) {
    return newOwnedCount >= 24;
  }
  if (obj.kind === 'destroy_color' && ctx.destroyTargetId === defId && eliminatesDef) {
    return true;
  }
  if (obj.kind === 'territories_18_min2') {
    const curWith2 = ctx.owned.filter((t) => territories[t].armies >= 2).length;
    // Se su `from` abbiamo >= 4 armate possiamo lasciare >=2 su `from` e portare >=2 su `to` (+1 territorio >=2!)
    return territories[from].armies >= 4 && curWith2 + 1 >= 18;
  }
  if (obj.kind === 'continents' && obj.requiredContinents) {
    const toCont = TERRITORY_BY_ID[to].continent;
    const controlledAfter = new Set(ctx.controlledByMe);
    const inToCont = TERRITORIES_BY_CONTINENT[toCont];
    if (inToCont.every((t) => t === to || territories[t].ownerId === ctx.botId)) {
      controlledAfter.add(toCont);
    }
    if (!obj.requiredContinents.every((c) => controlledAfter.has(c))) return false;
    if (obj.requiresExtraContinent) {
      return controlledAfter.size >= obj.requiredContinents.length + 1;
    }
    return true;
  }
  return false;
}

function chooseExpertBotAction(view: PlayerGameView, botId: string): GameAction | null {
  const ctx = buildExpertContext(view, botId);
  if (!ctx) return null;
  const territories = view.territories;

  switch (view.phase) {
    case 'INITIAL_PLACEMENT': {
      const maxSlice =
        view.settings.initialPlacementMode === 'simultaneous'
          ? Math.min(3, ctx.me.reserveArmies)
          : Math.min(3 - view.initialPlacedThisSlice, ctx.me.reserveArmies);
      if (maxSlice <= 0) return null;
      const pick = pickExpertReinforceTerritory(ctx);
      return {
        type: 'PLACE_INITIAL',
        territory: pick.territory,
        count: Math.min(maxSlice, Math.max(1, pick.count)),
      };
    }

    case 'REINFORCE': {
      const handIds = view.myHand.map((c) => c.id);
      const bestTris = pickExpertTris(handIds, ctx.ownedSet, handIds.length >= 5);

      if (bestTris && shouldPlayExpertTrisNow(ctx, bestTris)) {
        return { type: 'TRADE_CARDS', cardIds: bestTris.cardIds };
      }

      if (ctx.me.reserveArmies > 0) {
        const pick = pickExpertReinforceTerritory(ctx);
        return {
          type: 'PLACE_REINFORCEMENT',
          territory: pick.territory,
          count: Math.min(ctx.me.reserveArmies, Math.max(1, pick.count)),
        };
      }

      return { type: 'END_REINFORCE' };
    }

    case 'ATTACK': {
      let bestAttack: {
        from: TerritoryId;
        to: TerritoryId;
        dice: 1 | 2 | 3;
        score: number;
      } | null = null;

      // Per 18 territori x 2 armate manteniamo almeno 2 armate sulla partenza quando siamo vicini all'obiettivo
      const preferKeepTwo = ctx.is18Min2 && ctx.owned.length >= 15;

      for (const from of ctx.frontiers) {
        const fromArmies = territories[from].armies;
        if (fromArmies < 2) continue;

        const fromCont = TERRITORY_BY_ID[from].continent;
        const holdingFullContHere = ctx.controlledByMe.has(fromCont);

        for (const to of ADJACENCY[from]) {
          const toState = territories[to];
          if (toState.ownerId === botId) continue;

          const toArmies = toState.armies;
          const dice = maxAttackerDice(fromArmies) as 1 | 2 | 3;
          const defDice = maxDefenderDice(toArmies) as 1 | 2 | 3;
          const instantWin = wouldConquestWinImmediately(ctx, from, to);

          if (!instantWin && fromArmies < 3) continue;
          if (!instantWin && preferKeepTwo && fromArmies < 4) continue;

          const minStop = !instantWin && preferKeepTwo ? 2 : 1;
          const blitzOdds = calculateBlitzOdds(fromArmies, toArmies, {
            maxAttackerDiceChosen: dice,
            stopAtArmies: minStop,
          });
          const singleOdds = getSingleRollOdds(dice, defDice);

          const toCont = TERRITORY_BY_ID[to].continent;
          const toContMeta = CONTINENT_BY_ID[toCont];
          const toContEff = toContMeta.bonus / CONTINENT_CHOKE_COUNT[toCont];

          const enemyThreatOnTo = ctx.enemyThreats.find(
            (th) => th.continentId === toCont && th.enemyId === toState.ownerId
          );
          const breaksOwnedEnemyCont = Boolean(
            enemyThreatOnTo && enemyThreatOnTo.missingCount === 0
          );
          const blocksNearEnemyCont = Boolean(
            enemyThreatOnTo && enemyThreatOnTo.missingCount <= 2
          );

          const myInToCont = viewContinentOwnedCount(territories, toCont, botId);
          const completesOwnCont = myInToCont === toContMeta.expectedTerritories - 1;
          const advancesTargetCont = ctx.targetContinents.has(toCont);

          const defPlayer = view.players.find((p) => p.id === toState.ownerId);
          const eliminatesDefender = defPlayer?.territoryCount === 1;
          const elimInfo = ctx.eliminationTargets.get(toState.ownerId);
          const isCardHuntOrElim = Boolean(eliminatesDefender || elimInfo);

          const advancesTerritoryCountGoal =
            ctx.isWorldDomination ||
            ctx.view.myObjective?.kind === 'territories_24' ||
            ctx.view.myObjectiveIsFallback24 ||
            ctx.is18Min2;

          const totalAliveArmies = view.players
            .filter((p) => !p.eliminated)
            .reduce((s, p) => s + p.totalArmies, 0);
          const dominantTableLead = ctx.me.totalArmies > totalAliveArmies * 0.52;

          // Verifica se conquistare `to` ci avvicina lungo il percorso BFS a un continente nemico da rompere o al bersaglio destroy_color
          const fromBreak = ctx.breakHopDist.get(from);
          const stepsTowardBreakOrDestroy = Boolean(
            fromBreak && fromBreak.hops >= 2 && fromBreak.urgency >= 18
          );

          // Valutazione soglia di probabilità esatta in base allo scopo strategico
          let minRequiredWinProb = 0.68;
          if (instantWin) {
            minRequiredWinProb = 0.25;
          } else if (breaksOwnedEnemyCont) {
            minRequiredWinProb = 0.48;
          } else if (eliminatesDefender && ((defPlayer?.cardCount ?? 0) >= 2 || ctx.isWorldDomination)) {
            minRequiredWinProb = 0.45;
          } else if (completesOwnCont) {
            minRequiredWinProb = 0.56;
          } else if (!view.conqueredThisTurn) {
            // Almeno 1 carta a turno: accetta il bersaglio più economico sopra 54%
            minRequiredWinProb = 0.54;
          } else {
            // DISCIPLINA POST-CARTA: una volta presa la carta, attacca SOLO per obiettivi concreti!
            // In 1 vs 1 (WORLD_DOMINATION) non esistono terzi giocatori, quindi ogni territorio tolto con buone probabilità riduce i rinforzi nemici.
            const duelAdvantagePush =
              ctx.isWorldDomination &&
              (blitzOdds.winProbability >= 0.72 ||
                (dominantTableLead && blitzOdds.winProbability >= 0.64));

            const hasConcreteGoal =
              breaksOwnedEnemyCont ||
              blocksNearEnemyCont ||
              completesOwnCont ||
              advancesTargetCont ||
              isCardHuntOrElim ||
              stepsTowardBreakOrDestroy ||
              duelAdvantagePush ||
              (advancesTerritoryCountGoal && blitzOdds.winProbability >= 0.78) ||
              (dominantTableLead && blitzOdds.winProbability >= 0.8);

            if (!hasConcreteGoal) continue;
            minRequiredWinProb = duelAdvantagePush
              ? dominantTableLead
                ? 0.64
                : 0.68
              : advancesTargetCont || isCardHuntOrElim
                ? 0.62
                : 0.72;
          }

          if (blitzOdds.winProbability < minRequiredWinProb) {
            continue;
          }

          // Non sguarnire un choke-point di un continente già posseduto se altri nemici pesanti confinano con `from`
          if (holdingFullContHere && !instantWin && !breaksOwnedEnemyCont) {
            const otherEnemyThreat = viewEnemyNeighbors(territories, from, botId)
              .filter((e) => e !== to)
              .reduce((s, e) => s + territories[e].armies, 0);
            if (blitzOdds.expectedSurvivingAttArmies < otherEnemyThreat * 0.8 + 2) {
              continue;
            }
          }

          // Punteggio guidato da winProbability, perdite attese ed effetto strategico
          let score =
            blitzOdds.winProbability * 45 -
            blitzOdds.expectedAttLosses * 4.2 +
            (singleOdds.expectedDefenderLosses - singleOdds.expectedAttackerLosses) * 6;

          if (instantWin) score += 500;
          if (!view.conqueredThisTurn) {
            // Rapporto rendimento/costo per la conquista della carta del turno
            score += (26 * blitzOdds.winProbability) / Math.max(0.6, blitzOdds.expectedAttLosses);
          }
          if (breaksOwnedEnemyCont) {
            score += 65 + toContMeta.bonus * 7;
          } else if (blocksNearEnemyCont && enemyThreatOnTo) {
            score += enemyThreatOnTo.urgency;
          }
          if (completesOwnCont) {
            score += 52 + toContMeta.bonus * 5 + toContEff * 6;
          } else if (advancesTargetCont) {
            score += 20 + (myInToCont / toContMeta.expectedTerritories) * 20 + toContEff * 5;
          }
          if (eliminatesDefender) {
            score += 55 + (defPlayer?.cardCount ?? 0) * 14;
          } else if (elimInfo) {
            score += elimInfo.priority;
          }

          if (!bestAttack || score > bestAttack.score) {
            bestAttack = { from, to, dice, score };
          }
        }
      }

      if (bestAttack) {
        // Esegue un lancio singolo alla volta così dopo ogni round ricalcola calculateBlitzOdds
        // e interrompe immediatamente l'attacco se una serie sfortunata di dadi rende sconveniente proseguire!
        return {
          type: 'ATTACK',
          from: bestAttack.from,
          to: bestAttack.to,
          dice: bestAttack.dice,
          blitz: false,
        };
      }

      return { type: 'END_ATTACK' };
    }

    case 'CONQUEST_MOVE': {
      const pc = view.pendingConquest;
      if (!pc) return null;

      const fromEnemies = viewEnemyNeighbors(territories, pc.from, botId);
      const toEnemies = viewEnemyNeighbors(territories, pc.to, botId);
      const totalPool = territories[pc.from].armies;

      let count = pc.maxArmies;

      if (ctx.is18Min2 && totalPool - pc.minArmies >= 2) {
        if (fromEnemies.length === 0) {
          count = Math.max(pc.minArmies, Math.min(pc.maxArmies, totalPool - 2));
        } else if (toEnemies.length === 0) {
          count = Math.max(pc.minArmies, Math.min(pc.maxArmies, 2));
        } else {
          const fThreat = fromEnemies.reduce((s, e) => s + territories[e].armies, 0);
          const tThreat = toEnemies.reduce((s, e) => s + territories[e].armies, 0);
          const desired =
            fThreat + tThreat > 0
              ? Math.round(((totalPool - 2) * tThreat) / (fThreat + tThreat)) + 1
              : pc.minArmies;
          count = Math.max(pc.minArmies, Math.min(totalPool - 2, desired));
        }
      } else if (fromEnemies.length === 0) {
        // L'origine è diventata interna (zero confini nemici): sposta tutte le armate avanzabili (armies - 1)!
        count = pc.maxArmies;
      } else if (toEnemies.length === 0) {
        // Il territorio conquistato è chiuso e sicuro: lascia il minimo indispensabile
        count = pc.minArmies;
      } else {
        // Entrambi sul fronte: verifica se da `to` possiamo proseguire una catena d'attacco vantaggiosa
        const hasChainTargetOnTo = toEnemies.some((eTid) => {
          const eSt = territories[eTid];
          const eCont = TERRITORY_BY_ID[eTid].continent;
          const chainGoal =
            ctx.targetContinents.has(eCont) ||
            ctx.eliminationTargets.has(eSt.ownerId) ||
            ctx.enemyThreats.some((th) => th.continentId === eCont && th.enemyId === eSt.ownerId);
          return (
            chainGoal &&
            calculateBlitzOdds(pc.maxArmies, eSt.armies).winProbability >= 0.62
          );
        });

        const fThreat = fromEnemies.reduce((s, e) => s + territories[e].armies, 0);
        const tThreat = toEnemies.reduce((s, e) => s + territories[e].armies, 0);

        if (hasChainTargetOnTo && !ctx.controlledByMe.has(TERRITORY_BY_ID[pc.from].continent)) {
          // Spingi avanti lasciando una guardia minima proporzionata su `from`
          const guard = Math.min(totalPool - pc.minArmies, Math.max(1, Math.ceil(fThreat * 0.5)));
          count = Math.max(pc.minArmies, Math.min(pc.maxArmies, totalPool - guard));
        } else {
          const fScore = scoreExpertFrontier(ctx, pc.from) + fThreat * 2.5;
          const tScore = scoreExpertFrontier(ctx, pc.to) + tThreat * 2.5;
          const ratio = tScore / Math.max(1, fScore + tScore);
          const desired = Math.round((totalPool - 1) * ratio);
          count = Math.max(pc.minArmies, Math.min(pc.maxArmies, desired));
        }
      }

      count = Math.max(pc.minArmies, Math.min(pc.maxArmies, count));
      return { type: 'MOVE_AFTER_CONQUEST', count };
    }

    case 'FORTIFY': {
      if (view.fortifyUsedThisTurn) {
        return { type: 'END_TURN' };
      }

      const minKeep = ctx.is18Min2 ? 2 : 1;

      // Distanza BFS lungo i territori posseduti verso le frontiere strategiche
      const frontScoreMap = new Map<TerritoryId, number>();
      const bfsDist = new Map<TerritoryId, number>();
      const queue: TerritoryId[] = [];

      for (const fTid of ctx.frontiers) {
        const sc = scoreExpertFrontier(ctx, fTid);
        frontScoreMap.set(fTid, sc);
        bfsDist.set(fTid, 0);
        queue.push(fTid);
      }

      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        const d = bfsDist.get(cur)!;
        const curScore = frontScoreMap.get(cur) ?? 0;
        for (const n of ADJACENCY[cur]) {
          if (territories[n].ownerId !== botId) continue;
          const prevD = bfsDist.get(n);
          if (prevD === undefined) {
            bfsDist.set(n, d + 1);
            frontScoreMap.set(n, curScore * 0.92);
            queue.push(n);
          } else if (prevD === d + 1) {
            // A parità di distanza BFS, eredita il valore del fronte migliore raggiungibile
            const prevSc = frontScoreMap.get(n) ?? 0;
            if (curScore * 0.92 > prevSc) {
              frontScoreMap.set(n, curScore * 0.92);
            }
          }
        }
      }

      let bestMove: { from: TerritoryId; to: TerritoryId; count: number; score: number } | null =
        null;

      // 1) Priorità massima: sposta la riserva "morta" più grande (territorio interno con > minKeep armate)
      //    verso il fronte adiacente di maggior valore strategico (o lungo il passo BFS che ci porta lì)
      for (const from of ctx.owned) {
        const armies = territories[from].armies;
        if (armies <= minKeep) continue;
        const movable = armies - minKeep;
        const isInterior = viewEnemyNeighbors(territories, from, botId).length === 0;
        const fromDist = bfsDist.get(from) ?? 99;

        if (isInterior) {
          for (const to of ADJACENCY[from]) {
            if (territories[to].ownerId !== botId) continue;
            const toDist = bfsDist.get(to) ?? 99;
            const toFrontVal = frontScoreMap.get(to) ?? 0;

            if (toDist < fromDist) {
              const score = movable * 40 + toFrontVal * 0.8 + (fromDist - toDist) * 18;
              if (!bestMove || score > bestMove.score) {
                bestMove = { from, to, count: movable, score };
              }
            }
          }
        } else {
          // 2) Fallback: se non ci sono riserve interne morte, sposta surplus da un confine molto tranquillo a un fronte critico adiacente
          const fromVal = frontScoreMap.get(from) ?? 0;
          const fromEnemySum = viewEnemyNeighbors(territories, from, botId).reduce(
            (s, e) => s + territories[e].armies,
            0
          );
          const safeSurplus = armies - Math.max(minKeep, fromEnemySum + 2);
          if (safeSurplus < 2) continue;

          for (const to of ADJACENCY[from]) {
            if (territories[to].ownerId !== botId) continue;
            const toVal = frontScoreMap.get(to) ?? 0;
            if (toVal > fromVal + 24) {
              const score = safeSurplus * 8 + (toVal - fromVal);
              if (!bestMove || score > bestMove.score) {
                bestMove = { from, to, count: safeSurplus, score };
              }
            }
          }
        }
      }

      if (bestMove && bestMove.count >= 1) {
        return {
          type: 'FORTIFY',
          from: bestMove.from,
          to: bestMove.to,
          count: bestMove.count,
        };
      }

      return { type: 'SKIP_FORTIFY' };
    }

    default:
      return null;
  }
}

/**
 * Calcola la prossima azione per un giocatore controllato dall'IA (`easy` | `medium` | `hard` | `expert`).
 * Ritorna `null` se non spetta a `botId` agire in questo momento.
 */
export function chooseBotAction(
  state: GameState,
  botId: string,
  rng?: RandomIntFn
): GameAction | null {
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

  const bot = state.players[botId];
  if (!bot || bot.eliminated) return null;
  const difficulty: BotDifficulty = bot.botDifficulty ?? 'medium';
  const effectiveRng = clampRng(rng ?? makeStateSeededRng(state, botId));

  // Caso piazzamento iniziale SIMULTANEO: tutti i bot piazzano senza aspettare currentTurnPlayerId
  if (
    state.phase === 'INITIAL_PLACEMENT' &&
    state.settings.initialPlacementMode === 'simultaneous'
  ) {
    if (bot.initialPlacementDone) return null;
    if (bot.reserveArmies <= 0) {
      return { type: 'CONFIRM_INITIAL_PLACEMENT' };
    }
    if (difficulty === 'easy') return chooseEasyBotAction(state, botId, effectiveRng);
    if (difficulty === 'expert') {
      // Zero trucchi: expert riceve esclusivamente la propria PlayerGameView filtrata!
      return chooseExpertBotAction(createPlayerView(state, botId), botId);
    }
    if (difficulty === 'hard') return chooseHardBotAction(state, botId);
    return chooseMediumBotAction(state, botId);
  }

  if (state.currentTurnPlayerId !== botId) return null;

  if (difficulty === 'easy') return chooseEasyBotAction(state, botId, effectiveRng);
  if (difficulty === 'expert') {
    // Zero trucchi: expert riceve esclusivamente la propria PlayerGameView filtrata!
    return chooseExpertBotAction(createPlayerView(state, botId), botId);
  }
  if (difficulty === 'hard') return chooseHardBotAction(state, botId);
  return chooseMediumBotAction(state, botId);
}

export const BOT_SUPPORTED_CONTINENTS = CONTINENTS.length;
