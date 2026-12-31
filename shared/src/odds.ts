import { compareDiceRolls, maxAttackerDice, maxDefenderDice } from './combat.js';

export type DiceCount = 1 | 2 | 3;

export interface SingleRollOutcomeProb {
  attackerLosses: number;
  defenderLosses: number;
  /** Numeratore intero esatto su 6^(dA + dD) combinazioni equiprobabili */
  count: number;
  /** Denominatore intero esatto 6^(dA + dD) */
  totalOutcomes: number;
  /** count / totalOutcomes */
  probability: number;
}

export interface SingleRollOdds {
  attackerDice: DiceCount;
  defenderDice: DiceCount;
  totalOutcomes: number;
  /** Distribuzione completa degli esiti (ordinata per defenderLosses decrescente), somma probabilità = 1 */
  outcomes: readonly SingleRollOutcomeProb[];
  /** Perdite medie attese dell'attaccante in un singolo lancio */
  expectedAttackerLosses: number;
  /** Perdite medie attese del difensore in un singolo lancio */
  expectedDefenderLosses: number;
  /** Probabilità di infliggere almeno 1 perdita al difensore */
  probAtLeastOneDefenderLoss: number;
  /** Esito singolo con la probabilità più alta */
  mostLikelyOutcome: SingleRollOutcomeProb;
}

export interface BlitzOddsOptions {
  /** Limite massimo di dadi scelto dall'attaccante per ogni lancio (default 3 -> min(3, armate - 1)) */
  maxAttackerDiceChosen?: DiceCount;
  /** Soglia di arresto Blitz: il ciclo si ferma quando attArmies <= stopAtArmies (default 1) */
  stopAtArmies?: number;
}

export interface BlitzOddsResult {
  attackerArmies: number;
  defenderArmies: number;
  maxAttackerDiceChosen: DiceCount;
  stopAtArmies: number;
  /** Probabilità esatta in [0, 1] che l'attaccante conquisti il territorio prima di scendere a <= stopAtArmies */
  winProbability: number;
  /** Perdite medie attese dell'attaccante sull'intero Blitz */
  expectedAttLosses: number;
  /** Perdite medie attese del difensore sull'intero Blitz */
  expectedDefLosses: number;
  /** Media armate totali superstiti dell'attaccante CONDIZIONATA alla vittoria (0 se winProbability === 0) */
  expectedSurvivingAttArmies: number;
  /** Media armate massime che possono entrare nel territorio conquistato (= expectedSurvivingAttArmies - 1) se vince */
  expectedConquestEntryArmies: number;
}

/**
 * Enumerazione esatta di tutte le 6^(dA + dD) combinazioni per una coppia (dA, dD)
 * usando la stessa funzione compareDiceRolls del motore (regole italiane: difesa fino a 3 dadi, pareggio al difensore).
 */
function buildExactSingleRollOdds(dA: DiceCount, dD: DiceCount): SingleRollOdds {
  const pairs = Math.min(dA, dD);
  // Per ogni lancio, attackerLosses + defenderLosses === pairs, quindi defenderLosses in [0..pairs] identifica univocamente l'esito
  const countsByDefLoss = new Array<number>(pairs + 1).fill(0);
  const totalCombos = Math.pow(6, dA + dD);

  const attRoll = new Array<number>(dA).fill(1);
  const defRoll = new Array<number>(dD).fill(1);

  for (let code = 0; code < totalCombos; code++) {
    let tmp = code;
    for (let i = 0; i < dA; i++) {
      attRoll[i] = (tmp % 6) + 1;
      tmp = Math.floor(tmp / 6);
    }
    for (let j = 0; j < dD; j++) {
      defRoll[j] = (tmp % 6) + 1;
      tmp = Math.floor(tmp / 6);
    }
    const res = compareDiceRolls(attRoll, defRoll);
    countsByDefLoss[res.defenderLosses]++;
  }

  const outcomes: SingleRollOutcomeProb[] = [];
  let expAttLoss = 0;
  let expDefLoss = 0;
  let atLeastOneDefLossCount = 0;

  for (let defLoss = pairs; defLoss >= 0; defLoss--) {
    const count = countsByDefLoss[defLoss];
    if (count === 0) continue;
    const attLoss = pairs - defLoss;
    const probability = count / totalCombos;
    outcomes.push({
      attackerLosses: attLoss,
      defenderLosses: defLoss,
      count,
      totalOutcomes: totalCombos,
      probability,
    });
    expAttLoss += attLoss * probability;
    expDefLoss += defLoss * probability;
    if (defLoss >= 1) {
      atLeastOneDefLossCount += count;
    }
  }

  let mostLikely = outcomes[0];
  for (const o of outcomes) {
    if (o.count > mostLikely.count) {
      mostLikely = o;
    }
  }

  return {
    attackerDice: dA,
    defenderDice: dD,
    totalOutcomes: totalCombos,
    outcomes,
    expectedAttackerLosses: expAttLoss,
    expectedDefenderLosses: expDefLoss,
    probAtLeastOneDefenderLoss: atLeastOneDefLossCount / totalCombos,
    mostLikelyOutcome: mostLikely,
  };
}

// Precalcolo esatto una tantum per tutte le 9 coppie (1..3) x (1..3)
const SINGLE_ROLL_CACHE: Record<string, SingleRollOdds> = (() => {
  const table: Record<string, SingleRollOdds> = {};
  for (const dA of [1, 2, 3] as const) {
    for (const dD of [1, 2, 3] as const) {
      table[`${dA}x${dD}`] = buildExactSingleRollOdds(dA, dD);
    }
  }
  return table;
})();

