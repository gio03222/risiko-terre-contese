export type ContinentId =
  | 'north_america'
  | 'south_america'
  | 'europe'
  | 'africa'
  | 'asia'
  | 'oceania';

export interface ContinentDef {
  id: ContinentId;
  name: string;
  bonus: number;
  expectedTerritories: number;
  color: string;
}

export const CONTINENTS: readonly ContinentDef[] = [
  {
    id: 'north_america',
    name: 'America del Nord',
    bonus: 5,
    expectedTerritories: 9,
    color: '#f59e0b',
  },
  {
    id: 'south_america',
    name: 'America del Sud',
    bonus: 2,
    expectedTerritories: 4,
    color: '#2dd4bf',
  },
  {
    id: 'europe',
    name: 'Europa',
    bonus: 5,
    expectedTerritories: 7,
    color: '#a855f7',
  },
  {
    id: 'africa',
    name: 'Africa',
    bonus: 3,
    expectedTerritories: 6,
    color: '#ea580c',
  },
  {
    id: 'asia',
    name: 'Asia',
    bonus: 7,
    expectedTerritories: 12,
    color: '#84cc16',
  },
  {
    id: 'oceania',
    name: 'Oceania',
    bonus: 2,
    expectedTerritories: 4,
    color: '#ec4899',
  },
] as const;

export const CONTINENT_BY_ID: Record<ContinentId, ContinentDef> = Object.fromEntries(
  CONTINENTS.map((c) => [c.id, c])
) as Record<ContinentId, ContinentDef>;
