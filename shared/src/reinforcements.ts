import { CONTINENT_BY_ID, type ContinentId } from './map/continents.js';
import type { TerritoryId } from './map/territories.js';
import { getControlledContinents, getPlayerOwnedTerritories } from './objectives.js';
import type { GameSettings, TerritoryState } from './types.js';

export interface ReinforcementBreakdown {
  ownedTerritoriesCount: number;
  territoryArmies: number;
  controlledContinents: ContinentId[];
  continentArmies: number;
  totalArmies: number;
}

/**
 * Calcola le armate di rinforzo di inizio turno:
 * - floor(territoriPosseduti / 3), oppure max(3, floor(territoriPosseduti / 3)) se minThreeReinforcement è attivo
 * - + bonus dei continenti interamente controllati
 */
export function calculateReinforcements(
  territories: Record<TerritoryId, TerritoryState>,
  playerId: string,
  settings: GameSettings
): ReinforcementBreakdown {
  const owned = getPlayerOwnedTerritories(territories, playerId);
  const rawTerritory = Math.floor(owned.length / 3);
  const territoryArmies = settings.minThreeReinforcement ? Math.max(3, rawTerritory) : rawTerritory;

  const controlledContinents = getControlledContinents(territories, playerId);
  const continentArmies = controlledContinents.reduce(
    (sum, cid) => sum + CONTINENT_BY_ID[cid].bonus,
    0
  );

  return {
    ownedTerritoriesCount: owned.length,
    territoryArmies,
    controlledContinents,
    continentArmies,
    totalArmies: territoryArmies + continentArmies,
  };
}
