import { describe, expect, it } from 'vitest';
import {
  ADJACENCY,
  ALL_CARDS,
  ALL_TERRITORY_IDS,
  BORDER_EDGES,
  CONTINENTS,
  TERRITORIES,
  areAdjacent,
  type TerritoryId,
} from '../src/index.js';

describe('Mappa "Terre Contese" — Grafo, Continenti e Mazzo Atlante', () => {
  it('contiene esattamente 42 territori con ID e nomi univoci', () => {
    expect(TERRITORIES.length).toBe(42);
    expect(ALL_TERRITORY_IDS.length).toBe(42);
    expect(new Set(TERRITORIES.map((t) => t.id)).size).toBe(42);
    expect(new Set(TERRITORIES.map((t) => t.name)).size).toBe(42);
  });

  it('rispetta la distribuzione e i bonus dei 6 continenti (9+4+7+6+12+4 = 42)', () => {
    const expected = {
      north_america: { count: 9, bonus: 5 },
      south_america: { count: 4, bonus: 2 },
      europe: { count: 7, bonus: 5 },
      africa: { count: 6, bonus: 3 },
      asia: { count: 12, bonus: 7 },
      oceania: { count: 4, bonus: 2 },
    } as const;

    for (const c of CONTINENTS) {
      const inContinent = TERRITORIES.filter((t) => t.continent === c.id);
      expect(inContinent.length).toBe(expected[c.id].count);
      expect(c.bonus).toBe(expected[c.id].bonus);
    }
  });

  it('ha un grafo delle adiacenze simmetrico (A -> B implica B -> A) e senza auto-anelli', () => {
    for (const id of ALL_TERRITORY_IDS) {
      const neighbors = ADJACENCY[id];
      expect(neighbors).toBeDefined();
      expect(neighbors.length).toBeGreaterThanOrEqual(2);
      expect(neighbors.includes(id)).toBe(false);

      for (const n of neighbors) {
        expect(ADJACENCY[n]).toContain(id);
        expect(areAdjacent(id, n)).toBe(true);
        expect(areAdjacent(n, id)).toBe(true);
      }
    }
  });

  it('è completamente connesso (BFS raggiunge tutti i 42 nodi)', () => {
    const visited = new Set<TerritoryId>();
    const queue: TerritoryId[] = ['alaska'];
    visited.add('alaska');

    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of ADJACENCY[cur]) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }

    expect(visited.size).toBe(42);
  });

  it('include gli 83 confini confermati (61 terra + 22 mare, D1 sì, D2 no, D3 sì, wrap Alaska-Kamchatka)', () => {
    expect(BORDER_EDGES.length).toBe(83);
    expect(BORDER_EDGES.filter((e) => e.kind === 'land').length).toBe(61);
    expect(BORDER_EDGES.filter((e) => e.kind === 'sea').length).toBe(22);

    // Wrap Pacifico
    expect(areAdjacent('alaska', 'kamchatka')).toBe(true);
    // D1 incluso: Africa Orientale <-> Medio Oriente
    expect(areAdjacent('africa_orientale', 'medio_oriente')).toBe(true);
    // D2 escluso: Afghanistan <-> India NON confinanti su Planisfero.pdf
    expect(areAdjacent('afghanistan', 'india')).toBe(false);
    // D3 incluso: Medio Oriente <-> Cina confinanti su Planisfero.pdf
    expect(areAdjacent('medio_oriente', 'cina')).toBe(true);
  });

  it('contiene esattamente 44 carte nel Mazzo Atlante (14 Carri, 14 Cavalieri, 14 Fanti, 2 Jolly)', () => {
    expect(ALL_CARDS.length).toBe(44);
    expect(ALL_CARDS.filter((c) => c.symbol === 'tank').length).toBe(14);
    expect(ALL_CARDS.filter((c) => c.symbol === 'cavalry').length).toBe(14);
    expect(ALL_CARDS.filter((c) => c.symbol === 'infantry').length).toBe(14);
    expect(ALL_CARDS.filter((c) => c.symbol === 'joker').length).toBe(2);
  });
});
