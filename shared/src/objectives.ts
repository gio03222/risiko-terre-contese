import { CONTINENTS, type ContinentId } from './map/continents.js';
import { TERRITORIES, type TerritoryId } from './map/territories.js';
import {
  PLAYER_COLORS,
  PLAYER_COLOR_META,
  type GameState,
  type ObjectiveDef,
  type TerritoryState,
} from './types.js';

/** I 14 Obiettivi Segreti classici del RisiKo! italiano */
export const OBJECTIVES: readonly ObjectiveDef[] = [
  {
    id: 'obj_eu_oc_any',
    kind: 'continents',
    requiredContinents: ['europe', 'oceania'],
    requiresExtraContinent: true,
    description: "Conquistare la totalità dell'Europa, dell'Oceania più un terzo continente a scelta.",
  },
  {
    id: 'obj_eu_sa_any',
    kind: 'continents',
    requiredContinents: ['europe', 'south_america'],
    requiresExtraContinent: true,
    description: "Conquistare la totalità dell'Europa, dell'America del Sud più un terzo continente a scelta.",
  },
  {
    id: 'obj_na_af',
    kind: 'continents',
    requiredContinents: ['north_america', 'africa'],
    description: "Conquistare la totalità dell'America del Nord e dell'Africa.",
  },
  {
    id: 'obj_na_oc',
    kind: 'continents',
    requiredContinents: ['north_america', 'oceania'],
    description: "Conquistare la totalità dell'America del Nord e dell'Oceania.",
  },
  {
    id: 'obj_as_sa',
    kind: 'continents',
    requiredContinents: ['asia', 'south_america'],
    description: "Conquistare la totalità dell'Asia e dell'America del Sud.",
  },
  {
    id: 'obj_as_af',
    kind: 'continents',
    requiredContinents: ['asia', 'africa'],
    description: "Conquistare la totalità dell'Asia e dell'Africa.",
  },
  {
    id: 'obj_24_territories',
    kind: 'territories_24',
    description: 'Conquistare 24 territori.',
  },
  {
    id: 'obj_18_territories_2_armies',
    kind: 'territories_18_min2',
    description: 'Conquistare 18 territori presidiandoli con almeno 2 armate ciascuno.',
  },
  ...PLAYER_COLORS.map((color): ObjectiveDef => {
    const meta = PLAYER_COLOR_META[color];
    return {
      id: `obj_destroy_${color}`,
      kind: 'destroy_color',
      targetColor: color,
      description: `Distruggere completamente le armate ${meta.namePlural}. Se le armate non sono presenti nel gioco, se sono possedute dal giocatore stesso o se vengono eliminate da un altro giocatore, l'obiettivo diventa conquistare 24 territori.`,
    };
  }),
] as const;

/** Obiettivo pubblico esplicito per la modalità 1 vs 1 — Conquista del Mondo */
export const WORLD_DOMINATION_OBJECTIVE: ObjectiveDef = {
  id: 'obj_world_domination',
  kind: 'WORLD_DOMINATION',
  description: 'Conquista tutti i 42 territori.',
};

export const OBJECTIVE_BY_ID: Record<string, ObjectiveDef> = {
  ...Object.fromEntries(OBJECTIVES.map((o) => [o.id, o])),
  [WORLD_DOMINATION_OBJECTIVE.id]: WORLD_DOMINATION_OBJECTIVE,
};

const TERRITORIES_BY_CONTINENT: Record<ContinentId, TerritoryId[]> = (() => {
  const map = {} as Record<ContinentId, TerritoryId[]>;
  for (const c of CONTINENTS) {
    map[c.id] = [];
  }
  for (const t of TERRITORIES) {
    map[t.continent].push(t.id);
  }
  return map;
})();

export function getControlledContinents(
  territories: Record<TerritoryId, TerritoryState>,
  playerId: string
): ContinentId[] {
  const controlled: ContinentId[] = [];
  for (const c of CONTINENTS) {
    const tIds = TERRITORIES_BY_CONTINENT[c.id];
    if (tIds.every((id) => territories[id]?.ownerId === playerId)) {
      controlled.push(c.id);
    }
  }
  return controlled;
}

export function getPlayerOwnedTerritories(
  territories: Record<TerritoryId, TerritoryState>,
  playerId: string
): TerritoryId[] {
  const owned: TerritoryId[] = [];
  for (const t of TERRITORIES) {
    if (territories[t.id]?.ownerId === playerId) {
      owned.push(t.id);
    }
  }
  return owned;
}

/**
 * Determina se un obiettivo "Distruggi armate <colore>" è attualmente ricaduto sul fallback "24 territori":
 * - il colore non è presente in partita
 * - il colore è quello del giocatore stesso
 * - il colore è stato eliminato da un ALTRO giocatore
 */
export function isDestroyObjectiveFallback(state: GameState, playerId: string): boolean {
  const player = state.players[playerId];
  if (!player) return false;
  const obj = OBJECTIVE_BY_ID[player.objectiveId];
  if (!obj || obj.kind !== 'destroy_color' || !obj.targetColor) return false;

  const targetPlayer = Object.values(state.players).find((p) => p.color === obj.targetColor);
  if (!targetPlayer) return true;
  if (targetPlayer.id === playerId) return true;
  if (targetPlayer.eliminated && targetPlayer.eliminatedBy !== playerId) return true;
  return false;
}

/** Verifica se il giocatore specificato ha soddisfatto il proprio Obiettivo Segreto */
export function isObjectiveCompleted(state: GameState, playerId: string): boolean {
  const player = state.players[playerId];
  if (!player || player.eliminated) return false;

  const obj = OBJECTIVE_BY_ID[player.objectiveId];
  if (!obj) return false;

  const owned = getPlayerOwnedTerritories(state.territories, playerId);

  // Dominio totale (42 territori) garantisce sempre la vittoria
  if (owned.length === TERRITORIES.length) return true;

  switch (obj.kind) {
    case 'WORLD_DOMINATION':
      return owned.length === TERRITORIES.length;

    case 'territories_24':
      return owned.length >= 24;

    case 'territories_18_min2': {
      let withAtLeast2 = 0;
      for (const tid of owned) {
        if ((state.territories[tid]?.armies ?? 0) >= 2) {
          withAtLeast2++;
        }
      }
      return withAtLeast2 >= 18;
    }

    case 'continents': {
      const controlled = getControlledContinents(state.territories, playerId);
      const req = obj.requiredContinents ?? [];
      if (!req.every((c) => controlled.includes(c))) return false;
      if (obj.requiresExtraContinent) {
        return controlled.length >= req.length + 1;
      }
      return true;
    }

    case 'destroy_color': {
      if (isDestroyObjectiveFallback(state, playerId)) {
        return owned.length >= 24;
      }
      const targetPlayer = Object.values(state.players).find((p) => p.color === obj.targetColor);
      if (!targetPlayer) return owned.length >= 24;
      return targetPlayer.eliminated && targetPlayer.eliminatedBy === playerId;
    }
  }
}
