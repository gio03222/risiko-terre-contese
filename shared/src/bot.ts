import { CARD_BY_ID, findValidTrisCombinations, type TrisEvaluation } from './cards.js';
import { maxAttackerDice } from './combat.js';
import { ADJACENCY } from './map/adjacency.js';
import { CONTINENT_BY_ID, CONTINENTS, type ContinentId } from './map/continents.js';
import { TERRITORIES, TERRITORY_BY_ID, type TerritoryId } from './map/territories.js';
import {
  OBJECTIVE_BY_ID,
  getPlayerOwnedTerritories,
  isDestroyObjectiveFallback,
} from './objectives.js';
import type { BotDifficulty, GameAction, GameState, RandomIntFn } from './types.js';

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
    // Anche con obiettivi non-continente (24 terr, 18x2, distruggi), punta ai continenti vicini al completamento per ottenere bonus armate
    for (const c of CONTINENTS) {
      if (continentShare(state, c.id, botId) >= 0.5) {
        targetContinents.add(c.id);
      }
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

/**
 * Calcola la prossima azione per un giocatore controllato dall'IA (`easy` | `medium` | `hard`).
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
    if (difficulty === 'hard') return chooseHardBotAction(state, botId);
    return chooseMediumBotAction(state, botId);
  }

  if (state.currentTurnPlayerId !== botId) return null;

  if (difficulty === 'easy') return chooseEasyBotAction(state, botId, effectiveRng);
  if (difficulty === 'hard') return chooseHardBotAction(state, botId);
  return chooseMediumBotAction(state, botId);
}

export const BOT_SUPPORTED_CONTINENTS = CONTINENTS.length;
