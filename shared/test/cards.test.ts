import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  evaluateTris,
  findValidTrisCombinations,
  hasValidTris,
  type TerritoryId,
} from '../src/index.js';

describe('Valutazione Tris e Bonus Territorio (+2)', () => {
  const tanks = ALL_CARDS.filter((c) => c.symbol === 'tank');
  const infantries = ALL_CARDS.filter((c) => c.symbol === 'infantry');
  const cavalries = ALL_CARDS.filter((c) => c.symbol === 'cavalry');
  const jokers = ALL_CARDS.filter((c) => c.symbol === 'joker');

  it('calcola i 5 valori classici italiani (4, 6, 8, 10, 12)', () => {
    const empty = new Set<TerritoryId>();

    expect(evaluateTris([tanks[0].id, tanks[1].id, tanks[2].id], empty)).toMatchObject({
      valid: true,
      baseArmies: 4,
      totalArmies: 4,
    });

    expect(
      evaluateTris([infantries[0].id, infantries[1].id, infantries[2].id], empty)
    ).toMatchObject({
      valid: true,
      baseArmies: 6,
      totalArmies: 6,
    });

    expect(evaluateTris([cavalries[0].id, cavalries[1].id, cavalries[2].id], empty)).toMatchObject({
      valid: true,
      baseArmies: 8,
      totalArmies: 8,
    });

    expect(evaluateTris([tanks[0].id, cavalries[0].id, infantries[0].id], empty)).toMatchObject({
      valid: true,
      baseArmies: 10,
      totalArmies: 10,
    });

    expect(evaluateTris([jokers[0].id, tanks[0].id, tanks[1].id], empty)).toMatchObject({
      valid: true,
      baseArmies: 12,
      totalArmies: 12,
    });
  });

  it('aggiunge +2 armate per ogni carta territorio posseduta dal giocatore (e +0 per il Jolly)', () => {
    const owned = new Set<TerritoryId>([
      tanks[0].territoryId!,
      cavalries[0].territoryId!,
    ]);

    const resMixed = evaluateTris([tanks[0].id, cavalries[0].id, infantries[0].id], owned);
    expect(resMixed.valid).toBe(true);
    expect(resMixed.baseArmies).toBe(10);
    expect(resMixed.territoryBonusArmies).toBe(4);
    expect(resMixed.totalArmies).toBe(14);

    // Con tutti e 3 i territori posseduti (+6)
    const ownedAll3 = new Set<TerritoryId>([
      tanks[0].territoryId!,
      tanks[1].territoryId!,
      tanks[2].territoryId!,
    ]);
    const res3Tanks = evaluateTris([tanks[0].id, tanks[1].id, tanks[2].id], ownedAll3);
    expect(res3Tanks.totalArmies).toBe(4 + 6);

    // Con Jolly + 2 territori posseduti (+4, il Jolly non dà +2)
    const resJoker = evaluateTris([jokers[0].id, tanks[0].id, tanks[1].id], ownedAll3);
    expect(resJoker.territoryBonusArmies).toBe(4);
    expect(resJoker.totalArmies).toBe(12 + 4);
  });

  it('rifiuta combinazioni non valide (2 Jolly, Jolly + 2 diverse, 2 uguali + 1 diversa, carte duplicate)', () => {
    const empty = new Set<TerritoryId>();
    expect(evaluateTris([jokers[0].id, jokers[1].id, tanks[0].id], empty).valid).toBe(false);
    expect(evaluateTris([jokers[0].id, tanks[0].id, cavalries[0].id], empty).valid).toBe(false);
    expect(evaluateTris([tanks[0].id, tanks[1].id, cavalries[0].id], empty).valid).toBe(false);
    expect(evaluateTris([tanks[0].id, tanks[0].id, tanks[1].id], empty).valid).toBe(false);
  });

  it('garantisce almeno un tris valido con qualsiasi mano di 5 carte del mazzo (inclusi 2 Jolly)', () => {
    // Caso estremo 1: 2 Jolly + 3 simboli diversi -> T+C+I è valido (+10)
    const handWith2JokersDistinct = [
      jokers[0].id,
      jokers[1].id,
      tanks[0].id,
      cavalries[0].id,
      infantries[0].id,
    ];
    expect(hasValidTris(handWith2JokersDistinct)).toBe(true);
    expect(findValidTrisCombinations(handWith2JokersDistinct)[0].evaluation.baseArmies).toBe(10);

    // Caso estremo 2: 2 Jolly + 2 uguali + 1 diversa -> J+T+T è valido (+12)
    const handWith2JokersPair = [
      jokers[0].id,
      jokers[1].id,
      tanks[0].id,
      tanks[1].id,
      cavalries[0].id,
    ];
    expect(hasValidTris(handWith2JokersPair)).toBe(true);
    expect(findValidTrisCombinations(handWith2JokersPair)[0].evaluation.baseArmies).toBe(12);
  });
});
