import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ALL_TERRITORY_IDS,
  applyAction,
  calculateBlitzOdds,
  createInitialGameState,
  getSingleRollOdds,
  maxAttackerDice,
  maxDefenderDice,
  resolveSingleRoll,
  type RandomIntFn,
} from '../src/index.js';

const csprng: RandomIntFn = (min, max) => {
  if (min >= max) return min;
  return crypto.randomInt(min, max + 1);
};

/** PRNG deterministico ad alta qualità (Mulberry32) per Monte Carlo riproducibile al 100% senza flakiness */
function makeMulberry32(seed: number): RandomIntFn {
  let state = seed >>> 0;
  return (min: number, max: number) => {
    if (min >= max) return min;
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return min + Math.floor(u * (max - min + 1));
  };
}

describe('Motore probabilità esatte RisiKo! italiano (shared/src/odds.ts)', () => {
  it('verifica le frazioni esatte note (1v1, 1v2, 1v3, 2v1, 3v1) e la somma probabilità = 1 per tutte le 9 coppie', () => {
    // Somma probabilità = 1 e somma perdite attese = min(dA, dD) su tutte le coppie {1,2,3} x {1,2,3}
    for (const dA of [1, 2, 3] as const) {
      for (const dD of [1, 2, 3] as const) {
        const odds = getSingleRollOdds(dA, dD);
        expect(odds.totalOutcomes).toBe(Math.pow(6, dA + dD));

        const totalCount = odds.outcomes.reduce((acc, o) => acc + o.count, 0);
        const probSum = odds.outcomes.reduce((acc, o) => acc + o.probability, 0);
        expect(totalCount).toBe(odds.totalOutcomes);
        expect(probSum).toBeCloseTo(1, 14);
        expect(odds.expectedAttackerLosses + odds.expectedDefenderLosses).toBeCloseTo(
          Math.min(dA, dD),
          14
        );
      }
    }

    // Valori esatti classici con pareggio al difensore e fino a 3 dadi difesa:
    // 1v1: 15/36
    const o11 = getSingleRollOdds(1, 1);
    expect(o11.probAtLeastOneDefenderLoss).toBeCloseTo(15 / 36, 14);
    expect(o11.outcomes.find((o) => o.defenderLosses === 1)?.count).toBe(15);

    // 1v2: 55/216
    const o12 = getSingleRollOdds(1, 2);
    expect(o12.probAtLeastOneDefenderLoss).toBeCloseTo(55 / 216, 14);
    expect(o12.outcomes.find((o) => o.defenderLosses === 1)?.count).toBe(55);

    // 1v3: 225/1296 = 25/144
    const o13 = getSingleRollOdds(1, 3);
    expect(o13.probAtLeastOneDefenderLoss).toBeCloseTo(25 / 144, 14);
    expect(o13.outcomes.find((o) => o.defenderLosses === 1)?.count).toBe(225);

    // 2v1: 125/216
    const o21 = getSingleRollOdds(2, 1);
    expect(o21.probAtLeastOneDefenderLoss).toBeCloseTo(125 / 216, 14);
    expect(o21.outcomes.find((o) => o.defenderLosses === 1)?.count).toBe(125);

    // 3v1: 855/1296 = 95/144
    const o31 = getSingleRollOdds(3, 1);
    expect(o31.probAtLeastOneDefenderLoss).toBeCloseTo(95 / 144, 14);
    expect(o31.outcomes.find((o) => o.defenderLosses === 1)?.count).toBe(855);

    // 3v3 italiano: 46.656 esiti esatti -> Att -3/Def 0 = 17.871, Att -2/Def -1 = 12.348, Att -1/Def -2 = 10.017, Att 0/Def -3 = 6.420
    const o33 = getSingleRollOdds(3, 3);
    expect(o33.totalOutcomes).toBe(46_656);
    expect(o33.outcomes.find((o) => o.defenderLosses === 0)?.count).toBe(17_871);
    expect(o33.outcomes.find((o) => o.defenderLosses === 1)?.count).toBe(12_348);
    expect(o33.outcomes.find((o) => o.defenderLosses === 2)?.count).toBe(10_017);
    expect(o33.outcomes.find((o) => o.defenderLosses === 3)?.count).toBe(6_420);
  });

  it('garantisce minMove === numero dadi lanciati nell’ultimo lancio vincente (10v1 con 1d, 2d, Blitz 1d e nessun bleed dopo Blitz 3d)', () => {
    const alwaysAttWinRng: RandomIntFn = (() => {
      // Restituisce sempre 6 per attaccante e 1 per difensore? Non sappiamo quanti dadi a priori,
      // quindi costruiamo un helper che fornisce [6, ..., 1, ...] oppure usiamo 6 per primi N e 1 per successivi:
      // Ancora più semplice: un generatore basato su sequenza esplicita per singolo test!
      return () => 6;
    })();
    void alwaysAttWinRng;

    const makeWinSequenceRng = (attDice: number, defDice: number): RandomIntFn => {
      const seq = [
        ...Array<number>(attDice).fill(6),
        ...Array<number>(defDice).fill(1),
      ];
      let idx = 0;
      return () => seq[idx++ % seq.length];
    };

    const base = createInitialGameState(
      [
        { id: 'p1', name: 'Att', color: 'red', isBot: false },
        { id: 'p2', name: 'Def', color: 'blue', isBot: false },
        { id: 'p3', name: 'Third', color: 'green', isBot: false },
      ],
      csprng,
      { shuffleTurnOrder: false }
    );
    for (const tid of ALL_TERRITORY_IDS) {
      base.territories[tid] = { ownerId: 'p3', armies: 3 };
    }
    base.phase = 'ATTACK';
    base.turnNumber = 2;
    base.currentTurnPlayerId = 'p1';
    base.players.p1.objectiveId = 'obj_24_territories';
    base.territories.brasile = { ownerId: 'p2', armies: 4 }; // mantiene p2 vivo

    // 1) 10 vs 1 con 1 SOLO DADO vincente -> minMove DEVE essere 1 e spostare 1 armata riesce!
    const s1 = structuredClone(base);
    s1.territories.alaska = { ownerId: 'p1', armies: 10 };
    s1.territories.alberta = { ownerId: 'p2', armies: 1 };

    const win1 = applyAction(
      s1,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 1 },
      makeWinSequenceRng(1, 1)
    );
    expect(win1.ok).toBe(true);
    if (!win1.ok) return;
    expect(win1.state.phase).toBe('CONQUEST_MOVE');
    expect(win1.state.pendingConquest).toEqual({
      from: 'alaska',
      to: 'alberta',
      minArmies: 1,
      maxArmies: 9,
    });
    const move1 = applyAction(win1.state, 'p1', { type: 'MOVE_AFTER_CONQUEST', count: 1 }, csprng);
    expect(move1.ok).toBe(true);
    if (move1.ok) {
      expect(move1.state.territories.alberta.armies).toBe(1);
      expect(move1.state.territories.alaska.armies).toBe(9);
    }

    // 2) Stesso scenario 10 vs 1 con 2 DADI vincente -> minMove === 2 (spostare 1 fallisce, 2 riesce)
    const s2 = structuredClone(base);
    s2.territories.alaska = { ownerId: 'p1', armies: 10 };
    s2.territories.alberta = { ownerId: 'p2', armies: 1 };

    const win2 = applyAction(
      s2,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 2 },
      makeWinSequenceRng(2, 1)
    );
    expect(win2.ok).toBe(true);
    if (!win2.ok) return;
    expect(win2.state.pendingConquest?.minArmies).toBe(2);
    expect(applyAction(win2.state, 'p1', { type: 'MOVE_AFTER_CONQUEST', count: 1 }, csprng).ok).toBe(
      false
    );
    expect(applyAction(win2.state, 'p1', { type: 'MOVE_AFTER_CONQUEST', count: 2 }, csprng).ok).toBe(
      true
    );

    // 3) Blitz precedente con 3 dadi seguito nello stesso turno da attacco manuale (e Blitz) con 1 dado -> nessun bleed di stato!
    let sChain = structuredClone(base);
    sChain.territories.alaska = { ownerId: 'p1', armies: 12 };
    sChain.territories.alberta = { ownerId: 'p2', armies: 3 };
    sChain.territories.territori_del_nord_ovest = { ownerId: 'p2', armies: 1 };
    sChain.territories.kamchatka = { ownerId: 'p2', armies: 2 };

    // Primo: Blitz con 3 dadi su Alberta (3v3 -> vince subito con [6,6,6] vs [1,1,1])
    const blitz3 = applyAction(
      sChain,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 3, blitz: true },
      makeWinSequenceRng(3, 3)
    );
    expect(blitz3.ok).toBe(true);
    if (!blitz3.ok) return;
    expect(blitz3.state.pendingConquest?.minArmies).toBe(3);
    const afterMove3 = applyAction(
      blitz3.state,
      'p1',
      { type: 'MOVE_AFTER_CONQUEST', count: 3 },
      csprng
    );
    expect(afterMove3.ok).toBe(true);
    if (!afterMove3.ok) return;
    sChain = afterMove3.state; // Alaska ha ora 9 armate

    // Secondo: Attacco manuale con 1 dado da Alaska (9) a Territori del Nord Ovest (1) -> minArmies DEVE essere 1!
    const singleAfterBlitz = applyAction(
      sChain,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'territori_del_nord_ovest', dice: 1 },
      makeWinSequenceRng(1, 1)
    );
    expect(singleAfterBlitz.ok).toBe(true);
    if (!singleAfterBlitz.ok) return;
    expect(singleAfterBlitz.state.pendingConquest?.minArmies).toBe(1);
    const afterMove1 = applyAction(
      singleAfterBlitz.state,
      'p1',
      { type: 'MOVE_AFTER_CONQUEST', count: 1 },
      csprng
    );
    expect(afterMove1.ok).toBe(true);
    if (!afterMove1.ok) return;
    sChain = afterMove1.state; // Alaska ha ora 8 armate

    // Terzo: Blitz con dice: 1 scelto dall'utente da Alaska (8) a Kamchatka (2) -> tira sempre 1 dado e minArmies === 1!
    const blitz1 = applyAction(
      sChain,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'kamchatka', dice: 1, blitz: true },
      (() => {
        // Round 1 (1v2): att [6] vs def [1, 1] -> def scende a 1
        // Round 2 (1v1): att [6] vs def [1] -> conquista!
        const seq = [6, 1, 1, 6, 1];
        let i = 0;
        return () => seq[i++ % seq.length];
      })()
    );
    expect(blitz1.ok).toBe(true);
    if (!blitz1.ok) return;
    expect(blitz1.state.pendingConquest?.minArmies).toBe(1);

    // 4) Verifica soglia sicurezza blitzStopAtArmies ("Ferma se resto con <= X")
    const sStop = structuredClone(base);
    sStop.territories.alaska = { ownerId: 'p1', armies: 10 };
    sStop.territories.alberta = { ownerId: 'p2', armies: 20 };
    // Attaccante perde sempre (tira 1 contro 6): con blitzStopAtArmies = 5 deve fermarsi appena scende a <= 5 (10 -> 7 -> 4)
    const stopped = applyAction(
      sStop,
      'p1',
      {
        type: 'ATTACK',
        from: 'alaska',
        to: 'alberta',
        dice: 3,
        blitz: true,
        blitzStopAtArmies: 5,
      },
      makeWinSequenceRng(0, 1) // tutti 1 -> pareggio vince sempre il difensore (-3 armate a round)
    );
    expect(stopped.ok).toBe(true);
    if (stopped.ok) {
      expect(stopped.state.territories.alaska.armies).toBe(4);
      expect(stopped.state.territories.alaska.armies).toBeGreaterThan(1);
    }
  });

  it('anti-regressione Blitz: dadi freschi non ripetuti e Monte Carlo da 25.000 scontri (10v10 e 15v10) allineato a odds.ts entro ±1,2%', () => {
    // 1) Verifica anti-ripetizione patologica su Blitz reale con CSPRNG
    const base = createInitialGameState(
      [
        { id: 'p1', name: 'Att', color: 'red', isBot: false },
        { id: 'p2', name: 'Def', color: 'blue', isBot: false },
        { id: 'p3', name: 'Third', color: 'green', isBot: false },
      ],
      csprng,
      { shuffleTurnOrder: false }
    );
    for (const tid of ALL_TERRITORY_IDS) base.territories[tid] = { ownerId: 'p3', armies: 2 };
    base.phase = 'ATTACK';
    base.turnNumber = 2;
    base.currentTurnPlayerId = 'p1';
    base.territories.alaska = { ownerId: 'p1', armies: 40 };
    base.territories.alberta = { ownerId: 'p2', armies: 40 };

    const bigBlitz = applyAction(
      base,
      'p1',
      { type: 'ATTACK', from: 'alaska', to: 'alberta', dice: 3, blitz: true },
      csprng
    );
    expect(bigBlitz.ok).toBe(true);
    if (bigBlitz.ok) {
      const signatures = bigBlitz.events
        .filter((e) => e.type === 'DICE_ROLLED')
        .map((e) => `${e.roll.attackerRolls.join(',')}|${e.roll.defenderRolls.join(',')}`);
      expect(signatures.length).toBeGreaterThanOrEqual(8);
      // Con dadi indipendenti 3v3 è impossibile che tutti i round abbiano la stessa identica tupla
      expect(new Set(signatures).size).toBeGreaterThan(3);
    }

    // 2) Confronto Monte Carlo da 25.000 Blitz contro la programmazione dinamica esatta di calculateBlitzOdds
    const TRIALS = 25_000;
    const rng = makeMulberry32(20261231);

    for (const [A0, D0] of [
      [10, 10],
      [15, 10],
    ] as const) {
      const exact = calculateBlitzOdds(A0, D0, { maxAttackerDiceChosen: 3, stopAtArmies: 1 });

      let wins = 0;
      let totalAttLost = 0;
      let totalDefLost = 0;
      let winSurvivingSum = 0;

      for (let t = 0; t < TRIALS; t++) {
        let a = A0;
        let d = D0;
        while (a > 1 && d > 0) {
          const dA = maxAttackerDice(a) as 1 | 2 | 3;
          const dD = maxDefenderDice(d) as 1 | 2 | 3;
          const out = resolveSingleRoll(dA, dD, rng);
          a -= out.attackerLosses;
          d -= out.defenderLosses;
        }
        if (d <= 0) {
          wins++;
          winSurvivingSum += a;
          d = 0;
        }
        totalAttLost += A0 - a;
        totalDefLost += D0 - d;
      }

      const empWinProb = wins / TRIALS;
      const empAttLoss = totalAttLost / TRIALS;
      const empDefLoss = totalDefLost / TRIALS;
      const empSurviving = wins > 0 ? winSurvivingSum / wins : 0;

      expect(Math.abs(empWinProb - exact.winProbability)).toBeLessThan(0.012);
      expect(Math.abs(empAttLoss - exact.expectedAttLosses)).toBeLessThan(0.15);
      expect(Math.abs(empDefLoss - exact.expectedDefLosses)).toBeLessThan(0.15);
      expect(Math.abs(empSurviving - exact.expectedSurvivingAttArmies)).toBeLessThan(0.25);
    }
  });
});
