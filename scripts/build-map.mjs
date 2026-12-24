import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extractPath = path.join(rootDir, 'tools', 'pdf-extract', 'out', 'map_extract.json');

if (!fs.existsSync(extractPath)) {
  throw new Error(`Missing extracted JSON at ${extractPath}`);
}

const raw = JSON.parse(fs.readFileSync(extractPath, 'utf8'));

/** Canonical metadata for the 42 territories of "Terre Contese" */
const TERRITORY_META = [
  // America del Nord (+5, 9)
  { id: 'alaska', pdfName: 'Alaska', name: 'Alaska', continent: 'north_america', symbol: 'infantry' },
  { id: 'territori_del_nord_ovest', pdfName: 'Territori del Nord Ovest', name: 'Territori del Nord Ovest', continent: 'north_america', symbol: 'tank' },
  { id: 'alberta', pdfName: 'Alberta', name: 'Alberta', continent: 'north_america', symbol: 'infantry' },
  { id: 'ontario', pdfName: 'Ontario', name: 'Ontario', continent: 'north_america', symbol: 'cavalry' },
  { id: 'quebec', pdfName: 'Quebec', name: 'Quebec', continent: 'north_america', symbol: 'tank' },
  { id: 'stati_uniti_occidentali', pdfName: 'Stati Uniti Occidentali', name: 'Stati Uniti Occidentali', continent: 'north_america', symbol: 'infantry' },
  { id: 'stati_uniti_orientali', pdfName: 'Stati Uniti Orientali', name: 'Stati Uniti Orientali', continent: 'north_america', symbol: 'tank' },
  { id: 'america_centrale', pdfName: 'America Centrale', name: 'America Centrale', continent: 'north_america', symbol: 'cavalry' },
  { id: 'groenlandia', pdfName: 'Groenlandia', name: 'Groenlandia', continent: 'north_america', symbol: 'cavalry' },

  // America del Sud (+2, 4)
  { id: 'venezuela', pdfName: 'Venezuela', name: 'Venezuela', continent: 'south_america', symbol: 'tank' },
  { id: 'brasile', pdfName: 'Brasile', name: 'Brasile', continent: 'south_america', symbol: 'tank' },
  { id: 'peru', pdfName: 'Perù', name: 'Perù', continent: 'south_america', symbol: 'cavalry' },
  { id: 'argentina', pdfName: 'Argentina', name: 'Argentina', continent: 'south_america', symbol: 'infantry' },

  // Europa (+5, 7)
  { id: 'islanda', pdfName: 'Islanda', name: 'Islanda', continent: 'europe', symbol: 'infantry' },
  { id: 'scandinavia', pdfName: 'Scandinavia', name: 'Scandinavia', continent: 'europe', symbol: 'tank' },
  { id: 'ucraina', pdfName: 'Ucraina', name: 'Ucraina', continent: 'europe', symbol: 'tank' },
  { id: 'gran_bretagna', pdfName: 'Gran Bretagna', name: 'Gran Bretagna', continent: 'europe', symbol: 'cavalry' },
  { id: 'europa_settentrionale', pdfName: 'Europa Settentrionale', name: 'Europa Settentrionale', continent: 'europe', symbol: 'cavalry' },
  { id: 'europa_occidentale', pdfName: 'Europa Occidentale', name: 'Europa Occidentale', continent: 'europe', symbol: 'infantry' },
  { id: 'europa_meridionale', pdfName: 'Europa Meridionale', name: 'Europa Meridionale', continent: 'europe', symbol: 'cavalry' },

  // Africa (+3, 6)
  { id: 'africa_del_nord', pdfName: 'Africa del Nord', name: 'Africa del Nord', continent: 'africa', symbol: 'infantry' },
  { id: 'egitto', pdfName: 'Egitto', name: 'Egitto', continent: 'africa', symbol: 'infantry' },
  { id: 'congo', pdfName: 'Congo', name: 'Congo', continent: 'africa', symbol: 'cavalry' },
  { id: 'africa_orientale', pdfName: 'Africa Orientale', name: 'Africa Orientale', continent: 'africa', symbol: 'tank' },
  { id: 'africa_del_sud', pdfName: 'Africa del Sud', name: 'Africa del Sud', continent: 'africa', symbol: 'tank' },
  { id: 'madagascar', pdfName: 'Madagascar', name: 'Madagascar', continent: 'africa', symbol: 'infantry' },

  // Asia (+7, 12)
  { id: 'urali', pdfName: 'Urali', name: 'Urali', continent: 'asia', symbol: 'cavalry' },
  { id: 'afghanistan', pdfName: 'Afghanistan', name: 'Afghanistan', continent: 'asia', symbol: 'infantry' },
  { id: 'medio_oriente', pdfName: 'Medio Oriente', name: 'Medio Oriente', continent: 'asia', symbol: 'tank' },
  { id: 'siberia', pdfName: 'Siberia', name: 'Siberia', continent: 'asia', symbol: 'tank' },
  { id: 'jacuzia', pdfName: 'Jacuzia', name: 'Jacuzia', continent: 'asia', symbol: 'cavalry' },
  { id: 'kamchatka', pdfName: 'Kamchatka', name: 'Kamchatka', continent: 'asia', symbol: 'cavalry' },
  { id: 'cita', pdfName: 'Cita', name: 'Čita', continent: 'asia', symbol: 'infantry' },
  { id: 'mongolia', pdfName: 'Mongolia', name: 'Mongolia', continent: 'asia', symbol: 'tank' },
  { id: 'cina', pdfName: 'Cina', name: 'Cina', continent: 'asia', symbol: 'cavalry' },
  { id: 'india', pdfName: 'India', name: 'India', continent: 'asia', symbol: 'infantry' },
  { id: 'siam', pdfName: 'Siam', name: 'Siam', continent: 'asia', symbol: 'tank' },
  { id: 'giappone', pdfName: 'Giappone', name: 'Giappone', continent: 'asia', symbol: 'infantry' },

  // Oceania (+2, 4)
  { id: 'indonesia', pdfName: 'Indonesia', name: 'Indonesia', continent: 'oceania', symbol: 'cavalry' },
  { id: 'nuova_guinea', pdfName: 'Nuova Guinea', name: 'Nuova Guinea', continent: 'oceania', symbol: 'cavalry' },
  { id: 'australia_occidentale', pdfName: 'Australia Occidentale', name: 'Australia Occidentale', continent: 'oceania', symbol: 'tank' },
  { id: 'australia_orientale', pdfName: 'Australia Orientale', name: 'Australia Orientale', continent: 'oceania', symbol: 'infantry' },
];

