import { evaluateTris, hasValidTris, shuffleArray } from './cards.js';
import { maxAttackerDice, maxDefenderDice, resolveSingleRoll } from './combat.js';
import { areAdjacent } from './map/adjacency.js';
import { TERRITORY_BY_ID, type TerritoryId } from './map/territories.js';
import {
  OBJECTIVE_BY_ID,
  getPlayerOwnedTerritories,
  isObjectiveCompleted,
} from './objectives.js';
import { calculateReinforcements } from './reinforcements.js';
import type {
  DiceRollRecord,
  GameAction,
  GameEvent,
  GameLogEntry,
  GameState,
  PlayerState,
  RandomIntFn,
} from './types.js';

export const DEFENSE_CHOICE_TIMEOUT_MS = 15_000;
const MAX_LOG_ENTRIES = 120;

export type EngineResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: string };

/**
 * Determina se il difensore deve scegliere manualmente il numero di dadi:
 * - autoMaxDefense === false
 * - NON è un bot
 * - è attualmente connesso
 * - il territorio difensore ha almeno 2 armate (con 1 sola armata c'è solo 1 dado possibile)
 */
export function shouldRequireManualDefense(
  defender: PlayerState,
  defenderArmies: number
): boolean {
  return (
    !defender.autoMaxDefense &&
    !defender.isBot &&
    defender.connected &&
    defenderArmies >= 2
  );
}

function pushLog(state: GameState, entry: Omit<GameLogEntry, 'id'>): void {
  state.log.push({
    ...entry,
    id: state.nextEventId++,
  });
  if (state.log.length > MAX_LOG_ENTRIES) {
    state.log.splice(0, state.log.length - MAX_LOG_ENTRIES);
  }
}

function declareVictory(
  state: GameState,
  winnerId: string,
  events: GameEvent[],
  nowMs: number
): void {
  const winner = state.players[winnerId];
  state.phase = 'GAME_OVER';
  state.winnerId = winnerId;
  state.pendingDefense = null;
  state.pendingConquest = null;
  state.lastDiceRoll = null;
  events.push({
    type: 'GAME_WON',
    winnerId,
    objectiveId: winner.objectiveId,
  });
  const isWorldDom =
    state.settings.gameMode === 'duel' ||
    OBJECTIVE_BY_ID[winner.objectiveId]?.kind === 'WORLD_DOMINATION';
  pushLog(state, {
    timestamp: nowMs,
    type: 'victory',
    playerId: winnerId,
    message: isWorldDom
      ? `🏆 ${winner.name} ha conquistato tutti i 42 territori e vince la Conquista del Mondo!`
      : `🏆 ${winner.name} ha raggiunto il proprio Obiettivo Segreto e vince la partita!`,
  });
}

