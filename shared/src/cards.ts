import { TERRITORIES, type TerritoryId } from './map/territories.js';
import type { CardDef, DeckCardSymbol, RandomIntFn } from './types.js';

/** Le 44 carte del Mazzo Atlante: 42 territori + 2 Jolly */
export const ALL_CARDS: readonly CardDef[] = [
  ...TERRITORIES.map((t) => ({
    id: `card_${t.id}`,
    symbol: t.cardSymbol as DeckCardSymbol,
    territoryId: t.id,
    name: t.name,
  })),
  {
    id: 'card_jolly_1',
    symbol: 'joker',
    territoryId: null,
    name: 'Jolly',
  },
  {
    id: 'card_jolly_2',
    symbol: 'joker',
    territoryId: null,
    name: 'Jolly',
  },
] as const;

export const CARD_BY_ID: Record<string, CardDef> = Object.fromEntries(
  ALL_CARDS.map((c) => [c.id, c])
);

export const SYMBOL_NAMES_IT: Record<DeckCardSymbol, string> = {
  tank: 'Carro armato',
  cavalry: 'Cavaliere',
  infantry: 'Fante',
  joker: 'Jolly',
};

export interface TrisEvaluation {
  valid: boolean;
  reason?: string;
  baseArmies: number;
  bonusTerritories: TerritoryId[];
  territoryBonusArmies: number;
  totalArmies: number;
  label: string;
}

/**
 * Valuta un tris secondo le regole classiche italiane di RisiKo!:
 * - 3 Carri armati = +4
 * - 3 Fanti = +6
 * - 3 Cavalieri = +8
 * - 1 Carro + 1 Cavaliere + 1 Fante = +10
 * - 1 Jolly + 2 carte uguali = +12
 * Bonus territorio: +2 armate per ogni carta del tris il cui territorio è posseduto dal giocatore.
 */
export function evaluateTris(
  cardIds: readonly string[],
  ownedTerritories: ReadonlySet<TerritoryId>
): TrisEvaluation {
  const invalid = (reason: string): TrisEvaluation => ({
    valid: false,
    reason,
    baseArmies: 0,
    bonusTerritories: [],
    territoryBonusArmies: 0,
    totalArmies: 0,
    label: '',
  });

  if (cardIds.length !== 3) {
    return invalid('Un tris deve contenere esattamente 3 carte.');
  }
  const uniqueIds = new Set(cardIds);
  if (uniqueIds.size !== 3) {
    return invalid('Le 3 carte devono essere distinte.');
  }

  const cards: CardDef[] = [];
  for (const id of cardIds) {
    const c = CARD_BY_ID[id];
    if (!c) return invalid(`Carta sconosciuta: ${id}`);
    cards.push(c);
  }

  const counts = {
    tank: 0,
    cavalry: 0,
    infantry: 0,
    joker: 0,
  };
  for (const c of cards) {
    counts[c.symbol]++;
  }

  let baseArmies = 0;
  let label = '';

  if (counts.joker >= 2) {
    return invalid('Non è possibile usare 2 Jolly nello stesso tris.');
  }

  if (counts.joker === 1) {
    if (counts.tank === 2 || counts.cavalry === 2 || counts.infantry === 2) {
      baseArmies = 12;
      label = '1 Jolly + 2 uguali';
    } else {
      return invalid('Con 1 Jolly servono 2 carte con lo stesso simbolo.');
    }
  } else if (counts.tank === 3) {
    baseArmies = 4;
    label = '3 Carri armati';
  } else if (counts.infantry === 3) {
    baseArmies = 6;
    label = '3 Fanti';
  } else if (counts.cavalry === 3) {
    baseArmies = 8;
    label = '3 Cavalieri';
  } else if (counts.tank === 1 && counts.cavalry === 1 && counts.infantry === 1) {
    baseArmies = 10;
    label = 'Carro + Cavaliere + Fante';
  } else {
    return invalid('Combinazione di simboli non valida.');
  }

  const bonusTerritories: TerritoryId[] = [];
  for (const c of cards) {
    if (c.territoryId && ownedTerritories.has(c.territoryId)) {
      bonusTerritories.push(c.territoryId);
    }
  }
  const territoryBonusArmies = bonusTerritories.length * 2;

  return {
    valid: true,
    baseArmies,
    bonusTerritories,
    territoryBonusArmies,
    totalArmies: baseArmies + territoryBonusArmies,
    label,
  };
}

/** Ritorna tutte le combinazioni valide di tris presenti in una mano, ordinate per armate totali decrescenti */
export function findValidTrisCombinations(
  hand: readonly string[],
  ownedTerritories: ReadonlySet<TerritoryId> = new Set()
): Array<{ cardIds: [string, string, string]; evaluation: TrisEvaluation }> {
  const results: Array<{ cardIds: [string, string, string]; evaluation: TrisEvaluation }> = [];
  const n = hand.length;
  if (n < 3) return results;

  for (let i = 0; i < n - 2; i++) {
    for (let j = i + 1; j < n - 1; j++) {
      for (let k = j + 1; k < n; k++) {
        const tuple: [string, string, string] = [hand[i], hand[j], hand[k]];
        const evaluation = evaluateTris(tuple, ownedTerritories);
        if (evaluation.valid) {
          results.push({ cardIds: tuple, evaluation });
        }
      }
    }
  }

  results.sort((a, b) => b.evaluation.totalArmies - a.evaluation.totalArmies);
  return results;
}

export function hasValidTris(hand: readonly string[]): boolean {
  return findValidTrisCombinations(hand).length > 0;
}

/** Fisher-Yates shuffle usando l'RNG iniettato */
export function shuffleArray<T>(items: readonly T[], rng: RandomIntFn): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rng(0, i);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}