/** Parse M/L/C/Z SVG path data into polygon point rings */
function parseRings(d) {
  const rings = [];
  let current = [];
  const rx = /([MLCZ])([^MLCZ]*)/gi;
  let m;
  while ((m = rx.exec(d)) !== null) {
    const cmd = m[1].toUpperCase();
    const nums = m[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (cmd === 'M') {
      if (current.length >= 3) rings.push(current);
      current = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        current.push([nums[i], nums[i + 1]]);
      }
    } else if (cmd === 'L') {
      for (let i = 0; i + 1 < nums.length; i += 2) {
        current.push([nums[i], nums[i + 1]]);
      }
    } else if (cmd === 'C') {
      for (let i = 0; i + 5 < nums.length; i += 6) {
        current.push([nums[i + 4], nums[i + 5]]);
      }
    } else if (cmd === 'Z') {
      if (current.length >= 3) rings.push(current);
      current = [];
    }
  }
  if (current.length >= 3) rings.push(current);
  return rings;
}

function pointInEvenOdd(rings, x, y) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / l2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const qx = ax + t * dx - px;
  const qy = ay + t * dy - py;
  return qx * qx + qy * qy;
}

function clearance(rings, x, y) {
  if (!pointInEvenOdd(rings, x, y)) return -1;
  let minD2 = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const d2 = segDist2(x, y, a[0], a[1], b[0], b[1]);
      if (d2 < minD2) minD2 = d2;
    }
  }
  return Math.sqrt(minD2);
}