function startNextPlayerTurn(
  state: GameState,
  fromPlayerId: string | null,
  events: GameEvent[],
  nowMs: number
): void {
  const order = state.turnOrder;
  let nextIdx = 0;
  if (fromPlayerId !== null) {
    const curIdx = order.indexOf(fromPlayerId);
    nextIdx = (curIdx + 1) % order.length;
  }

  // Guardia difensiva: se resta un solo giocatore non eliminato sul tavolo, vince immediatamente
  const aliveIds = order.filter((pid) => !state.players[pid].eliminated);
  if (aliveIds.length === 1) {
    declareVictory(state, aliveIds[0], events, nowMs);
    return;
  }

  for (let offset = 0; offset < order.length; offset++) {
    const candidateId = order[(nextIdx + offset) % order.length];
    if (!state.players[candidateId].eliminated) {
      nextIdx = (nextIdx + offset) % order.length;
      break;
    }
  }

  const nextPlayerId = order[nextIdx];
  const nextPlayer = state.players[nextPlayerId];

  if (fromPlayerId === null || nextIdx <= order.indexOf(fromPlayerId)) {
    state.turnNumber += 1;
  }

  state.currentTurnPlayerId = nextPlayerId;
  state.conqueredThisTurn = false;
  state.fortifyUsedThisTurn = false;
  state.pendingDefense = null;
  state.pendingConquest = null;
  state.lastDiceRoll = null;

  // Verifica se il giocatore ha già vinto (es. obiettivo di distruzione convertito a 24 territori durante turno altrui)
  if (isObjectiveCompleted(state, nextPlayerId)) {
    declareVictory(state, nextPlayerId, events, nowMs);
    return;
  }

  // 1° giro completo senza rinforzi se skipFirstTurnReinforce === true (Round 1: turnNumber === 1)
  if (state.turnNumber === 1 && state.settings.skipFirstTurnReinforce) {
    nextPlayer.reserveArmies = 0;

    events.push({
      type: 'TURN_STARTED',
      playerId: nextPlayerId,
      turnNumber: state.turnNumber,
      reinforcements: 0,
    });

    pushLog(state, {
      timestamp: nowMs,
      type: 'turn',
      playerId: nextPlayerId,
      message: `Turno ${state.turnNumber} — Tocca a ${nextPlayer.name} (1° giro senza rinforzi: si passa subito ad Attacco).`,
    });

    state.phase = 'ATTACK';
    return;
  }

  const breakdown = calculateReinforcements(state.territories, nextPlayerId, state.settings);
  nextPlayer.reserveArmies = breakdown.totalArmies;

  events.push({
    type: 'TURN_STARTED',
    playerId: nextPlayerId,
    turnNumber: state.turnNumber,
    reinforcements: breakdown.totalArmies,
  });

  pushLog(state, {
    timestamp: nowMs,
    type: 'turn',
    playerId: nextPlayerId,
    message: `Turno ${state.turnNumber} — Tocca a ${nextPlayer.name} (+${breakdown.totalArmies} armate di rinforzo).`,
  });

  // Se non ci sono armate da piazzare (es. <3 territori senza minimo 3) e nessun tris giocabile, passa subito ad ATTACK
  if (nextPlayer.reserveArmies === 0 && !hasValidTris(nextPlayer.hand)) {
    state.phase = 'ATTACK';
  } else {
    state.phase = 'REINFORCE';
  }
}

function drawCardIfEligible(
  state: GameState,
  playerId: string,
  rng: RandomIntFn,
  events: GameEvent[],
  nowMs: number
): void {
  if (!state.conqueredThisTurn) return;

  if (state.deck.length === 0 && state.discardPile.length > 0) {
    state.deck = shuffleArray(state.discardPile, rng);
    state.discardPile = [];
  }

  const cardId = state.deck.pop();
  if (!cardId) return;

  state.players[playerId].hand.push(cardId);
  events.push({
    type: 'CARD_DRAWN',
    playerId,
    cardId,
  });
  pushLog(state, {
    timestamp: nowMs,
    type: 'card',
    playerId,
    message: `${state.players[playerId].name} pesca una carta dal Mazzo Atlante.`,
  });
}