/** Ritorna la distribuzione esatta precalcolata del singolo lancio (dA vs dD) secondo le regole italiane */
export function getSingleRollOdds(
  attackerDice: DiceCount,
  defenderDice: DiceCount
): SingleRollOdds {
  const odds = SINGLE_ROLL_CACHE[`${attackerDice}x${defenderDice}`];
  if (!odds) {
    throw new Error(`Combinazione dadi non valida: ${attackerDice} vs ${defenderDice}`);
  }
  return odds;
}

interface DpCell {
  winProb: number;
  expFinalAtt: number;
  expFinalDef: number;
  /** E[A_finale * 1_{vittoria}], per ricavare E[A_finale | vittoria] = expWinAttSum / winProb */
  expWinAttSum: number;
}

// Cache programmazione dinamica indicizzata da `${maxD}:${stopAt}` -> Map<a * 4096 + d, DpCell>
const BLITZ_DP_CACHE = new Map<string, Map<number, DpCell>>();
const DP_STRIDE = 4096;
const MAX_CACHED_POLICIES = 24;
const MAX_CELLS_PER_POLICY = 60_000;

/**
 * Calcola tramite programmazione dinamica esatta memoizzata le probabilità e i valori attesi
 * di un Blitz RisiKo! italiano (difensore sempre al massimo dei dadi min(3, defArmies), pareggio al difensore).
 */
export function calculateBlitzOdds(
  attackerArmies: number,
  defenderArmies: number,
  options: BlitzOddsOptions = {}
): BlitzOddsResult {
  const A0 = Math.max(0, Math.trunc(attackerArmies));
  const D0 = Math.max(0, Math.trunc(defenderArmies));
  const maxD: DiceCount = options.maxAttackerDiceChosen ?? 3;
  const stopAt = Math.max(1, Math.trunc(options.stopAtArmies ?? 1));

  if (D0 === 0) {
    return {
      attackerArmies: A0,
      defenderArmies: 0,
      maxAttackerDiceChosen: maxD,
      stopAtArmies: stopAt,
      winProbability: 1,
      expectedAttLosses: 0,
      expectedDefLosses: 0,
      expectedSurvivingAttArmies: A0,
      expectedConquestEntryArmies: Math.max(0, A0 - 1),
    };
  }

  if (A0 <= stopAt || A0 < 2) {
    return {
      attackerArmies: A0,
      defenderArmies: D0,
      maxAttackerDiceChosen: maxD,
      stopAtArmies: stopAt,
      winProbability: 0,
      expectedAttLosses: 0,
      expectedDefLosses: 0,
      expectedSurvivingAttArmies: 0,
      expectedConquestEntryArmies: 0,
    };
  }

  const policyKey = `${maxD}:${stopAt}`;
  let policyMap = BLITZ_DP_CACHE.get(policyKey);
  if (!policyMap) {
    if (BLITZ_DP_CACHE.size >= MAX_CACHED_POLICIES) {
      BLITZ_DP_CACHE.clear();
    }
    policyMap = new Map<number, DpCell>();
    BLITZ_DP_CACHE.set(policyKey, policyMap);
  } else if (policyMap.size > MAX_CELLS_PER_POLICY) {
    policyMap.clear();
  }

  // Riempimento topologico bottom-up iterativo (nessun rischio di stack overflow anche per centinaia di armate)
  for (let a = stopAt + 1; a <= A0; a++) {
    const effDA = Math.min(maxD, maxAttackerDice(a)) as DiceCount;
    for (let d = 1; d <= D0; d++) {
      const cellKey = a * DP_STRIDE + d;
      if (policyMap.has(cellKey)) continue;

      const effDD = maxDefenderDice(d) as DiceCount;
      const rollOdds = SINGLE_ROLL_CACHE[`${effDA}x${effDD}`];

      let winProb = 0;
      let expFinalAtt = 0;
      let expFinalDef = 0;
      let expWinAttSum = 0;

      for (const out of rollOdds.outcomes) {
        const na = a - out.attackerLosses;
        const nd = d - out.defenderLosses;
        const p = out.probability;

        if (nd <= 0) {
          // Conquista!
          winProb += p;
          expFinalAtt += p * na;
          // expFinalDef += 0
          expWinAttSum += p * na;
        } else if (na <= stopAt || na < 2) {
          // Arresto del Blitz senza conquista
          expFinalAtt += p * na;
          expFinalDef += p * nd;
        } else {
          const sub = policyMap.get(na * DP_STRIDE + nd)!;
          winProb += p * sub.winProb;
          expFinalAtt += p * sub.expFinalAtt;
          expFinalDef += p * sub.expFinalDef;
          expWinAttSum += p * sub.expWinAttSum;
        }
      }

      policyMap.set(cellKey, {
        winProb,
        expFinalAtt,
        expFinalDef,
        expWinAttSum,
      });
    }
  }

  const root = policyMap.get(A0 * DP_STRIDE + D0)!;
  const clampedWinProb = Math.max(0, Math.min(1, root.winProb));
  const expectedSurviving =
    clampedWinProb > 0 ? root.expWinAttSum / clampedWinProb : 0;

  return {
    attackerArmies: A0,
    defenderArmies: D0,
    maxAttackerDiceChosen: maxD,
    stopAtArmies: stopAt,
    winProbability: clampedWinProb,
    expectedAttLosses: Math.max(0, A0 - root.expFinalAtt),
    expectedDefLosses: Math.max(0, D0 - root.expFinalDef),
    expectedSurvivingAttArmies: expectedSurviving,
    expectedConquestEntryArmies:
      clampedWinProb > 0 ? Math.max(0, expectedSurviving - 1) : 0,
  };
}
