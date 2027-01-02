import { describe, expect, it } from 'vitest';
import {
  ALL_TERRITORY_IDS,
  WORLD_DOMINATION_OBJECTIVE,
  applyAction,
  chooseBotAction,
  createInitialGameState,
  getInitialArmiesCount,
  getPlayerOwnedTerritories,
  type BotDifficulty,
  type GameState,
} from '../src/index.js';

function makeRng(seed: number) {
  let s = seed >>> 0;
  return (min: number, max: number) => {
    if (min >= max) return min;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return min + Math.floor(u * (max - min + 1));
  };
}

function countTotalCards(state: GameState): number {
  const inHands = Object.values(state.players).reduce((acc, p) => acc + p.hand.length, 0);
  return state.deck.length + state.discardPile.length + inHands;
}

describe('Modalità 1 vs 1 — Conquista del Mondo (gameMode: duel)', () => {
  it('inizializza 2 giocatori con 21 territori a testa, 40 armate totali (19 in riserva), obiettivo WORLD_DOMINATION e completa il piazzamento iniziale (6 giri da 3 + ultimo giro da 1) senza residui', () => {
    expect(getInitialArmiesCount(2, 'duel')).toBe(40);
    expect(() => getInitialArmiesCount(3, 'duel')).toThrow();
    expect(() => getInitialArmiesCount(2, 'classic')).toThrow();

    const rng = makeRng(2027);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'Gioele', color: 'red', isBot: false },
        { id: 'p2', name: 'Rivale', color: 'blue', isBot: false },
      ],
      rng,
      {
        shuffleTurnOrder: false,
        settings: {
          gameMode: 'duel',
          initialPlacementMode: 'turns',
          skipFirstTurnReinforce: true,
        },
      }
    );

    const p1Terrs = getPlayerOwnedTerritories(state.territories, 'p1');
    const p2Terrs = getPlayerOwnedTerritories(state.territories, 'p2');
    expect(p1Terrs).toHaveLength(21);
    expect(p2Terrs).toHaveLength(21);
    expect(state.players.p1.reserveArmies).toBe(19);
    expect(state.players.p2.reserveArmies).toBe(19);
    expect(state.players.p1.objectiveId).toBe(WORLD_DOMINATION_OBJECTIVE.id);
    expect(state.players.p2.objectiveId).toBe(WORLD_DOMINATION_OBJECTIVE.id);
    expect(countTotalCards(state)).toBe(44);

    // Completa i 7 giri di piazzamento iniziale per ciascun giocatore (6 x 3 armate + 1 x 1 armata = 19)
    const sliceSizesByPlayer: Record<string, number[]> = { p1: [], p2: [] };
    let guard = 0;
    while (state.phase === 'INITIAL_PLACEMENT' && guard < 30) {
      guard++;
      const curId = state.currentTurnPlayerId;
      const curPlayer = state.players[curId];
      const maxSlice = Math.min(3 - state.initialPlacedThisSlice, curPlayer.reserveArmies);
      expect(maxSlice).toBeGreaterThanOrEqual(1);
      expect(maxSlice).toBeLessThanOrEqual(3);
      sliceSizesByPlayer[curId].push(maxSlice);

      const myTerr = getPlayerOwnedTerritories(state.territories, curId)[0];
      const res = applyAction(
        state,
        curId,
        { type: 'PLACE_INITIAL', territory: myTerr, count: maxSlice },
        rng
      );
      expect(res.ok).toBe(true);
      if (res.ok) state = res.state;
    }

    // Verifica esatta dei 6 giri da 3 + 1 ultimo giro da 1 (totale 19 armate)
    expect(sliceSizesByPlayer.p1).toEqual([3, 3, 3, 3, 3, 3, 1]);
    expect(sliceSizesByPlayer.p2).toEqual([3, 3, 3, 3, 3, 3, 1]);
    expect(state.players.p1.reserveArmies).toBe(0);
    expect(state.players.p2.reserveArmies).toBe(0);

    const p1TotalArmies = getPlayerOwnedTerritories(state.territories, 'p1').reduce(
      (s, t) => s + state.territories[t].armies,
      0
    );
    const p2TotalArmies = getPlayerOwnedTerritories(state.territories, 'p2').reduce(
      (s, t) => s + state.territories[t].armies,
      0
    );
    expect(p1TotalArmies).toBe(40);
    expect(p2TotalArmies).toBe(40);
    expect(state.turnNumber).toBe(1);
    expect(state.phase).toBe('ATTACK'); // skipFirstTurnReinforce = true
  });

  it('dichiara vittoria immediata a 42/42 territori senza crash su trasferimento carte o cambio turno verso il giocatore eliminato', () => {
    const rng = makeRng(4242);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'Conquistatore', color: 'red', isBot: false },
        { id: 'p2', name: 'UltimoBaluardo', color: 'black', isBot: false },
      ],
      rng,
      {
        shuffleTurnOrder: false,
        settings: { gameMode: 'duel' },
      }
    );

    // Assegna 41 territori a p1 e 1 solo territorio (Alberta, 1 armata) a p2
    for (const tid of ALL_TERRITORY_IDS) {
      state.territories[tid] = { ownerId: 'p1', armies: 2 };
    }
    state.territories.alaska = { ownerId: 'p1', armies: 15 };
    state.territories.alberta = { ownerId: 'p2', armies: 1 };
    state.players.p1.reserveArmies = 0;
    state.players.p2.reserveArmies = 0;

    // Dai a p2 3 carte reali dal mazzo per verificare il trasferimento carte pulito sull'eliminazione finale
    const p2Cards = state.deck.splice(0, 3);
    state.players.p2.hand.push(...p2Cards);
    expect(countTotalCards(state)).toBe(44);

    state.phase = 'ATTACK';
    state.turnNumber = 5;
    state.currentTurnPlayerId = 'p1';

    // RNG forzato per far vincere subito l'attaccante al primo tiro (6 vs 1)
    const winRollRng = (min: number, max: number) => {
      // Attaccante tira 3 dadi (primi 3 inviti -> max=6), difensore tira 1 dado (4° invito -> min=1)
      winRollRng.calls++;
      return winRollRng.calls <= 3 ? max : min;
    };
    winRollRng.calls = 0;

    const res = applyAction(
      state,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 3, blitz: false },
      winRollRng
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    state = res.state;

    // Vittoria istantanea con 42/42 territori!
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).toBe('p1');
    expect(state.players.p2.eliminated).toBe(true);
    expect(state.players.p2.eliminatedBy).toBe('p1');
    expect(state.players.p2.hand).toHaveLength(0);
    expect(state.players.p1.hand).toEqual(p2Cards);
    expect(countTotalCards(state)).toBe(44);
    expect(getPlayerOwnedTerritories(state.territories, 'p1')).toHaveLength(42);
    expect(state.territories.alberta.armies).toBeGreaterThanOrEqual(1);
    expect(res.events.some((e) => e.type === 'GAME_WON' && e.winnerId === 'p1')).toBe(true);
  });

  it('simula partite complete 1 vs 1 tra Bot (expert vs medium, hard vs medium, easy vs easy, con skipFirstTurnReinforce true/false) fino a 42/42 territori senza loop né mosse illegali', () => {
    const scenarios: Array<{
      b1: BotDifficulty;
      b2: BotDifficulty;
      skipFirstTurnReinforce: boolean;
      simultaneous: boolean;
      seed: number;
    }> = [
      { b1: 'expert', b2: 'medium', skipFirstTurnReinforce: true, simultaneous: false, seed: 3101 },
      { b1: 'expert', b2: 'medium', skipFirstTurnReinforce: false, simultaneous: true, seed: 3102 },
      { b1: 'hard', b2: 'easy', skipFirstTurnReinforce: true, simultaneous: false, seed: 3103 },
      { b1: 'easy', b2: 'easy', skipFirstTurnReinforce: true, simultaneous: false, seed: 3104 },
      { b1: 'easy', b2: 'easy', skipFirstTurnReinforce: false, simultaneous: true, seed: 3105 },
    ];

    for (const sc of scenarios) {
      const rng = makeRng(sc.seed);
      let state = createInitialGameState(
        [
          { id: 'bot1', name: `Bot ${sc.b1}`, color: 'purple', isBot: true, botDifficulty: sc.b1 },
          { id: 'bot2', name: `Bot ${sc.b2}`, color: 'yellow', isBot: true, botDifficulty: sc.b2 },
        ],
        rng,
        {
          settings: {
            gameMode: 'duel',
            skipFirstTurnReinforce: sc.skipFirstTurnReinforce,
            initialPlacementMode: sc.simultaneous ? 'simultaneous' : 'turns',
          },
        }
      );

      let steps = 0;
      const MAX_STEPS = 6000;
      while (state.phase !== 'GAME_OVER' && steps < MAX_STEPS) {
        steps++;
        if (
          state.phase === 'INITIAL_PLACEMENT' &&
          state.settings.initialPlacementMode === 'simultaneous'
        ) {
          const nextPid = state.turnOrder.find((pid) => !state.players[pid].initialPlacementDone)!;
          const act = chooseBotAction(state, nextPid, rng);
          expect(act).not.toBeNull();
          const r = applyAction(state, nextPid, act!, rng);
          expect(r.ok).toBe(true);
          if (r.ok) state = r.state;
          continue;
        }

        const activeId = state.currentTurnPlayerId;
        const act = chooseBotAction(state, activeId, rng);
        expect(act).not.toBeNull();
        const r = applyAction(state, activeId, act!, rng);
        expect(r.ok).toBe(true);
        if (r.ok) state = r.state;
      }

      expect(state.phase).toBe('GAME_OVER');
      expect(state.winnerId).not.toBeNull();
      expect(getPlayerOwnedTerritories(state.territories, state.winnerId!)).toHaveLength(42);
      expect(countTotalCards(state)).toBe(44);
    }
  });
});