function executeSingleCombatRoll(
  state: GameState,
  from: TerritoryId,
  to: TerritoryId,
  attDice: 1 | 2 | 3,
  defDice: 1 | 2 | 3,
  rng: RandomIntFn,
  events: GameEvent[],
  nowMs: number
): void {
  const fromTerr = state.territories[from];
  const toTerr = state.territories[to];
  const attackerId = fromTerr.ownerId;
  const defenderId = toTerr.ownerId;
  const attacker = state.players[attackerId];
  const defender = state.players[defenderId];

  const outcome = resolveSingleRoll(attDice, defDice, rng);
  fromTerr.armies -= outcome.attackerLosses;
  toTerr.armies -= outcome.defenderLosses;

  const conquered = toTerr.armies <= 0;
  if (conquered) {
    toTerr.armies = 0;
  }

  const rollRecord: DiceRollRecord = {
    id: state.nextEventId++,
    from,
    to,
    attackerId,
    defenderId,
    attackerRolls: outcome.attackerRolls,
    defenderRolls: outcome.defenderRolls,
    attackerLosses: outcome.attackerLosses,
    defenderLosses: outcome.defenderLosses,
    conquered,
    timestamp: nowMs,
  };
  state.lastDiceRoll = rollRecord;
  events.push({ type: 'DICE_ROLLED', roll: rollRecord });

  const fromName = TERRITORY_BY_ID[from].name;
  const toName = TERRITORY_BY_ID[to].name;
  pushLog(state, {
    timestamp: nowMs,
    type: 'attack',
    playerId: attackerId,
    message: `${attacker.name} (${fromName}) attacca ${defender.name} (${toName}): [${outcome.attackerRolls.join(',')}] vs [${outcome.defenderRolls.join(',')}] → perdite Att -${outcome.attackerLosses}, Dif -${outcome.defenderLosses}.`,
    dice: outcome,
  });

  if (!conquered) {
    state.phase = 'ATTACK';
    return;
  }

  // Conquista del territorio!
  toTerr.ownerId = attackerId;
  state.conqueredThisTurn = true;

  // Verifica eliminazione del difensore
  const defenderRemaining = getPlayerOwnedTerritories(state.territories, defenderId);
  let inheritedCount = 0;
  if (defenderRemaining.length === 0) {
    defender.eliminated = true;
    defender.eliminatedBy = attackerId;
    inheritedCount = defender.hand.length;
    if (inheritedCount > 0) {
      attacker.hand.push(...defender.hand);
      defender.hand = [];
    }
  }

  // minMove è SEMPRE e SOLO il numero effettivo di dadi lanciati dall'attaccante nell'ultimo lancio vincente
  const minMove = outcome.attackerRolls.length;
  const maxMove = fromTerr.armies - 1;

  // Verifica se l'obiettivo (non dipendente dalla distribuzione >=2 armate) è già stato raggiunto istantaneamente
  const attackerObj = OBJECTIVE_BY_ID[attacker.objectiveId];
  const canWinBeforeMoveChoice =
    attackerObj?.kind !== 'territories_18_min2' && isObjectiveCompleted(state, attackerId);

  if (minMove === maxMove || canWinBeforeMoveChoice) {
    fromTerr.armies -= minMove;
    toTerr.armies = minMove;
    state.pendingConquest = null;
    state.phase = 'ATTACK';

    events.push({
      type: 'CONQUERED',
      from,
      to,
      attackerId,
      defenderId,
      autoMovedArmies: minMove,
    });
    pushLog(state, {
      timestamp: nowMs,
      type: 'conquest',
      playerId: attackerId,
      message: `${attacker.name} conquista ${toName} avanzando con ${minMove} armate!`,
    });
  } else {
    // Sposta già il minimo obbligatorio sul territorio conquistato o attendi scelta?
    // Impostiamo temporaneamente minMove così il territorio non appare mai con 0 armate sulla mappa,
    // ma pendingConquest tiene traccia del totale selezionabile [minMove..maxMove] partendo dal pool totale!
    // Per chiarezza matematica teniamo le armate su `from` finché MOVE_AFTER_CONQUEST sposta `count` in [minMove..maxMove].
    state.pendingConquest = {
      from,
      to,
      minArmies: minMove,
      maxArmies: maxMove,
    };
    state.phase = 'CONQUEST_MOVE';

    events.push({
      type: 'CONQUERED',
      from,
      to,
      attackerId,
      defenderId,
    });
    pushLog(state, {
      timestamp: nowMs,
      type: 'conquest',
      playerId: attackerId,
      message: `${attacker.name} conquista ${toName}! Deve avanzare tra ${minMove} e ${maxMove} armate.`,
    });
  }

  if (defender.eliminated) {
    events.push({
      type: 'ELIMINATED',
      eliminatedId: defenderId,
      byId: attackerId,
      inheritedCardsCount: inheritedCount,
    });
    pushLog(state, {
      timestamp: nowMs,
      type: 'elimination',
      playerId: attackerId,
      message: `💥 ${attacker.name} ha eliminato ${defender.name}${inheritedCount > 0 ? ` ereditando ${inheritedCount} carte` : ''}!`,
    });
  }

  if (state.phase === 'ATTACK' && isObjectiveCompleted(state, attackerId)) {
    declareVictory(state, attackerId, events, nowMs);
  }
}

/**
 * Motore autoritativo puro di RisiKo! (regole italiane).
 * Non muta prevState: restituisce una nuova copia aggiornata + lista eventi emessi.
 */
