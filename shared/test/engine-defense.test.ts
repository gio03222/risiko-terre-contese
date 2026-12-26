import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  ALL_TERRITORY_IDS,
  DEFENSE_CHOICE_TIMEOUT_MS,
  applyAction,
  chooseBotAction,
  createInitialGameState,
  createPlayerView,
  getInitialArmiesCount,
  getPlayerOwnedTerritories,
  type GameState,
} from '../src/index.js';

function makeRng(seed = 12345) {
  let s = seed >>> 0;
  return (min: number, max: number) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return min + (s % (max - min + 1));
  };
}

describe('Motore di gioco, stato DEFENSE_CHOICE (autoMaxDefense) e simulazione Bot', () => {
  it('assegna le armate iniziali corrette (35/30/25/20) e gestisce il piazzamento iniziale a blocchi di 3', () => {
    expect(getInitialArmiesCount(3)).toBe(35);
    expect(getInitialArmiesCount(4)).toBe(30);
    expect(getInitialArmiesCount(5)).toBe(25);
    expect(getInitialArmiesCount(6)).toBe(20);

    const rng = makeRng(1);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'P1', color: 'red', isBot: false },
        { id: 'p2', name: 'P2', color: 'blue', isBot: false },
        { id: 'p3', name: 'P3', color: 'green', isBot: false },
      ],
      rng,
      { shuffleTurnOrder: false }
    );

    expect(state.phase).toBe('INITIAL_PLACEMENT');
    expect(state.players.p1.reserveArmies).toBe(35 - 14);

    const p1Terr = getPlayerOwnedTerritories(state.territories, 'p1')[0];
    // Rifiuta piazzamento > 3 nello stesso giro
    const invalidRes = applyAction(
      state,
      'p1',
      { type: 'PLACE_INITIAL', territory: p1Terr, count: 4 },
      rng
    );
    expect(invalidRes.ok).toBe(false);

    // Piazzando 3 armate passa automaticamente a p2
    const okRes = applyAction(
      state,
      'p1',
      { type: 'PLACE_INITIAL', territory: p1Terr, count: 3 },
      rng
    );
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      state = okRes.state;
      expect(state.currentTurnPlayerId).toBe('p2');
      expect(state.players.p1.reserveArmies).toBe(18);
    }
  });

  it('gestisce autoMaxDefense=true (default) e autoMaxDefense=false con DEFENSE_CHOICE, casi automatici e blitz', () => {
    const rng = makeRng(7);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'Attaccante', color: 'red', isBot: false },
        { id: 'p2', name: 'Difensore', color: 'blue', isBot: false, autoMaxDefense: false },
        { id: 'p3', name: 'Bot', color: 'green', isBot: true, autoMaxDefense: false },
      ],
      rng,
      { shuffleTurnOrder: false }
    );

    // Porta lo stato direttamente in fase ATTACK per p1
    state.phase = 'ATTACK';
    state.turnNumber = 1;
    state.currentTurnPlayerId = 'p1';
    state.players.p1.objectiveId = 'obj_24_territories';

    // Assicura che p2 e p3 abbiano altri territori così non vengono eliminati subito
    for (const tid of ALL_TERRITORY_IDS) {
      state.territories[tid] = { ownerId: 'p2', armies: 2 };
    }
    state.territories.alaska = { ownerId: 'p1', armies: 6 };
    state.territories.alberta = { ownerId: 'p2', armies: 3 }; // umano connesso, autoMaxDefense=false, 3 armate
    state.territories.territori_del_nord_ovest = { ownerId: 'p2', armies: 1 }; // umano ma con 1 sola armata!
    state.territories.kamchatka = { ownerId: 'p3', armies: 3 }; // bot con autoMaxDefense=false!

    // 1) Caso automatico: difensore umano con 1 sola armata -> tira subito senza DEFENSE_CHOICE!
    const fixedWinRng = (() => {
      const vals = [6, 6, 6, 1];
      let i = 0;
      return () => vals[i++ % vals.length];
    })();
    const auto1Army = applyAction(
      state,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'territori_del_nord_ovest', dice: 3 },
      fixedWinRng
    );
    expect(auto1Army.ok).toBe(true);
    if (auto1Army.ok) {
      // Conquistato (da 6 armate con 3 dadi -> min=3, max=5 -> CONQUEST_MOVE, NON DEFENSE_CHOICE)
      expect(auto1Army.state.phase).toBe('CONQUEST_MOVE');
    }

    // 2) Caso automatico: difensore BOT -> tira subito anche se autoMaxDefense=false!
    const autoBot = applyAction(
      state,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'kamchatka', dice: 3 },
      rng
    );
    expect(autoBot.ok).toBe(true);
    if (autoBot.ok) {
      expect(autoBot.state.phase).not.toBe('DEFENSE_CHOICE');
    }

    // 3) Caso automatico: difensore umano DISCONNESSO -> tira subito senza attendere!
    const disconnectedState = structuredClone(state);
    disconnectedState.players.p2.connected = false;
    const autoDisc = applyAction(
      disconnectedState,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 3 },
      rng
    );
    expect(autoDisc.ok).toBe(true);
    if (autoDisc.ok) {
      expect(autoDisc.state.phase).not.toBe('DEFENSE_CHOICE');
    }

    // 4) Caso MANUALE + BLITZ: difensore umano connesso con >=2 armate e autoMaxDefense=false:
    // anche richiedendo blitz=true, il motore si ferma al singolo lancio in DEFENSE_CHOICE con deadline 15s!
    const now = 1_000_000;
    const manualRes = applyAction(
      state,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 3, blitz: true },
      rng,
      now
    );
    expect(manualRes.ok).toBe(true);
    if (!manualRes.ok) return;
    state = manualRes.state;
    expect(state.phase).toBe('DEFENSE_CHOICE');
    expect(state.pendingDefense).toEqual({
      from: 'alaska',
      to: 'alberta',
      attackerId: 'p1',
      defenderId: 'p2',
      attackerDice: 3,
      maxDefenderDice: 3,
      blitzRequested: true,
      deadlineMs: now + DEFENSE_CHOICE_TIMEOUT_MS,
    });

    // L'attaccante non può tirare i dadi al posto del difensore
    expect(applyAction(state, 'p1', { type: 'DEFEND_DICE', dice: 2 }, rng).ok).toBe(false);

    // Il difensore sceglie di tirare 1 solo dado (pur avendo 3 armate) e riattiva enableAutoMax
    const defendRes = applyAction(
      state,
      'p2',
      { type: 'DEFEND_DICE', dice: 1, enableAutoMax: true },
      () => 4
    );
    expect(defendRes.ok).toBe(true);
    if (defendRes.ok) {
      expect(defendRes.state.phase).toBe('ATTACK');
      expect(defendRes.state.pendingDefense).toBeNull();
      expect(defendRes.state.lastDiceRoll?.defenderRolls.length).toBe(1);
      expect(defendRes.state.players.p2.autoMaxDefense).toBe(true);
    }
  });

  it('impone lo scambio obbligatorio con >= 5 carte, pesca max 1 carta a fine attacco ed eredita le carte su eliminazione', () => {
    const rng = makeRng(99);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'P1', color: 'red', isBot: false },
        { id: 'p2', name: 'P2', color: 'blue', isBot: false },
        { id: 'p3', name: 'P3', color: 'green', isBot: false },
      ],
      rng,
      { shuffleTurnOrder: false }
    );

    // Fase REINFORCE con 5 carte -> non permette PLACE_REINFORCEMENT prima di scambiare un tris
    state.phase = 'REINFORCE';
    state.turnNumber = 1;
    state.currentTurnPlayerId = 'p1';
    state.players.p1.reserveArmies = 4;
    state.players.p1.hand = ALL_CARDS.slice(0, 5).map((c) => c.id);
    const p1Owned = getPlayerOwnedTerritories(state.territories, 'p1')[0];

    const blockedPlace = applyAction(
      state,
      'p1',
      { type: 'PLACE_REINFORCEMENT', territory: p1Owned, count: 1 },
      rng
    );
    expect(blockedPlace.ok).toBe(false);

    // Eliminazione ed eredità carte + filtro segreti createPlayerView
    state.phase = 'ATTACK';
    state.players.p1.hand = [];
    state.players.p1.objectiveId = 'obj_na_af'; // così non vince subito eliminando p2
    state.players.p2.hand = ['card_alaska', 'card_brasile'];

    for (const tid of ALL_TERRITORY_IDS) {
      state.territories[tid] = { ownerId: 'p3', armies: 2 };
    }
    state.territories.alaska = { ownerId: 'p1', armies: 5 };
    state.territories.alberta = { ownerId: 'p2', armies: 1 }; // unico territorio di p2!

    // Verifica segretezza prima della fine: p1 non vede mano né obiettivo di p2/p3
    const p1View = createPlayerView(state, 'p1');
    const p2InView = p1View.players.find((p) => p.id === 'p2')!;
    expect(p2InView.cardCount).toBe(2);
    expect(p2InView.revealedObjective).toBeUndefined();

    // p1 conquista l'ultimo territorio di p2
    const rollSeq = [6, 6, 6, 1];
    let ri = 0;
    const winRoll = () => rollSeq[ri++ % rollSeq.length];

    const attRes = applyAction(
      state,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 3 },
      winRoll
    );
    expect(attRes.ok).toBe(true);
    if (!attRes.ok) return;
    state = attRes.state;
    expect(state.players.p2.eliminated).toBe(true);
    expect(state.players.p1.hand).toEqual(['card_alaska', 'card_brasile']);

    // Completa spostamento post-conquista e termina attacco -> pesca 1 ulteriore carta
    if (state.phase === 'CONQUEST_MOVE') {
      const mv = applyAction(state, 'p1', { type: 'MOVE_AFTER_CONQUEST', count: 3 }, rng);
      expect(mv.ok).toBe(true);
      if (mv.ok) state = mv.state;
    }
    const endAtt = applyAction(state, 'p1', { type: 'END_ATTACK' }, rng);
    expect(endAtt.ok).toBe(true);
    if (endAtt.ok) {
      expect(endAtt.state.phase).toBe('FORTIFY');
      expect(endAtt.state.players.p1.hand.length).toBe(3);
    }
  });

  it('simula una partita tra 4 Bot attraverso piazzamento iniziale e più turni completi senza errori', () => {
    const rng = makeRng(2026);
    let state: GameState = createInitialGameState(
      [
        { id: 'b1', name: 'Bot Rosso', color: 'red', isBot: true },
        { id: 'b2', name: 'Bot Nero', color: 'black', isBot: true },
        { id: 'b3', name: 'Bot Blu', color: 'blue', isBot: true },
        { id: 'b4', name: 'Bot Giallo', color: 'yellow', isBot: true },
      ],
      rng
    );

    let steps = 0;
    while (state.phase !== 'GAME_OVER' && steps < 600) {
      const actorId =
        state.phase === 'DEFENSE_CHOICE' && state.pendingDefense
          ? state.pendingDefense.defenderId
          : state.currentTurnPlayerId;
      const action = chooseBotAction(state, actorId);
      expect(action).not.toBeNull();
      const res = applyAction(state, actorId, action!, rng);
      expect(res.ok).toBe(true);
      if (res.ok) {
        state = res.state;
      }
      steps++;
    }

    expect(state.turnNumber).toBeGreaterThanOrEqual(2);
  });

  it('supporta il piazzamento iniziale SIMULTANEO (tutti insieme, UNDO_INITIAL e passaggio automatico a REINFORCE)', () => {
    const rng = makeRng(404);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'P1', color: 'red', isBot: false },
        { id: 'p2', name: 'P2', color: 'blue', isBot: false },
        { id: 'p3', name: 'P3', color: 'green', isBot: false },
      ],
      rng,
      { shuffleTurnOrder: false, settings: { initialPlacementMode: 'simultaneous' } }
    );

    expect(state.phase).toBe('INITIAL_PLACEMENT');
    const p1Terr = getPlayerOwnedTerritories(state.territories, 'p1')[0];
    const p2Terr = getPlayerOwnedTerritories(state.territories, 'p2')[0];
    const p3Terr = getPlayerOwnedTerritories(state.territories, 'p3')[0];

    // p2 e p3 possono piazzare TUTTE le loro 21 armate subito anche mentre currentTurnPlayerId è p1!
    let res = applyAction(
      state,
      'p2',
      { type: 'PLACE_INITIAL', territory: p2Terr, count: 21 },
      rng
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    state = res.state;

    // p2 può rimuovere armate con UNDO_INITIAL prima di confermare (ma non sotto 1 armata)
    const undoRes = applyAction(
      state,
      'p2',
      { type: 'UNDO_INITIAL', territory: p2Terr, count: 5 },
      rng
    );
    expect(undoRes.ok).toBe(true);
    if (!undoRes.ok) return;
    state = undoRes.state;
    expect(state.players.p2.reserveArmies).toBe(5);

    // Non può confermare finché ha armate in riserva
    expect(applyAction(state, 'p2', { type: 'CONFIRM_INITIAL_PLACEMENT' }, rng).ok).toBe(false);

    // Rimette le 5 armate e conferma
    res = applyAction(state, 'p2', { type: 'PLACE_INITIAL', territory: p2Terr, count: 5 }, rng);
    expect(res.ok).toBe(true);
    if (res.ok) state = res.state;
    res = applyAction(state, 'p2', { type: 'CONFIRM_INITIAL_PLACEMENT' }, rng);
    expect(res.ok).toBe(true);
    if (res.ok) state = res.state;
    expect(state.players.p2.initialPlacementDone).toBe(true);
    expect(state.phase).toBe('INITIAL_PLACEMENT'); // p1 e p3 non hanno ancora confermato

    // p3 piazza tutto e conferma
    res = applyAction(state, 'p3', { type: 'PLACE_INITIAL', territory: p3Terr, count: 21 }, rng);
    if (res.ok) state = res.state;
    res = applyAction(state, 'p3', { type: 'CONFIRM_INITIAL_PLACEMENT' }, rng);
    if (res.ok) state = res.state;
    expect(state.phase).toBe('INITIAL_PLACEMENT');

    // p1 piazza tutto e conferma -> tutti hanno confermato -> col default skipFirstTurnReinforce=true passa subito al Turno 1 ATTACK!
    res = applyAction(state, 'p1', { type: 'PLACE_INITIAL', territory: p1Terr, count: 21 }, rng);
    if (res.ok) state = res.state;
    res = applyAction(state, 'p1', { type: 'CONFIRM_INITIAL_PLACEMENT' }, rng);
    expect(res.ok).toBe(true);
    if (res.ok) {
      state = res.state;
      expect(state.phase).toBe('ATTACK');
      expect(state.turnNumber).toBe(1);
      expect(state.currentTurnPlayerId).toBe('p1');
      expect(state.players.p1.reserveArmies).toBe(0);
    }
  });
});