/** Find visual center (pole of inaccessibility) inside the territory polygon */
function findVisualCenter(d, bbox, fallbackX, fallbackY) {
  const rings = parseRings(d);
  const [minX, minY, maxX, maxY] = bbox;
  let bestX = fallbackX;
  let bestY = fallbackY;
  let bestDist = clearance(rings, fallbackX, fallbackY);

  const steps = 36;
  const stepX = (maxX - minX) / steps;
  const stepY = (maxY - minY) / steps;

  for (let ix = 1; ix < steps; ix++) {
    const x = minX + ix * stepX;
    for (let iy = 1; iy < steps; iy++) {
      const y = minY + iy * stepY;
      const dist = clearance(rings, x, y);
      if (dist > bestDist) {
        bestDist = dist;
        bestX = x;
        bestY = y;
      }
    }
  }

  // Two refinement passes around best point
  let rx = stepX;
  let ry = stepY;
  for (let pass = 0; pass < 2; pass++) {
    const cx = bestX;
    const cy = bestY;
    for (let ix = -4; ix <= 4; ix++) {
      for (let iy = -4; iy <= 4; iy++) {
        const x = cx + (ix * rx) / 4;
        const y = cy + (iy * ry) / 4;
        const dist = clearance(rings, x, y);
        if (dist > bestDist) {
          bestDist = dist;
          bestX = x;
          bestY = y;
        }
      }
    }
    rx /= 4;
    ry /= 4;
  }

  return [Number(bestX.toFixed(1)), Number(bestY.toFixed(1))];
}

function roundPathD(d) {
  return d.replace(/-?\d+\.\d+/g, (num) => Number(Number(num).toFixed(1)).toString());
}

const byPdfName = new Map(raw.territories.map((t) => [t.name, t]));
const pdfNameToId = new Map(TERRITORY_META.map((m) => [m.pdfName, m.id]));

const territoriesOut = [];
const pathsOut = {};

for (const meta of TERRITORY_META) {
  const extracted = byPdfName.get(meta.pdfName);
  if (!extracted) {
    throw new Error(`Territory not found in map_extract.json: ${meta.pdfName}`);
  }
  const [markerX, markerY] = findVisualCenter(extracted.d, extracted.bbox, extracted.cx, extracted.cy);
  territoriesOut.push({
    id: meta.id,
    name: meta.name,
    continent: meta.continent,
    cardSymbol: meta.symbol,
    markerX,
    markerY,
    originalColor: extracted.color,
    bbox: extracted.bbox.map((n) => Number(n.toFixed(1))),
  });
  pathsOut[meta.id] = roundPathD(extracted.d);
}

// Parse sea lines from PDF
const seaLines = raw.sea.map((entry) => {
  const [coordsStr, fromName, toName] = entry.split('|');
  const [x1, y1, x2, y2] = coordsStr.split(',').map((v) => Number(Number(v).toFixed(1)));
  return {
    x1,
    y1,
    x2,
    y2,
    from: pdfNameToId.get(fromName) ?? fromName,
    to: toName === 'EDGE' ? 'EDGE' : (pdfNameToId.get(toName) ?? toName),
  };
});

const decorOut = raw.decor.map((item) => ({
  kind: item.kind,
  color: item.color,
  d: roundPathD(item.d),
}));

// 1. Write shared/src/map/territories.ts
const sharedMapDir = path.join(rootDir, 'shared', 'src', 'map');
fs.mkdirSync(sharedMapDir, { recursive: true });

const territoryIdsUnion = TERRITORY_META.map((m) => `'${m.id}'`).join('\n  | ');

