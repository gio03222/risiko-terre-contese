import { describe, expect, it } from 'vitest';
import {
  compareDiceRolls,
  maxAttackerDice,
  maxDefenderDice,
  rollAndResolveCombat,
} from '../src/index.js';

describe('Combattimento RisiKo! (regola italiana)', () => {
  it('consente fino a 3 dadi sia per attaccante (armate - 1) che per difensore (armate)', () => {
    expect(maxAttackerDice(1)).toBe(0);
    expect(maxAttackerDice(2)).toBe(1);
    expect(maxAttackerDice(3)).toBe(2);
    expect(maxAttackerDice(4)).toBe(3);
    expect(maxAttackerDice(10)).toBe(3);

    expect(maxDefenderDice(0)).toBe(0);
    expect(maxDefenderDice(1)).toBe(1);
    expect(maxDefenderDice(2)).toBe(2);
    expect(maxDefenderDice(3)).toBe(3);
    expect(maxDefenderDice(8)).toBe(3);
  });

  it('assegna tutte le vittorie al difensore in caso di pareggio 3v3', () => {
    const res = compareDiceRolls([2, 6, 4], [4, 2, 6]);
    expect(res.attackerRolls).toEqual([6, 4, 2]);
    expect(res.defenderRolls).toEqual([6, 4, 2]);
    expect(res.attackerLosses).toBe(3);
    expect(res.defenderLosses).toBe(0);
  });

  it('risolve correttamente scontri misti 3v3 ordinando i dadi in modo decrescente', () => {
    // Att: [6, 5, 2] vs Dif: [6, 4, 3] -> (6<=6 att perde), (5>4 dif perde), (2<=3 att perde)
    const res = compareDiceRolls([5, 2, 6], [3, 6, 4]);
    expect(res.attackerLosses).toBe(2);
    expect(res.defenderLosses).toBe(1);
  });

  it('risolve correttamente scontri asimmetrici (3v2, 3v1, 1v3)', () => {
    // 3v2: Att [6, 5, 1] vs Dif [5, 4] -> (6>5 dif), (5>4 dif) -> dif perde 2
    const r3v2 = compareDiceRolls([1, 6, 5], [4, 5]);
    expect(r3v2.attackerLosses).toBe(0);
    expect(r3v2.defenderLosses).toBe(2);

    // 3v1: Att [5, 4, 3] vs Dif [5] -> pareggio sul dado più alto -> att perde 1
    const r3v1 = compareDiceRolls([4, 5, 3], [5]);
    expect(r3v1.attackerLosses).toBe(1);
    expect(r3v1.defenderLosses).toBe(0);

    // 1v3: Att [6] vs Dif [5, 5, 5] -> 6 > 5 -> dif perde 1
    const r1v3 = compareDiceRolls([6], [5, 5, 5]);
    expect(r1v3.attackerLosses).toBe(0);
    expect(r1v3.defenderLosses).toBe(1);
  });

  it('usa l’RNG iniettato per rollAndResolveCombat', () => {
    const seq = [6, 3, 1, 5, 3, 2];
    let idx = 0;
    const rng = () => seq[idx++];
    const res = rollAndResolveCombat(3, 3, rng);
    // Att [6,3,1] vs Dif [5,3,2] -> 6>5 (dif), 3<=3 (att), 1<=2 (att)
    expect(res.attackerLosses).toBe(2);
    expect(res.defenderLosses).toBe(1);
  });
});
