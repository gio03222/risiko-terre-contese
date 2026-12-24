import { describe, expect, it } from 'vitest';
import {
  ALL_TERRITORY_IDS,
  OBJECTIVES,
  TERRITORIES,
  calculateReinforcements,
  createInitialGameState,
  isDestroyObjectiveFallback,
  isObjectiveCompleted,
  type GameState,
  type TerritoryId,
} from '../src/index.js';

function makeDeterministicRng() {
  let s = 42;
  return (min: number, max: number) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return min + (s % (max - min + 1));
  };
}

function makeBaseState(): GameState {
  return createInitialGameState(
    [
      { id: 'p1', name: 'Alice', color: 'red', isBot: false },
      { id: 'p2', name: 'Bob', color: 'blue', isBot: false },
      { id: 'p3', name: 'Carlo', color: 'green', isBot: false },
    ],
    makeDeterministicRng(),
    { shuffleTurnOrder: false }
  );
}

function assignOnlyTo(
  state: GameState,
  p1Territories: readonly TerritoryId[],
  armiesOnP1 = 1
): void {
  const set = new Set(p1Territories);
  for (const tid of ALL_TERRITORY_IDS) {
    if (set.has(tid)) {
      state.territories[tid] = { ownerId: 'p1', armies: armiesOnP1 };
    } else {
      state.territories[tid] = { ownerId: 'p2', armies: 1 };
    }
  }
}

describe('Rinforzi, Continenti e 14 Obiettivi Segreti', () => {
  it('calcola floor(n/3) classico italiano (senza minimo 3) e variante con minimo 3 + bonus continenti', () => {
    const state = makeBaseState();

    // Assegna a p1 esattamente i 4 territori dell'Oceania (+2) -> floor(4/3)=1 + 2 = 3
    const oceaniaIds = TERRITORIES.filter((t) => t.continent === 'oceania').map((t) => t.id);
    assignOnlyTo(state, oceaniaIds);

    const classic = calculateReinforcements(state.territories, 'p1', {
      minThreeReinforcement: false,
    });
    expect(classic.territoryArmies).toBe(1);
    expect(classic.continentArmies).toBe(2);
    expect(classic.totalArmies).toBe(3);

    const min3 = calculateReinforcements(state.territories, 'p1', {
      minThreeReinforcement: true,
    });
    expect(min3.territoryArmies).toBe(3);
    expect(min3.continentArmies).toBe(2);
    expect(min3.totalArmies).toBe(5);

    // Con soli 2 territori e nessun continente: classico = 0, min3 = 3
    assignOnlyTo(state, ['alaska', 'brasile']);
    expect(
      calculateReinforcements(state.territories, 'p1', { minThreeReinforcement: false }).totalArmies
    ).toBe(0);
    expect(
      calculateReinforcements(state.territories, 'p1', { minThreeReinforcement: true }).totalArmies
    ).toBe(3);
  });

  it('definisce tutti i 14 obiettivi classici italiani', () => {
    expect(OBJECTIVES.length).toBe(14);
  });

  it('verifica obiettivi continentali inclusi quelli con "terzo continente a scelta"', () => {
    const state = makeBaseState();
    state.players.p1.objectiveId = 'obj_eu_oc_any';

    const eu = TERRITORIES.filter((t) => t.continent === 'europe').map((t) => t.id);
    const oc = TERRITORIES.filter((t) => t.continent === 'oceania').map((t) => t.id);
    const sa = TERRITORIES.filter((t) => t.continent === 'south_america').map((t) => t.id);

    // Solo Europa + Oceania (manca il terzo continente) -> false
    assignOnlyTo(state, [...eu, ...oc]);
    expect(isObjectiveCompleted(state, 'p1')).toBe(false);

    // Europa + Oceania + Sud America -> true
    assignOnlyTo(state, [...eu, ...oc, ...sa]);
    expect(isObjectiveCompleted(state, 'p1')).toBe(true);
  });

  it('verifica 24 territori e 18 territori con almeno 2 armate', () => {
    const state = makeBaseState();

    // 18 territori con almeno 2 armate
    state.players.p1.objectiveId = 'obj_18_territories_2_armies';
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 18), 1);
    expect(isObjectiveCompleted(state, 'p1')).toBe(false);

    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 18), 2);
    expect(isObjectiveCompleted(state, 'p1')).toBe(true);

    // 24 territori
    state.players.p1.objectiveId = 'obj_24_territories';
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 23), 1);
    expect(isObjectiveCompleted(state, 'p1')).toBe(false);
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 24), 1);
    expect(isObjectiveCompleted(state, 'p1')).toBe(true);
  });

  it('verifica gli obiettivi "Distruggi armate <colore>" e tutti e 3 i casi di fallback a 24 territori', () => {
    const state = makeBaseState(); // p1=red, p2=blue, p3=green

    // 1. Colore presente e avversario (blue = p2)
    state.players.p1.objectiveId = 'obj_destroy_blue';
    expect(isDestroyObjectiveFallback(state, 'p1')).toBe(false);
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 25)); // Anche con 25 territori non vince finché p2 è vivo!
    expect(isObjectiveCompleted(state, 'p1')).toBe(false);

    // Se p2 viene eliminato direttamente da p1 -> p1 vince anche con soli 10 territori!
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 10));
    state.players.p2.eliminated = true;
    state.players.p2.eliminatedBy = 'p1';
    expect(isObjectiveCompleted(state, 'p1')).toBe(true);

    // 2. Se p2 viene eliminato da p3 (un altro giocatore) -> fallback a 24 territori!
    state.players.p2.eliminatedBy = 'p3';
    expect(isDestroyObjectiveFallback(state, 'p1')).toBe(true);
    expect(isObjectiveCompleted(state, 'p1')).toBe(false); // ha 10 territori < 24
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 24));
    expect(isObjectiveCompleted(state, 'p1')).toBe(true);

    // 3. Colore assente dalla partita (purple) -> fallback a 24 territori
    state.players.p1.objectiveId = 'obj_destroy_purple';
    expect(isDestroyObjectiveFallback(state, 'p1')).toBe(true);
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 23));
    expect(isObjectiveCompleted(state, 'p1')).toBe(false);
    assignOnlyTo(state, ALL_TERRITORY_IDS.slice(0, 24));
    expect(isObjectiveCompleted(state, 'p1')).toBe(true);

    // 4. Colore uguale al proprio (red = p1) -> fallback a 24 territori
    state.players.p1.objectiveId = 'obj_destroy_red';
    expect(isDestroyObjectiveFallback(state, 'p1')).toBe(true);
    expect(isObjectiveCompleted(state, 'p1')).toBe(true);
  });
});
