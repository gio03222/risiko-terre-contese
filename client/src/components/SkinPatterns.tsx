import React from 'react';
import {
  PLAYER_COLOR_META,
  TERRITORIES,
  type PlayerColor,
  type PlayerSkin,
  type PresetSkinId,
  type TerritoryId,
} from '@risiko/shared';
import { MAP_VIEWBOX, TERRITORY_PATHS } from '../data/mapPaths.generated';

const W = MAP_VIEWBOX.width; // 1683.78
const H = MAP_VIEWBOX.height; // 1190.55

/** Genera macchie mimetiche organiche deterministiche sull'intero planisfero 1683.78 x 1190.55 (zero pattern annidati per compatibilità 100% iOS Safari) */
interface CamoPatch {
  d: string;
  fill: string;
  opacity?: number;
}

function buildCamoPatches(seedStart: number, palette: readonly string[], count: number): CamoPatch[] {
  let s = seedStart >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  const patches: CamoPatch[] = [];
  for (let i = 0; i < count; i++) {
    const cx = next() * (W + 140) - 70;
    const cy = next() * (H + 140) - 70;
    const rx = 48 + next() * 95;
    const ry = 32 + next() * 68;
    const rot = (next() - 0.5) * 1.8;
    const fill = palette[i % palette.length];

    // Curva chiusa morbida a 6 punti attorno a (cx, cy)
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      const jitter = 0.72 + next() * 0.56;
      const lx = Math.cos(ang) * rx * jitter;
      const ly = Math.sin(ang) * ry * jitter;
      const gx = cx + lx * Math.cos(rot) - ly * Math.sin(rot);
      const gy = cy + lx * Math.sin(rot) + ly * Math.cos(rot);
      pts.push([gx, gy]);
    }

    let d = '';
    for (let k = 0; k < 6; k++) {
      const p0 = pts[k];
      const p1 = pts[(k + 1) % 6];
      const mx = (p0[0] + p1[0]) / 2;
      const my = (p0[1] + p1[1]) / 2;
      if (k === 0) {
        const prev = pts[5];
        d += `M ${((prev[0] + p0[0]) / 2).toFixed(1)} ${((prev[1] + p0[1]) / 2).toFixed(1)} `;
      }
      d += `Q ${p0[0].toFixed(1)} ${p0[1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)} `;
    }
    d += 'Z';
    patches.push({ d, fill, opacity: 0.88 });
  }
  return patches;
}

const FOREST_CAMO_PATCHES = buildCamoPatches(
  4219,
  ['#2f5d34', '#162919', '#4f773b', '#5e4b35', '#234427'],
  115
);

const DESERT_CAMO_PATCHES = buildCamoPatches(
  8831,
  ['#d8be94', '#9c784c', '#6e5032', '#ebd7b7', '#b59264'],
  115
);

const NEBULA_STARS = (() => {
  let s = 77123 >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const stars: Array<{ x: number; y: number; r: number; op: number }> = [];
  for (let i = 0; i < 160; i++) {
    stars.push({
      x: Number((next() * W).toFixed(1)),
      y: Number((next() * H).toFixed(1)),
      r: Number((1.1 + next() * 2.5).toFixed(1)),
      op: Number((0.45 + next() * 0.55).toFixed(2)),
    });
  }
  return stars;
})();