export function applyAction(
  prevState: GameState,
  actorId: string,
  action: GameAction,
  rng: RandomIntFn,
  nowMs: number = Date.now()
): EngineResult {
  const actor = prevState.players[actorId];
  if (!actor) {
    return { ok: false, error: 'Giocatore non trovato nella partita.' };
  }

  // Toggle personale autoMaxDefense modificabile in qualsiasi momento da qualsiasi giocatore
  if (action.type === 'SET_AUTO_MAX_DEFENSE') {
    const state = structuredClone(prevState);
    const events: GameEvent[] = [];
    state.players[actorId].autoMaxDefense = action.autoMaxDefense;

    // Se il giocatore era proprio in attesa di scegliere i dadi di difesa e riattiva autoMaxDefense, tira subito il massimo
    if (
      action.autoMaxDefense &&
      state.phase === 'DEFENSE_CHOICE' &&
      state.pendingDefense?.defenderId === actorId
    ) {
      const pending = state.pendingDefense;
      state.pendingDefense = null;
      executeSingleCombatRoll(
        state,
        pending.from,
        pending.to,
        pending.attackerDice,
        pending.maxDefenderDice,
        rng,
        events,
        nowMs
      );
    }

    return { ok: true, state, events };
  }

  if (prevState.phase === 'GAME_OVER') {
    return { ok: false, error: 'La partita è già terminata.' };
  }

  // Risposta del difensore durante DEFENSE_CHOICE
  if (action.type === 'DEFEND_DICE') {
    if (prevState.phase !== 'DEFENSE_CHOICE' || !prevState.pendingDefense) {
      return { ok: false, error: 'Nessuna scelta di difesa in corso.' };
    }
    const pending = prevState.pendingDefense;
    if (actorId !== pending.defenderId) {
      return { ok: false, error: 'Solo il difensore attaccato può scegliere i dadi di difesa.' };
    }
    if (
      !Number.isInteger(action.dice) ||
      action.dice < 1 ||
      action.dice > pending.maxDefenderDice
    ) {
      return {
        ok: false,
        error: `Numero di dadi difesa non valido (consentiti da 1 a ${pending.maxDefenderDice}).`,
      };
    }

    const state = structuredClone(prevState);
    const events: GameEvent[] = [];

    if (action.enableAutoMax) {
      state.players[actorId].autoMaxDefense = true;
    }

    state.pendingDefense = null;
    executeSingleCombatRoll(
      state,
      pending.from,
      pending.to,
      pending.attackerDice,
      action.dice,
      rng,
      events,
      nowMs
    );

    return { ok: true, state, events };
  }

  // Gestione Piazzamento Iniziale SIMULTANEO (tutti i giocatori piazzano insieme senza attendere il turno)
  if (
    prevState.phase === 'INITIAL_PLACEMENT' &&
    prevState.settings.initialPlacementMode === 'simultaneous' &&
    (action.type === 'PLACE_INITIAL' ||
      action.type === 'UNDO_INITIAL' ||
      action.type === 'CONFIRM_INITIAL_PLACEMENT')
  ) {
    const state = structuredClone(prevState);
    const events: GameEvent[] = [];
    const player = state.players[actorId];

    if (action.type === 'PLACE_INITIAL') {
      if (player.initialPlacementDone) {
        return { ok: false, error: 'Hai già confermato il tuo piazzamento iniziale.' };
      }
      const terr = state.territories[action.territory];
      if (!terr || terr.ownerId !== actorId) {
        return { ok: false, error: 'Puoi piazzare armate solo su un tuo territorio.' };
      }
      if (
        !Number.isInteger(action.count) ||
        action.count < 1 ||
        action.count > player.reserveArmies
      ) {
        return {
          ok: false,
          error: `Puoi piazzare da 1 a ${player.reserveArmies} armate.`,
        };
      }

      terr.armies += action.count;
      player.reserveArmies -= action.count;
      return { ok: true, state, events };
    }

    if (action.type === 'UNDO_INITIAL') {
      if (player.initialPlacementDone) {
        return { ok: false, error: 'Hai già confermato il tuo piazzamento iniziale.' };
      }
      const terr = state.territories[action.territory];
      if (!terr || terr.ownerId !== actorId) {
        return { ok: false, error: 'Puoi modificare solo un tuo territorio.' };
      }
      const maxRemovable = terr.armies - 1;
      if (!Number.isInteger(action.count) || action.count < 1 || action.count > maxRemovable) {
        return {
          ok: false,
          error: 'Deve restare almeno 1 armata su ogni territorio.',
        };
      }

      terr.armies -= action.count;
      player.reserveArmies += action.count;
      return { ok: true, state, events };
    }

    // CONFIRM_INITIAL_PLACEMENT
    if (player.reserveArmies > 0) {
      return {
        ok: false,
        error: `Devi prima piazzare tutte le tue armate rimanenti (${player.reserveArmies}).`,
      };
    }
    if (!player.initialPlacementDone) {
      player.initialPlacementDone = true;
      pushLog(state, {
        timestamp: nowMs,
        type: 'setup',
        playerId: actorId,
        message: `${player.name} ha confermato lo schieramento iniziale.`,
      });
    }

    const allConfirmed = state.turnOrder.every(
      (pid) => state.players[pid].initialPlacementDone && state.players[pid].reserveArmies === 0
    );
    if (allConfirmed) {
      startNextPlayerTurn(state, null, events, nowMs);
    }

    return { ok: true, state, events };
  }

  // Tutte le altre azioni spettano esclusivamente al giocatore di turno
  if (actorId !== prevState.currentTurnPlayerId) {
    return { ok: false, error: 'Non è il tuo turno.' };
  }

  if (prevState.phase === 'DEFENSE_CHOICE') {
    return { ok: false, error: 'In attesa che il difensore scelga i dadi.' };
  }

  const state = structuredClone(prevState);
  const events: GameEvent[] = [];
  const player = state.players[actorId];

  switch (action.type) {
    case 'PLACE_INITIAL': {
      if (state.phase !== 'INITIAL_PLACEMENT') {
        return { ok: false, error: 'Il piazzamento iniziale è già terminato.' };
      }
      const terr = state.territories[action.territory];
      if (!terr || terr.ownerId !== actorId) {
        return { ok: false, error: 'Puoi piazzare armate solo su un tuo territorio.' };
      }
      const remainingInSlice = Math.min(3 - state.initialPlacedThisSlice, player.reserveArmies);
      if (
        !Number.isInteger(action.count) ||
        action.count < 1 ||
        action.count > remainingInSlice
      ) {
        return {
          ok: false,
          error: `Puoi piazzare da 1 a ${remainingInSlice} armate in questo giro.`,
        };
      }

      terr.armies += action.count;
      player.reserveArmies -= action.count;
      state.initialPlacedThisSlice += action.count;

      pushLog(state, {
        timestamp: nowMs,
        type: 'setup',
        playerId: actorId,
        message: `${player.name} piazza +${action.count} su ${TERRITORY_BY_ID[action.territory].name}.`,
      });

      // Se ha piazzato 3 armate nel giro corrente o ha esaurito la riserva, passa al prossimo giocatore con riserva > 0
      if (state.initialPlacedThisSlice >= 3 || player.reserveArmies === 0) {
        state.initialPlacedThisSlice = 0;
        const order = state.turnOrder;
        const curIdx = order.indexOf(actorId);
        let nextWithReserve: string | null = null;
        for (let offset = 1; offset <= order.length; offset++) {
          const candidate = order[(curIdx + offset) % order.length];
          if (state.players[candidate].reserveArmies > 0) {
            nextWithReserve = candidate;
            break;
          }
        }

        if (nextWithReserve) {
          state.currentTurnPlayerId = nextWithReserve;
        } else {
          // Tutte le riserve iniziali sono esaurite -> inizia il Turno 1 dal primo giocatore!
          for (const pid of order) {
            state.players[pid].initialPlacementDone = true;
          }
          startNextPlayerTurn(state, null, events, nowMs);
        }
      }

      return { ok: true, state, events };
    }

    case 'TRADE_CARDS': {
      if (state.phase !== 'REINFORCE') {
        return { ok: false, error: 'Puoi scambiare un tris solo nella fase di Rinforzo.' };
      }
      const { cardIds } = action;
      for (const cid of cardIds) {
        if (!player.hand.includes(cid)) {
          return { ok: false, error: 'Non possiedi tutte le carte selezionate.' };
        }
      }

      const ownedSet = new Set(getPlayerOwnedTerritories(state.territories, actorId));
      const evalResult = evaluateTris(cardIds, ownedSet);
      if (!evalResult.valid) {
        return { ok: false, error: evalResult.reason ?? 'Tris non valido.' };
      }

      // Rimuovi carte dalla mano e mettile negli scarti
      player.hand = player.hand.filter((cid) => !cardIds.includes(cid));
      state.discardPile.push(...cardIds);
      player.reserveArmies += evalResult.totalArmies;

      events.push({
        type: 'TRIS_TRADED',
        playerId: actorId,
        cardIds,
        baseArmies: evalResult.baseArmies,
        territoryBonusArmies: evalResult.territoryBonusArmies,
        totalArmies: evalResult.totalArmies,
      });

      const bonusText =
        evalResult.territoryBonusArmies > 0
          ? ` (+${evalResult.baseArmies} tris +${evalResult.territoryBonusArmies} territori posseduti)`
          : '';
      pushLog(state, {
        timestamp: nowMs,
        type: 'tris',
        playerId: actorId,
        message: `🃏 ${player.name} gioca un Tris (${evalResult.label}): +${evalResult.totalArmies} armate${bonusText}!`,
      });

      return { ok: true, state, events };
    }

    case 'DISCARD_CARD': {
      if (state.phase !== 'REINFORCE') {
        return { ok: false, error: 'Puoi scartare carte solo nella fase di Rinforzo.' };
      }
      if (!state.settings.allowDiscardCards) {
        return { ok: false, error: 'Lo scarto delle carte non è consentito in questa partita.' };
      }
      const cardIndex = player.hand.indexOf(action.cardId);
      if (cardIndex === -1) {
        return { ok: false, error: 'La carta selezionata non appartiene alla tua mano.' };
      }

      player.hand.splice(cardIndex, 1);
      state.discardPile.push(action.cardId);

      events.push({
        type: 'CARD_DISCARDED',
        playerId: actorId,
        cardId: action.cardId,
      });

      pushLog(state, {
        timestamp: nowMs,
        type: 'card',
        playerId: actorId,
        message: `🗑️ ${player.name} scarta una carta armata.`,
      });

      return { ok: true, state, events };
    }

    case 'PLACE_REINFORCEMENT': {
      if (state.phase !== 'REINFORCE') {
        return { ok: false, error: 'Non sei nella fase di Rinforzo.' };
      }
      if (player.hand.length >= 5) {
        return {
          ok: false,
          error: 'Hai 5 o più carte: devi obbligatoriamente scambiare un Tris prima di piazzare i rinforzi.',
        };
      }
      const terr = state.territories[action.territory];
      if (!terr || terr.ownerId !== actorId) {
        return { ok: false, error: 'Puoi rinforzare solo un tuo territorio.' };
      }
      if (
        !Number.isInteger(action.count) ||
        action.count < 1 ||
        action.count > player.reserveArmies
      ) {
        return {
          ok: false,
          error: `Numero di armate non valido (disponibili: ${player.reserveArmies}).`,
        };
      }

      terr.armies += action.count;
      player.reserveArmies -= action.count;

      pushLog(state, {
        timestamp: nowMs,
        type: 'reinforce',
        playerId: actorId,
        message: `${player.name} rinforza ${TERRITORY_BY_ID[action.territory].name} (+${action.count}).`,
      });

      if (isObjectiveCompleted(state, actorId)) {
        declareVictory(state, actorId, events, nowMs);
        return { ok: true, state, events };
      }

      // Passa automaticamente ad ATTACK solo se non restano armate, ha < 5 carte E NON ha un tris valido disponibile
      if (
        player.reserveArmies === 0 &&
        player.hand.length < 5 &&
        !hasValidTris(player.hand)
      ) {
        state.phase = 'ATTACK';
      }

      return { ok: true, state, events };
    }

    case 'END_REINFORCE': {
      if (state.phase !== 'REINFORCE') {
        return { ok: false, error: 'Non sei nella fase di Rinforzo.' };
      }
      if (player.hand.length >= 5) {
        return { ok: false, error: 'Con 5 o più carte lo scambio del Tris è obbligatorio.' };
      }
      if (player.reserveArmies > 0) {
        return { ok: false, error: 'Devi prima piazzare tutte le armate di rinforzo.' };
      }
      state.phase = 'ATTACK';
      return { ok: true, state, events };
    }

    case 'ATTACK': {
      if (state.phase !== 'ATTACK') {
        return { ok: false, error: 'Non sei nella fase di Attacco.' };
      }
      const fromTerr = state.territories[action.from];
      const toTerr = state.territories[action.to];
      if (!fromTerr || !toTerr) {
        return { ok: false, error: 'Territorio non valido.' };
      }
      if (fromTerr.ownerId !== actorId) {
        return { ok: false, error: 'Il territorio di partenza non ti appartiene.' };
      }
      if (toTerr.ownerId === actorId) {
        return { ok: false, error: 'Non puoi attaccare un tuo territorio.' };
      }
      if (!areAdjacent(action.from, action.to)) {
        return { ok: false, error: 'I due territori non sono confinanti.' };
      }
      if (fromTerr.armies < 2) {
        return { ok: false, error: 'Servono almeno 2 armate per attaccare.' };
      }
      const allowedAttDice = maxAttackerDice(fromTerr.armies);
      if (!Number.isInteger(action.dice) || action.dice < 1 || action.dice > allowedAttDice) {
        return {
          ok: false,
          error: `Numero di dadi attacco non valido (max ${allowedAttDice}).`,
        };
      }

      const defender = state.players[toTerr.ownerId];
      const maxDiceChosen = action.dice;
      const stopAtArmies = action.blitz
        ? Math.max(1, Math.trunc(action.blitzStopAtArmies ?? 1))
        : 1;

      if (action.blitz && fromTerr.armies <= stopAtArmies) {
        return {
          ok: false,
          error: `Il territorio ha già ${fromTerr.armies} armate (soglia di arresto Blitz: ≤ ${stopAtArmies}).`,
        };
      }

      // Ciclo unificato per Lancio Singolo (maxRolls = 1) e Blitz (maxRolls = 500):
      // ad ogni iterazione ricalcola i dadi effettivi rispettando action.dice scelto dall'utente,
      // controlla eventuale difesa manuale e lancia dadi freschi tramite executeSingleCombatRoll -> resolveSingleRoll.
      const maxRolls = action.blitz ? 500 : 1;
      let rollsExecuted = 0;

      while (
        rollsExecuted < maxRolls &&
        state.phase === 'ATTACK' &&
        state.territories[action.from].ownerId === actorId &&
        state.territories[action.to].ownerId === defender.id &&
        state.territories[action.from].armies > stopAtArmies &&
        state.territories[action.from].armies >= 2 &&
        state.territories[action.to].armies >= 1
      ) {
        const curFromArmies = state.territories[action.from].armies;
        const curToArmies = state.territories[action.to].armies;
        const effAttDice = Math.min(
          maxDiceChosen,
          maxAttackerDice(curFromArmies)
        ) as 1 | 2 | 3;

        // Se il difensore ha scelta manuale attiva (umano, connesso, >= 2 armate):
        // fermati subito prima del lancio chiedendo i dadi al difensore (timer 15s)
        if (shouldRequireManualDefense(defender, curToArmies)) {
          const maxDef = maxDefenderDice(curToArmies) as 2 | 3;
          const pendingDefense = {
            from: action.from,
            to: action.to,
            attackerId: actorId,
            defenderId: defender.id,
            attackerDice: effAttDice,
            maxDefenderDice: maxDef,
            blitzRequested: Boolean(action.blitz),
            deadlineMs: nowMs + DEFENSE_CHOICE_TIMEOUT_MS,
          };
          state.pendingDefense = pendingDefense;
          state.phase = 'DEFENSE_CHOICE';
          events.push({ type: 'DEFENSE_REQUESTED', pendingDefense });
          break;
        }

        const effDefDice = maxDefenderDice(curToArmies) as 1 | 2 | 3;
        rollsExecuted++;
        executeSingleCombatRoll(
          state,
          action.from,
          action.to,
          effAttDice,
          effDefDice,
          rng,
          events,
          nowMs
        );
      }

      return { ok: true, state, events };
    }

    case 'MOVE_AFTER_CONQUEST': {
      if (state.phase !== 'CONQUEST_MOVE' || !state.pendingConquest) {
        return { ok: false, error: 'Nessuno spostamento post-conquista in sospeso.' };
      }
      const { from, to, minArmies, maxArmies } = state.pendingConquest;
      if (
        !Number.isInteger(action.count) ||
        action.count < minArmies ||
        action.count > maxArmies
      ) {
        return {
          ok: false,
          error: `Devi spostare tra ${minArmies} e ${maxArmies} armate.`,
        };
      }

      state.territories[from].armies -= action.count;
      state.territories[to].armies = action.count;
      state.pendingConquest = null;
      state.phase = 'ATTACK';

      pushLog(state, {
        timestamp: nowMs,
        type: 'conquest',
        playerId: actorId,
        message: `${player.name} sposta ${action.count} armate su ${TERRITORY_BY_ID[to].name}.`,
      });

      if (isObjectiveCompleted(state, actorId)) {
        declareVictory(state, actorId, events, nowMs);
      }

      return { ok: true, state, events };
    }

    case 'END_ATTACK': {
      if (state.phase !== 'ATTACK') {
        return { ok: false, error: 'Puoi terminare gli attacchi solo nella fase di Attacco.' };
      }
      drawCardIfEligible(state, actorId, rng, events, nowMs);
      state.phase = 'FORTIFY';
      return { ok: true, state, events };
    }

    case 'FORTIFY': {
      if (state.phase !== 'FORTIFY') {
        return { ok: false, error: 'Non sei nella fase di Spostamento strategico.' };
      }
      if (state.fortifyUsedThisTurn) {
        return { ok: false, error: 'Hai già effettuato lo spostamento strategico in questo turno.' };
      }
      if (action.from === action.to) {
        return { ok: false, error: 'Seleziona due territori distinti.' };
      }
      const fromTerr = state.territories[action.from];
      const toTerr = state.territories[action.to];
      if (!fromTerr || !toTerr || fromTerr.ownerId !== actorId || toTerr.ownerId !== actorId) {
        return { ok: false, error: 'Entrambi i territori devono appartenerti.' };
      }
      if (!areAdjacent(action.from, action.to)) {
        return {
          ok: false,
          error: 'Lo spostamento strategico è consentito solo tra territori direttamente confinanti.',
        };
      }
      if (
        !Number.isInteger(action.count) ||
        action.count < 1 ||
        action.count > fromTerr.armies - 1
      ) {
        return {
          ok: false,
          error: 'Devi lasciare almeno 1 armata nel territorio di partenza.',
        };
      }

      fromTerr.armies -= action.count;
      toTerr.armies += action.count;
      state.fortifyUsedThisTurn = true;

      pushLog(state, {
        timestamp: nowMs,
        type: 'fortify',
        playerId: actorId,
        message: `${player.name} sposta ${action.count} armate da ${TERRITORY_BY_ID[action.from].name} a ${TERRITORY_BY_ID[action.to].name}.`,
      });

      if (isObjectiveCompleted(state, actorId)) {
        declareVictory(state, actorId, events, nowMs);
      }

      return { ok: true, state, events };
    }

    case 'UNDO_INITIAL':
    case 'CONFIRM_INITIAL_PLACEMENT': {
      return {
        ok: false,
        error: 'Azione disponibile solo nel piazzamento iniziale simultaneo.',
      };
    }

    case 'SKIP_FORTIFY':
    case 'END_TURN': {
      if (state.phase === 'ATTACK' && action.type === 'END_TURN') {
        drawCardIfEligible(state, actorId, rng, events, nowMs);
        startNextPlayerTurn(state, actorId, events, nowMs);
        return { ok: true, state, events };
      }
      if (state.phase !== 'FORTIFY') {
        return { ok: false, error: 'Non puoi terminare il turno in questa fase.' };
      }
      startNextPlayerTurn(state, actorId, events, nowMs);
      return { ok: true, state, events };
    }
  }
}