const territoriesTs = `// AUTO-GENERATED by scripts/build-map.mjs — DO NOT EDIT MANUALLY
import type { ContinentId } from './continents.js';

export type CardSymbol = 'tank' | 'cavalry' | 'infantry';

export type TerritoryId =
  | ${territoryIdsUnion};

export interface TerritoryDef {
  id: TerritoryId;
  name: string;
  continent: ContinentId;
  cardSymbol: CardSymbol;
  markerX: number;
  markerY: number;
  originalColor: string;
  bbox: [number, number, number, number];
}

export const TERRITORIES: readonly TerritoryDef[] = ${JSON.stringify(territoriesOut, null, 2)} as const;

export const TERRITORY_BY_ID: Record<TerritoryId, TerritoryDef> = Object.fromEntries(
  TERRITORIES.map((t) => [t.id, t])
) as Record<TerritoryId, TerritoryDef>;

export const ALL_TERRITORY_IDS: readonly TerritoryId[] = TERRITORIES.map((t) => t.id);
`;

fs.writeFileSync(path.join(sharedMapDir, 'territories.ts'), territoriesTs, 'utf8');

// 2. Write client/src/data/mapPaths.generated.ts
const clientDataDir = path.join(rootDir, 'client', 'src', 'data');
fs.mkdirSync(clientDataDir, { recursive: true });

const mapPathsTs = `// AUTO-GENERATED by scripts/build-map.mjs — DO NOT EDIT MANUALLY
import type { TerritoryId } from '@risiko/shared';

export const MAP_VIEWBOX = {
  width: 1683.78,
  height: 1190.55,
  string: '0 0 1683.78 1190.55',
} as const;

export interface SeaRouteSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  from: string;
  to: string;
}

export interface MapDecorPath {
  kind: 'shadow' | 'island';
  color: string;
  d: string;
}

export const TERRITORY_PATHS: Record<TerritoryId, string> = ${JSON.stringify(pathsOut, null, 2)};

export const SEA_ROUTE_SEGMENTS: readonly SeaRouteSegment[] = ${JSON.stringify(seaLines, null, 2)};

export const MAP_DECOR_PATHS: readonly MapDecorPath[] = ${JSON.stringify(decorOut, null, 2)};
`;

fs.writeFileSync(path.join(clientDataDir, 'mapPaths.generated.ts'), mapPathsTs, 'utf8');

// 3. Write client/public/assets/planisfero.svg
const publicAssetsDir = path.join(rootDir, 'client', 'public', 'assets');
fs.mkdirSync(publicAssetsDir, { recursive: true });

const svgLines = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1683.78 1190.55">`,
  `  <rect width="1683.78" height="1190.55" fill="#3b6e78" />`,
  `  <g id="decor">`,
  ...decorOut.map((d) =>
    d.kind === 'shadow'
      ? `    <path d="${d.d}" fill="${d.color}" />`
      : `    <path d="${d.d}" fill="${d.color}" stroke="#0c2f38" stroke-width="1.2" />`
  ),
  `  </g>`,
  `  <g id="territories" fill-rule="evenodd" stroke="#0c2f38" stroke-width="1.56" stroke-linejoin="round">`,
  ...territoriesOut.map(
    (t) => `    <path id="${t.id}" data-name="${t.name}" fill="${t.originalColor}" d="${pathsOut[t.id]}" />`
  ),
  `  </g>`,
  `  <g id="sea-routes" stroke="#ffffff" stroke-width="2.55" stroke-linecap="round" stroke-dasharray="0.3 6">`,
  ...seaLines.map((s) => `    <line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" />`),
  `  </g>`,
  `</svg>`,
];

fs.writeFileSync(path.join(publicAssetsDir, 'planisfero.svg'), svgLines.join('\n'), 'utf8');

console.log(`Generated 42 territories, ${seaLines.length} sea segments, and planisfero.svg successfully.`);