const MAGMA_VEINS = (() => {
  let s = 9917 >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  const paths: string[] = [];
  for (let i = 0; i < 28; i++) {
    let x = next() * W;
    let y = next() * H;
    let d = `M ${x.toFixed(1)} ${y.toFixed(1)}`;
    const segs = 4 + Math.floor(next() * 4);
    for (let k = 0; k < segs; k++) {
      x += (next() - 0.45) * 210;
      y += (next() - 0.45) * 165;
      d += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    paths.push(d);
  }
  return paths;
})();

const CARBON_STRIPES = (() => {
  const lines: number[] = [];
  const step = 22;
  for (let offset = -H; offset < W + H; offset += step) {
    lines.push(offset);
  }
  return lines;
})();

function renderPresetGradients(presetId: PresetSkinId, uid: string): React.ReactNode {
  if (presetId === 'carbon') {
    return (
      <linearGradient id={`${uid}-sheen`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#12151c" />
        <stop offset="48%" stopColor="#262d3b" />
        <stop offset="100%" stopColor="#101319" />
      </linearGradient>
    );
  }
  if (presetId === 'nebula') {
    return (
      <>
        <linearGradient id={`${uid}-space`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#09061a" />
          <stop offset="50%" stopColor="#1b103a" />
          <stop offset="100%" stopColor="#071529" />
        </linearGradient>
        <radialGradient id={`${uid}-cloud1`} cx="32%" cy="42%" r="42%">
          <stop offset="0%" stopColor="#db2777" stopOpacity="0.72" />
          <stop offset="55%" stopColor="#7c3aed" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#1b103a" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-cloud2`} cx="72%" cy="56%" r="44%">
          <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.68" />
          <stop offset="55%" stopColor="#3b82f6" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#071529" stopOpacity="0" />
        </radialGradient>
      </>
    );
  }
  return null;
}

function renderPresetContent(presetId: PresetSkinId, uid: string): React.ReactNode {
  switch (presetId) {
    case 'camo_forest':
      return (
        <>
          <rect width={W} height={H} fill="#1e3822" />
          {FOREST_CAMO_PATCHES.map((p, idx) => (
            <path key={idx} d={p.d} fill={p.fill} fillOpacity={p.opacity} />
          ))}
        </>
      );

    case 'camo_desert':
      return (
        <>
          <rect width={W} height={H} fill="#c4a476" />
          {DESERT_CAMO_PATCHES.map((p, idx) => (
            <path key={idx} d={p.d} fill={p.fill} fillOpacity={p.opacity} />
          ))}
        </>
      );

    case 'carbon':
      return (
        <>
          <rect width={W} height={H} fill={`url(#${uid}-sheen)`} />
          <g stroke="#394256" strokeWidth="6.5" strokeOpacity="0.55">
            {CARBON_STRIPES.map((off, idx) => (
              <line key={`c1-${idx}`} x1={off} y1={0} x2={off + H} y2={H} />
            ))}
          </g>
          <g stroke="#0b0d12" strokeWidth="5" strokeOpacity="0.7" strokeDasharray="11 11">
            {CARBON_STRIPES.map((off, idx) => (
              <line key={`c2-${idx}`} x1={off + 11} y1={0} x2={off + 11 - H} y2={H} />
            ))}
          </g>
        </>
      );

    case 'obsidian_magma':
      return (
        <>
          <rect width={W} height={H} fill="#141019" />
          <g fill="none" stroke="#9a3412" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" strokeOpacity="0.55">
            {MAGMA_VEINS.map((d, idx) => (
              <path key={`m-glow-${idx}`} d={d} />
            ))}
          </g>
          <g fill="none" stroke="#f97316" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round">
            {MAGMA_VEINS.map((d, idx) => (
              <path key={`m-core-${idx}`} d={d} />
            ))}
          </g>
          <g fill="none" stroke="#fde047" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeOpacity="0.9">
            {MAGMA_VEINS.map((d, idx) => (
              <path key={`m-hot-${idx}`} d={d} />
            ))}
          </g>
        </>
      );

    case 'nebula':
      return (
        <>
          <rect width={W} height={H} fill={`url(#${uid}-space)`} />
          <rect width={W} height={H} fill={`url(#${uid}-cloud1)`} />
          <rect width={W} height={H} fill={`url(#${uid}-cloud2)`} />
          <g fill="#ffffff">
            {NEBULA_STARS.map((st, idx) => (
              <circle key={idx} cx={st.x} cy={st.y} r={st.r} fillOpacity={st.op} />
            ))}
          </g>
        </>
      );
  }
}

/**
 * Definizione <pattern patternUnits="userSpaceOnUse" width="1683.78" height="1190.55">
 * da inserire in <defs> dell'SVG principale per l'effetto "gratta e vinci" su coordinate mondo assolute.
 */
export const PlayerSkinPatternDef: React.FC<{
  patternId: string;
  skin: PlayerSkin;
}> = ({ patternId, skin }) => {
  if (skin.kind === 'classic') return null;

  return (
    <>
      {skin.kind === 'preset' && renderPresetGradients(skin.presetId, patternId)}
      <pattern
        id={patternId}
        patternUnits="userSpaceOnUse"
        x={0}
        y={0}
        width={W}
        height={H}
      >
        {skin.kind === 'custom' ? (
          <image
            href={skin.imageDataUrl}
            x={0}
            y={0}
            width={W}
            height={H}
            preserveAspectRatio="xMidYMid slice"
          />
        ) : (
          renderPresetContent(skin.presetId, patternId)
        )}
      </pattern>
    </>
  );
};

// Territori campione distribuiti sul planisfero per l'anteprima "gratta e vinci" in Lobby
const PREVIEW_SCRATCHED_TERRITORIES: ReadonlySet<TerritoryId> = new Set<TerritoryId>([
  'brasile',
  'argentina',
  'europa_occidentale',
  'europa_meridionale',
  'europa_settentrionale',
  'africa_del_nord',
  'egitto',
  'cina',
  'india',
  'australia_orientale',
  'stati_uniti_orientali',
  'ontario',
]);

/** Mini-anteprima ritagliata sul planisfero per verificare l'effetto "gratta e vinci" in Lobby */
export const SkinPlanispherePreview: React.FC<{
  skin: PlayerSkin;
  color: PlayerColor;
}> = ({ skin, color }) => {
  const meta = PLAYER_COLOR_META[color];
  const patternId = `lobby-skin-preview-${color}`;
  const isClassic = skin.kind === 'classic';

  return (
    <div className="w-full rounded-2xl bg-[#274b53] border border-slate-700/80 overflow-hidden shadow-inner">
      <svg
        viewBox={MAP_VIEWBOX.string}
        className="w-full h-28 sm:h-36 block"
        aria-label="Anteprima skin sul planisfero"
      >
        <defs>
          {!isClassic && <PlayerSkinPatternDef patternId={patternId} skin={skin} />}
        </defs>

        {/* Territori non ancora conquistati (oscurati) */}
        <g fillRule="evenodd" strokeLinejoin="round">
          {TERRITORIES.map((t) => {
            if (PREVIEW_SCRATCHED_TERRITORIES.has(t.id)) return null;
            return (
              <path
                key={`bg-${t.id}`}
                d={TERRITORY_PATHS[t.id]}
                fill="#0f1f24"
                fillOpacity={0.55}
                stroke="#1e3840"
                strokeWidth={2}
              />
            );
          })}
        </g>

        {/* Territori "grattati/conquistati": rivelano la fetta esatta della skin + velo ~15% + bordo colore giocatore */}
        <g fillRule="evenodd" strokeLinejoin="round">
          {TERRITORIES.map((t) => {
            if (!PREVIEW_SCRATCHED_TERRITORIES.has(t.id)) return null;
            return (
              <React.Fragment key={`fg-${t.id}`}>
                <path
                  d={TERRITORY_PATHS[t.id]}
                  fill={isClassic ? meta.mapFill : `url(#${patternId})`}
                  stroke="#091e24"
                  strokeWidth={4}
                />
                {!isClassic && (
                  <path
                    d={TERRITORY_PATHS[t.id]}
                    fill={meta.mapFill}
                    fillOpacity={0.15}
                    stroke={meta.hex}
                    strokeWidth={3.5}
                  />
                )}
              </React.Fragment>
            );
          })}
        </g>
      </svg>
    </div>
  );
};
