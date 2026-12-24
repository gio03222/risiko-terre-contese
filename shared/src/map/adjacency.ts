import { ALL_TERRITORY_IDS, type TerritoryId } from './territories.js';

export type BorderKind = 'land' | 'sea';

export interface BorderEdge {
  a: TerritoryId;
  b: TerritoryId;
  kind: BorderKind;
  wrap?: boolean;
  note?: string;
}

/**
 * Elenco completo degli 83 confini della mappa "Terre Contese" (Planisfero.pdf):
 * - 61 confini via terra
 * - 22 confini via mare (linee tratteggiate nel PDF, incluso il wrap Alaska <-> Kamchatka)
 */
export const BORDER_EDGES: readonly BorderEdge[] = [
  // --- America del Nord (terra) ---
  { a: 'alaska', b: 'territori_del_nord_ovest', kind: 'land' },
  { a: 'alaska', b: 'alberta', kind: 'land' },
  { a: 'territori_del_nord_ovest', b: 'alberta', kind: 'land' },
  { a: 'territori_del_nord_ovest', b: 'ontario', kind: 'land' },
  { a: 'territori_del_nord_ovest', b: 'groenlandia', kind: 'land' },
  { a: 'alberta', b: 'ontario', kind: 'land' },
  { a: 'alberta', b: 'stati_uniti_occidentali', kind: 'land' },
  { a: 'ontario', b: 'groenlandia', kind: 'land' },
  { a: 'ontario', b: 'quebec', kind: 'land' },
  { a: 'ontario', b: 'stati_uniti_occidentali', kind: 'land' },
  { a: 'ontario', b: 'stati_uniti_orientali', kind: 'land' },
  { a: 'quebec', b: 'stati_uniti_orientali', kind: 'land' },
  { a: 'stati_uniti_occidentali', b: 'stati_uniti_orientali', kind: 'land' },
  { a: 'stati_uniti_occidentali', b: 'america_centrale', kind: 'land' },
  { a: 'stati_uniti_orientali', b: 'america_centrale', kind: 'land' },

  // --- Ponte Nord-Sud America (terra) ---
  { a: 'america_centrale', b: 'venezuela', kind: 'land' },

  // --- America del Sud (terra) ---
  { a: 'venezuela', b: 'brasile', kind: 'land' },
  { a: 'venezuela', b: 'peru', kind: 'land' },
  { a: 'brasile', b: 'peru', kind: 'land' },
  { a: 'brasile', b: 'argentina', kind: 'land' },
  { a: 'peru', b: 'argentina', kind: 'land' },

  // --- Europa (terra) ---
  { a: 'scandinavia', b: 'ucraina', kind: 'land' },
  { a: 'europa_settentrionale', b: 'ucraina', kind: 'land' },
  { a: 'europa_settentrionale', b: 'europa_occidentale', kind: 'land' },
  { a: 'europa_settentrionale', b: 'europa_meridionale', kind: 'land' },
  { a: 'europa_occidentale', b: 'europa_meridionale', kind: 'land' },
  { a: 'europa_meridionale', b: 'ucraina', kind: 'land' },

  // --- Ponti Europa-Asia (terra) ---
  { a: 'europa_meridionale', b: 'medio_oriente', kind: 'land' },
  { a: 'ucraina', b: 'medio_oriente', kind: 'land' },
  { a: 'ucraina', b: 'afghanistan', kind: 'land' },
  { a: 'ucraina', b: 'urali', kind: 'land' },

  // --- Africa (terra) ---
  { a: 'africa_del_nord', b: 'egitto', kind: 'land' },
  { a: 'africa_del_nord', b: 'africa_orientale', kind: 'land' },
  { a: 'africa_del_nord', b: 'congo', kind: 'land' },
  { a: 'egitto', b: 'africa_orientale', kind: 'land' },
  { a: 'africa_orientale', b: 'congo', kind: 'land' },
  { a: 'africa_orientale', b: 'africa_del_sud', kind: 'land' },
  { a: 'congo', b: 'africa_del_sud', kind: 'land' },

  // --- Ponti Africa-Asia ---
  { a: 'egitto', b: 'medio_oriente', kind: 'land' },
  // [CASO DUBBIO D1 - INCLUSO]: Stretto di Bab-el-Mandeb (i poligoni distano 1.2pt nel PDF senza tratteggio, incluso come confine valido)
  { a: 'africa_orientale', b: 'medio_oriente', kind: 'land', note: 'D1: Bab-el-Mandeb' },

  // --- Asia (terra) ---
  { a: 'medio_oriente', b: 'afghanistan', kind: 'land' },
  { a: 'medio_oriente', b: 'india', kind: 'land' },
  // [CASO DUBBIO D3 - INCLUSO]: Confine terrestre reale di ~17pt su Planisfero.pdf (corridoio del Kashmir tra Medio Oriente e Cina)
  { a: 'medio_oriente', b: 'cina', kind: 'land', note: 'D3: Corridoio Kashmir su Planisfero.pdf' },
  // [CASO DUBBIO D2 - ESCLUSO]: Su Planisfero.pdf Afghanistan e India sono separati dalla striscia del Medio Oriente (distanza 4.6pt)
  // { a: 'afghanistan', b: 'india', kind: 'land', note: 'D2: Escluso perché separati su Planisfero.pdf' },
  { a: 'afghanistan', b: 'urali', kind: 'land' },
  { a: 'afghanistan', b: 'cina', kind: 'land' },
  { a: 'urali', b: 'siberia', kind: 'land' },
  { a: 'urali', b: 'cina', kind: 'land' },
  { a: 'siberia', b: 'jacuzia', kind: 'land' },
  { a: 'siberia', b: 'cita', kind: 'land' },
  { a: 'siberia', b: 'mongolia', kind: 'land' },
  { a: 'siberia', b: 'cina', kind: 'land' },
  { a: 'jacuzia', b: 'cita', kind: 'land' },
  { a: 'jacuzia', b: 'kamchatka', kind: 'land' },
  { a: 'cita', b: 'kamchatka', kind: 'land' },
  { a: 'cita', b: 'mongolia', kind: 'land' },
  { a: 'kamchatka', b: 'mongolia', kind: 'land' },
  { a: 'mongolia', b: 'cina', kind: 'land' },
  { a: 'cina', b: 'india', kind: 'land' },
  { a: 'cina', b: 'siam', kind: 'land' },
  { a: 'india', b: 'siam', kind: 'land' },

  // --- Oceania (terra) ---
  { a: 'australia_occidentale', b: 'australia_orientale', kind: 'land' },

  // --- Confini via mare (22 rotte tratteggiate su Planisfero.pdf) ---
  { a: 'groenlandia', b: 'quebec', kind: 'sea' },
  { a: 'groenlandia', b: 'islanda', kind: 'sea' },
  { a: 'islanda', b: 'gran_bretagna', kind: 'sea' },
  { a: 'islanda', b: 'scandinavia', kind: 'sea' },
  { a: 'gran_bretagna', b: 'scandinavia', kind: 'sea' },
  { a: 'gran_bretagna', b: 'europa_settentrionale', kind: 'sea' },
  { a: 'gran_bretagna', b: 'europa_occidentale', kind: 'sea' },
  { a: 'scandinavia', b: 'europa_settentrionale', kind: 'sea' },
  { a: 'brasile', b: 'africa_del_nord', kind: 'sea' },
  { a: 'europa_occidentale', b: 'africa_del_nord', kind: 'sea' },
  { a: 'europa_meridionale', b: 'africa_del_nord', kind: 'sea' },
  { a: 'europa_meridionale', b: 'egitto', kind: 'sea' },
  { a: 'africa_orientale', b: 'madagascar', kind: 'sea' },
  { a: 'africa_del_sud', b: 'madagascar', kind: 'sea' },
  { a: 'giappone', b: 'kamchatka', kind: 'sea' },
  { a: 'giappone', b: 'mongolia', kind: 'sea' },
  { a: 'siam', b: 'indonesia', kind: 'sea' },
  { a: 'indonesia', b: 'nuova_guinea', kind: 'sea' },
  { a: 'indonesia', b: 'australia_occidentale', kind: 'sea' },
  { a: 'nuova_guinea', b: 'australia_occidentale', kind: 'sea' },
  { a: 'nuova_guinea', b: 'australia_orientale', kind: 'sea' },
  { a: 'alaska', b: 'kamchatka', kind: 'sea', wrap: true },
] as const;

/** Grafo simmetrico di adiacenza: TerritoryId -> TerritoryId[] */
export const ADJACENCY: Record<TerritoryId, readonly TerritoryId[]> = (() => {
  const map = {} as Record<TerritoryId, TerritoryId[]>;
  for (const id of ALL_TERRITORY_IDS) {
    map[id] = [];
  }
  for (const edge of BORDER_EDGES) {
    if (!map[edge.a].includes(edge.b)) map[edge.a].push(edge.b);
    if (!map[edge.b].includes(edge.a)) map[edge.b].push(edge.a);
  }
  return map;
})();

export function areAdjacent(a: TerritoryId, b: TerritoryId): boolean {
  return ADJACENCY[a]?.includes(b) ?? false;
}
