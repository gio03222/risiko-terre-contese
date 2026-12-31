import type { RandomIntFn } from './types.js';

export interface CombatRollOutcome {
  attackerRolls: number[];
  defenderRolls: number[];
  attackerLosses: number;
  defenderLosses: number;
}

/** Numero massimo di dadi per l'attaccante: min(3, armate - 1) */
export function maxAttackerDice(armies: number): number {
  if (armies < 2) return 0;
  return Math.min(3, armies - 1);
}

/** Numero massimo di dadi per il difensore (regola italiana: da 1 a 3 dadi, max armate) */
export function maxDefenderDice(armies: number): number {
  if (armies < 1) return 0;
  return Math.min(3, armies);
}

/**
 * Confronta due serie di dadi già tirati.
 * Regola italiana: confronto ordinato dal più alto al più basso; in caso di pareggio vince il difensore.
 */
export function compareDiceRolls(
  attackerDiceValues: readonly number[],
  defenderDiceValues: readonly number[]
): CombatRollOutcome {
  const attackerRolls = [...attackerDiceValues].sort((a, b) => b - a);
  const defenderRolls = [...defenderDiceValues].sort((a, b) => b - a);
  const pairs = Math.min(attackerRolls.length, defenderRolls.length);

  let attackerLosses = 0;
  let defenderLosses = 0;

  for (let i = 0; i < pairs; i++) {
    if (attackerRolls[i] > defenderRolls[i]) {
      defenderLosses++;
    } else {
      // Pareggio o dado difensore maggiore -> vince il difensore
      attackerLosses++;
    }
  }

  return {
    attackerRolls,
    defenderRolls,
    attackerLosses,
    defenderLosses,
  };
}

/**
 * Lancia un singolo round di dadi nuovi tramite l'RNG autoritativo e risolve il combattimento.
 * Usata in modo unificato sia dal lancio singolo sia da ogni iterazione del Blitz.
 */
export function resolveSingleRoll(
  attackerDiceCount: 1 | 2 | 3,
  defenderDiceCount: 1 | 2 | 3,
  rng: RandomIntFn
): CombatRollOutcome {
  const att: number[] = [];
  const def: number[] = [];
  for (let i = 0; i < attackerDiceCount; i++) {
    att.push(rng(1, 6));
  }
  for (let i = 0; i < defenderDiceCount; i++) {
    def.push(rng(1, 6));
  }
  return compareDiceRolls(att, def);
}

/** Alias retro-compatibile di resolveSingleRoll */
export const rollAndResolveCombat = resolveSingleRoll;
