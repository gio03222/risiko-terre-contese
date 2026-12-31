import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchRef,
} from 'react-zoom-pan-pinch';
import { Crosshair, Eye, Plus, Minus } from 'lucide-react';
import {
  BORDER_EDGES,
  PLAYER_COLOR_META,
  TERRITORIES,
  type PlayerColor,
  type PlayerSkin,
  type TerritoryId,
  type TerritoryState,
} from '@risiko/shared';
import {
  MAP_DECOR_PATHS,
  MAP_VIEWBOX,
  SEA_ROUTE_SEGMENTS,
  TERRITORY_PATHS,
} from '../data/mapPaths.generated';
import type {
  ActiveAttackArrow,
  ActiveMoveArrow,
  TerritoryDeltaBubble,
  TerritoryPulseEffect,
} from '../hooks/useMapFeedback';
import { PlayerSkinPatternDef } from './SkinPatterns';

export interface MarkerOverride {
  x: number;
  y: number;
}

export interface PreviewAttackArrow {
  from: TerritoryId;
  to: TerritoryId;
  colorHex: string;
}

export interface PreviewMoveArrow {
  from: TerritoryId;
  to: TerritoryId;
  colorHex: string;
  textHex: string;
  count?: number;
}

interface MapBoardProps {
  territories?: Record<TerritoryId, TerritoryState>;
  playerColorById?: Record<string, PlayerColor>;
  playerSkinsById?: Record<string, PlayerSkin>;
  selectedTerritory: TerritoryId | null;
  highlightedTargets: ReadonlySet<TerritoryId>;
  secondaryTerritory?: TerritoryId | null;
  deltaBubbles?: Partial<Record<TerritoryId, TerritoryDeltaBubble>>;
  territoryPulses?: Partial<Record<TerritoryId, TerritoryPulseEffect>>;
  activeAttackArrows?: ActiveAttackArrow[];
  previewAttackArrow?: PreviewAttackArrow | null;
  activeMoveArrows?: ActiveMoveArrow[];
  previewMoveArrow?: PreviewMoveArrow | null;
  onTerritoryClick: (id: TerritoryId) => void;
  debugMode: boolean;
  markerOverrides: Partial<Record<TerritoryId, MarkerOverride>>;
  onDebugMarkerMove?: (id: TerritoryId, x: number, y: number) => void;
}

function isPacificWrapPair(from: TerritoryId, to: TerritoryId): boolean {
  return (
    (from === 'alaska' && to === 'kamchatka') ||
    (from === 'kamchatka' && to === 'alaska')
  );
}

interface CurvedArrowGeometry {
  paths: string[];
  isShort: boolean;
  /** Punto medio della curva Bezier (usato per la pillola "→ N" sulle frecce di spostamento) */
  labelPoint: { x: number; y: number } | null;
}

/** Calcola 1 curva Bezier quadratica (normale) oppure 2 mezze frecce orizzontali ai bordi (wrap Alaska <-> Kamchatka) */
function buildCurvedArrowGeometry(
  fromPt: { x: number; y: number },
  toPt: { x: number; y: number },
  isWrap: boolean
): CurvedArrowGeometry {
  if (isWrap) {
    const W = MAP_VIEWBOX.width;
    if (fromPt.x < toPt.x) {
      // Alaska (sinistra) -> esce a sinistra, rientra da destra -> Kamchatka
      const p1 = `M ${(fromPt.x - 18).toFixed(1)} ${fromPt.y.toFixed(1)} Q ${(fromPt.x * 0.45).toFixed(1)} ${(fromPt.y - 14).toFixed(1)} 14 ${(fromPt.y - 4).toFixed(1)}`;
      const p2 = `M ${(W - 8).toFixed(1)} ${(toPt.y - 4).toFixed(1)} Q ${(W - (W - toPt.x) * 0.45).toFixed(1)} ${(toPt.y - 14).toFixed(1)} ${(toPt.x + 22.5).toFixed(1)} ${toPt.y.toFixed(1)}`;
      const labelPoint = {
        x: Math.min(W - 34, toPt.x + 56),
        y: toPt.y - 18,
      };
      return { paths: [p1, p2], isShort: false, labelPoint };
    } else {
      // Kamchatka (destra) -> esce a destra, rientra da sinistra -> Alaska
      const p1 = `M ${(fromPt.x + 18).toFixed(1)} ${fromPt.y.toFixed(1)} Q ${(W - (W - fromPt.x) * 0.45).toFixed(1)} ${(fromPt.y - 14).toFixed(1)} ${(W - 14).toFixed(1)} ${(fromPt.y - 4).toFixed(1)}`;
      const p2 = `M 8 ${(toPt.y - 4).toFixed(1)} Q ${(toPt.x * 0.45).toFixed(1)} ${(toPt.y - 14).toFixed(1)} ${(toPt.x - 22.5).toFixed(1)} ${toPt.y.toFixed(1)}`;
      const labelPoint = {
        x: Math.max(34, toPt.x - 42),
        y: toPt.y - 18,
      };
      return { paths: [p1, p2], isShort: false, labelPoint };
    }
  }

  const dx = toPt.x - fromPt.x;
  const dy = toPt.y - fromPt.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return { paths: [], isShort: false, labelPoint: null };

  const isShort = dist < 76;
  const ux = dx / dist;
  const uy = dy / dist;
  const startPad = Math.min(18, dist * 0.24);
  // Arretra leggermente il punto finale così la punta più grossa si ferma appena sul bordo esterno del badge (r=15.5)
  const endPad = isShort ? Math.min(20.5, dist * 0.34) : Math.min(22.5, dist * 0.32);

  const sx = fromPt.x + ux * startPad;
  const sy = fromPt.y + uy * startPad;
  const ex = toPt.x - ux * endPad;
  const ey = toPt.y - uy * endPad;

  // Curvatura morbida orientata coerentemente verso l'alto
  let nx = -uy;
  let ny = ux;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const curveOffset = isShort
    ? Math.min(22, Math.max(12, dist * 0.2))
    : Math.min(54, Math.max(22, dist * 0.22));
  const cx = (sx + ex) / 2 + nx * curveOffset;
  const cy = (sy + ey) / 2 + ny * curveOffset;

  // Punto medio esatto della Bezier quadratica a t = 0.5
  const labelPoint = {
    x: 0.25 * sx + 0.5 * cx + 0.25 * ex,
    y: 0.25 * sy + 0.5 * cy + 0.25 * ey,
  };

  return {
    paths: [
      `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    ],
    isShort,
    labelPoint,
  };
}

const GRID_X = [
  19.8, 156.8, 294.0, 430.9, 567.8, 705.0, 841.9, 978.8, 1116.0, 1252.9, 1389.8, 1527.0, 1663.9,
];
const GRID_Y = [197.4, 347.0, 539.1, 682.3, 825.2, 974.8];

export const MapBoard: React.FC<MapBoardProps> = ({
  territories,
  playerColorById,
  playerSkinsById,
  selectedTerritory,
  highlightedTargets,
  secondaryTerritory,
  deltaBubbles,
  territoryPulses,
  activeAttackArrows,
  previewAttackArrow,
  activeMoveArrows,
  previewMoveArrow,
  onTerritoryClick,
  debugMode,
  markerOverrides,
  onDebugMarkerMove,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const transformRef = useRef<ReactZoomPanPinchRef | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
  const [draggingDebugId, setDraggingDebugId] = useState<TerritoryId | null>(null);
  const [useAtlasColors, setUseAtlasColors] = useState(false);
  const [minScale, setMinScale] = useState(0.2);

  const fitMapToContainer = useCallback((animationTime = 0) => {
    const container = containerRef.current;
    const api = transformRef.current;
    if (!container || !api) return;

    const { width: cw, height: ch } = container.getBoundingClientRect();
    if (cw <= 0 || ch <= 0) return;

    const scaleX = cw / MAP_VIEWBOX.width;
    const scaleY = ch / MAP_VIEWBOX.height;
    const fitScale = Math.min(scaleX, scaleY);

    setMinScale(Math.max(0.12, fitScale * 0.85));

    const x = (cw - MAP_VIEWBOX.width * fitScale) / 2;
    const y = (ch - MAP_VIEWBOX.height * fitScale) / 2;
    api.setTransform(x, y, fitScale, animationTime, 'easeOut');
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleFit = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        fitMapToContainer(150);
      }, 200);
    };

    const observer = new ResizeObserver(scheduleFit);
    observer.observe(container);

    window.addEventListener('resize', scheduleFit);
    window.addEventListener('orientationchange', scheduleFit);

    // Fit iniziale appena montato
    const initTimer = setTimeout(() => fitMapToContainer(0), 50);

    return () => {
      if (timer) clearTimeout(timer);
      clearTimeout(initTimer);
      observer.disconnect();
      window.removeEventListener('resize', scheduleFit);
      window.removeEventListener('orientationchange', scheduleFit);
    };
  }, [fitMapToContainer]);

  const markerCoords = useMemo(() => {
    const map = {} as Record<TerritoryId, { x: number; y: number }>;
    for (const t of TERRITORIES) {
      const ov = markerOverrides[t.id];
      map[t.id] = ov ? { x: ov.x, y: ov.y } : { x: t.markerX, y: t.markerY };
    }
    return map;
  }, [markerOverrides]);

  const clientToSvgPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const transformed = pt.matrixTransform(ctm.inverse());
    return {
      x: Math.max(10, Math.min(MAP_VIEWBOX.width - 10, Number(transformed.x.toFixed(1)))),
      y: Math.max(10, Math.min(MAP_VIEWBOX.height - 10, Number(transformed.y.toFixed(1)))),
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!debugMode || !draggingDebugId || !onDebugMarkerMove) return;
    e.stopPropagation();
    const pt = clientToSvgPoint(e.clientX, e.clientY);
    if (pt) {
      onDebugMarkerMove(draggingDebugId, pt.x, pt.y);
    }
  };

  const handleSvgPointerUp = () => {
    if (draggingDebugId) {
      setDraggingDebugId(null);
    }
  };

  const handleTerritoryPointerDown = (e: React.PointerEvent) => {
    pointerDownPos.current = { x: e.clientX, y: e.clientY };
  };

  const handleTerritoryPointerUp = (e: React.PointerEvent, id: TerritoryId) => {
    if (draggingDebugId) return;
    const start = pointerDownPos.current;
    pointerDownPos.current = null;
    if (!start) return;
    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    // Ignora trascinamenti di pan sulla mappa
    if (dist < 8) {
      onTerritoryClick(id);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-h-0 w-full h-full bg-[#3b6e78] overflow-hidden select-none"
    >
      <TransformWrapper
        ref={transformRef}
        initialScale={1}
        minScale={minScale}
        maxScale={Math.max(3.5, minScale * 8)}
        limitToBounds={false}
        centerZoomedOut={false}
        onInit={() => fitMapToContainer(0)}
        wheel={{ step: 0.12 }}
        panning={{ disabled: Boolean(draggingDebugId), velocityDisabled: false }}
        doubleClick={{ disabled: true }}
      >
        <TransformComponent
          wrapperStyle={{ width: '100%', height: '100%', minHeight: 0, flex: 1 }}
          contentStyle={{
            width: `${MAP_VIEWBOX.width}px`,
            height: `${MAP_VIEWBOX.height}px`,
          }}
        >
          <svg
            ref={svgRef}
            width={MAP_VIEWBOX.width}
            height={MAP_VIEWBOX.height}
            viewBox={MAP_VIEWBOX.string}
            className="block max-w-none"
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            onPointerLeave={handleSvgPointerUp}
          >
            <defs>
              <filter id="badgeShadow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow dx="0" dy="2" stdDeviation="2.2" floodColor="#000000" floodOpacity="0.55" />
              </filter>
              {!useAtlasColors &&
                Object.entries(playerSkinsById ?? {}).map(([pid, skin]) =>
                  skin && skin.kind !== 'classic' ? (
                    <PlayerSkinPatternDef
                      key={`skin-def-${pid}`}
                      patternId={`player-skin-${pid}`}
                      skin={skin}
                    />
                  ) : null
                )}
              {previewAttackArrow && (
                <>
                  <marker
                    id="arrow-head-preview"
                    viewBox="0 0 24 20"
                    refX="19.5"
                    refY="10"
                    markerWidth="21"
                    markerHeight="17.5"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 2 2 L 22 10 L 2 18 L 6.5 10 Z"
                      fill={previewAttackArrow.colorHex}
                      stroke="#09111a"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                    />
                  </marker>
                  <marker
                    id="arrow-head-preview-short"
                    viewBox="0 0 24 20"
                    refX="19"
                    refY="10"
                    markerWidth="15.5"
                    markerHeight="13"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 2 2 L 22 10 L 2 18 L 6.5 10 Z"
                      fill={previewAttackArrow.colorHex}
                      stroke="#09111a"
                      strokeWidth="2.4"
                      strokeLinejoin="round"
                    />
                  </marker>
                </>
              )}
              {(activeAttackArrows ?? []).map((arrow) => (
                <React.Fragment key={`m-${arrow.id}-${arrow.seq}`}>
                  <marker
                    id={`arrow-head-${arrow.seq}`}
                    viewBox="0 0 24 20"
                    refX="19.5"
                    refY="10"
                    markerWidth="23"
                    markerHeight="19"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 2 2 L 22 10 L 2 18 L 6.5 10 Z"
                      fill={arrow.colorHex}
                      stroke="#09111a"
                      strokeWidth="2.3"
                      strokeLinejoin="round"
                    />
                  </marker>
                  <marker
                    id={`arrow-head-${arrow.seq}-short`}
                    viewBox="0 0 24 20"
                    refX="19"
                    refY="10"
                    markerWidth="16.5"
                    markerHeight="14"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 2 2 L 22 10 L 2 18 L 6.5 10 Z"
                      fill={arrow.colorHex}
                      stroke="#09111a"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                    />
                  </marker>
                </React.Fragment>
              ))}
              {/* Marker a punta aperta chevron (>) distinti dalle frecce di attacco per gli spostamenti */}
              {previewMoveArrow && (
                <>
                  <marker
                    id="move-head-preview"
                    viewBox="0 0 24 22"
                    refX="17"
                    refY="11"
                    markerWidth="20"
                    markerHeight="18"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke="#09111a"
                      strokeWidth="6.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke={previewMoveArrow.colorHex}
                      strokeWidth="3.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </marker>
                  <marker
                    id="move-head-preview-short"
                    viewBox="0 0 24 22"
                    refX="16.5"
                    refY="11"
                    markerWidth="15"
                    markerHeight="14"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke="#09111a"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke={previewMoveArrow.colorHex}
                      strokeWidth="3.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </marker>
                </>
              )}
              {(activeMoveArrows ?? []).map((mv) => (
                <React.Fragment key={`mm-${mv.id}-${mv.seq}`}>
                  <marker
                    id={`move-head-${mv.seq}`}
                    viewBox="0 0 24 22"
                    refX="17"
                    refY="11"
                    markerWidth="21"
                    markerHeight="19"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke="#09111a"
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke={mv.colorHex}
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </marker>
                  <marker
                    id={`move-head-${mv.seq}-short`}
                    viewBox="0 0 24 22"
                    refX="16.5"
                    refY="11"
                    markerWidth="15.5"
                    markerHeight="14.5"
                    markerUnits="userSpaceOnUse"
                    orient="auto"
                  >
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke="#09111a"
                      strokeWidth="7.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M 4 3 L 18 11 L 4 19"
                      fill="none"
                      stroke={mv.colorHex}
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </marker>
                </React.Fragment>
              ))}
            </defs>

            {/* Mare trasparente: si fonde senza stacchi con il background #3b6e78 (Planisfero.pdf) */}
            <rect width={MAP_VIEWBOX.width} height={MAP_VIEWBOX.height} fill="transparent" />
            <g stroke="#ffffff" strokeOpacity="0.14" strokeWidth="1">
              {GRID_X.map((x) => (
                <line key={`gx-${x}`} x1={x} y1={0} x2={x} y2={MAP_VIEWBOX.height} />
              ))}
              {GRID_Y.map((y) => (
                <line key={`gy-${y}`} x1={0} y1={y} x2={MAP_VIEWBOX.width} y2={y} />
              ))}
            </g>

            {/* Ombra dei continenti e isole non giocabili (Nuova Zelanda, Caraibi, ecc.) */}
            <g pointerEvents="none">
              {MAP_DECOR_PATHS.map((d, idx) =>
                d.kind === 'shadow' ? (
                  <path key={`dec-${idx}`} d={d.d} fill="#1b3a42" fillOpacity="0.7" />
                ) : (
                  <path
                    key={`dec-${idx}`}
                    d={d.d}
                    fill={d.color}
                    stroke="#0c2f38"
                    strokeWidth="1.2"
                  />
                )
              )}
            </g>

            {/* I 42 Territori interattivi vettoriali (con supporto skin "gratta e vinci" + velo 15% + bordo colore giocatore) */}
            <g fillRule="evenodd" strokeLinejoin="round">
              {TERRITORIES.map((t) => {
                const tState = territories?.[t.id];
                const ownerId = tState?.ownerId;
                const ownerColor = ownerId ? playerColorById?.[ownerId] : undefined;
                const colorMeta = ownerColor ? PLAYER_COLOR_META[ownerColor] : undefined;

                const activeSkin =
                  !useAtlasColors && ownerId ? playerSkinsById?.[ownerId] : undefined;
                const hasSkin = Boolean(
                  activeSkin && activeSkin.kind !== 'classic' && colorMeta && ownerId
                );

                const isSelected = selectedTerritory === t.id;
                const isSecondary = secondaryTerritory === t.id;
                const isTarget = highlightedTargets.has(t.id);

                const dimmed = Boolean(
                  selectedTerritory && !isSelected && !isTarget && !isSecondary
                );
                const flatFill =
                  !colorMeta || useAtlasColors ? t.originalColor : colorMeta.mapFill;
                const borderStroke = isSelected
                  ? '#ffffff'
                  : isSecondary
                    ? '#fde047'
                    : isTarget
                      ? '#fef08a'
                      : hasSkin
                        ? colorMeta!.hex
                        : '#0c2f38';
                const borderWidth = isSelected
                  ? 4.4
                  : isTarget || isSecondary
                    ? 3.6
                    : hasSkin
                      ? 2.6
                      : 1.55;

                if (!hasSkin) {
                  return (
                    <path
                      key={t.id}
                      d={TERRITORY_PATHS[t.id]}
                      fill={flatFill}
                      fillOpacity={dimmed ? 0.78 : 0.95}
                      stroke={borderStroke}
                      strokeWidth={borderWidth}
                      className="cursor-pointer transition-[fill-opacity,stroke-width] duration-150 hover:brightness-110"
                      onPointerDown={handleTerritoryPointerDown}
                      onPointerUp={(e) => handleTerritoryPointerUp(e, t.id)}
                    />
                  );
                }

                return (
                  <React.Fragment key={t.id}>
                    <path
                      d={TERRITORY_PATHS[t.id]}
                      fill={`url(#player-skin-${ownerId})`}
                      fillOpacity={dimmed ? 0.76 : 0.98}
                      stroke="#081a20"
                      strokeWidth={borderWidth + 1.2}
                      className="cursor-pointer transition-[fill-opacity] duration-150 hover:brightness-110"
                      onPointerDown={handleTerritoryPointerDown}
                      onPointerUp={(e) => handleTerritoryPointerUp(e, t.id)}
                    />
                    {/* Velo colore base ~15% + bordo netto nel colore base del giocatore per leggibilità immediata */}
                    <path
                      d={TERRITORY_PATHS[t.id]}
                      fill={colorMeta!.mapFill}
                      fillOpacity={0.15}
                      stroke={borderStroke}
                      strokeWidth={borderWidth}
                      pointerEvents="none"
                    />
                  </React.Fragment>
                );
              })}
            </g>

            {/* Linee tratteggiate "Confine via mare" dal PDF + puntini terminali */}
            <g pointerEvents="none">
              {SEA_ROUTE_SEGMENTS.map((seg, i) => (
                <g key={`sea-${i}`}>
                  <line
                    x1={seg.x1}
                    y1={seg.y1}
                    x2={seg.x2}
                    y2={seg.y2}
                    stroke="#ffffff"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeDasharray="0.4 6"
                  />
                  <circle cx={seg.x1} cy={seg.y1} r="2.6" fill="#ffffff" stroke="#0c2f38" strokeWidth="1" />
                  {seg.to !== 'EDGE' && (
                    <circle cx={seg.x2} cy={seg.y2} r="2.6" fill="#ffffff" stroke="#0c2f38" strokeWidth="1" />
                  )}
                </g>
              ))}
            </g>

            {/* Overlay Modalità Debug Mappa (?debug=1): tutti gli 83 confini terra, mare e wrap Pacifico */}
            {debugMode && (
              <g pointerEvents="none">
                {BORDER_EDGES.map((edge, idx) => {
                  const a = markerCoords[edge.a];
                  const b = markerCoords[edge.b];

                  if (edge.wrap) {
                    // Evidenzia il wrap Alaska <-> Kamchatka verso i bordi sinistro e destro
                    return (
                      <g key={`dbg-wrap-${idx}`}>
                        <line
                          x1={a.x}
                          y1={a.y}
                          x2={0}
                          y2={a.y}
                          stroke="#f43f5e"
                          strokeWidth="3.5"
                          strokeDasharray="7 5"
                        />
                        <line
                          x1={b.x}
                          y1={b.y}
                          x2={MAP_VIEWBOX.width}
                          y2={b.y}
                          stroke="#f43f5e"
                          strokeWidth="3.5"
                          strokeDasharray="7 5"
                        />
                        <text
                          x={14}
                          y={a.y - 8}
                          fill="#fecdd3"
                          fontSize="12"
                          fontWeight="800"
                          stroke="#0f172a"
                          strokeWidth="3"
                          paintOrder="stroke"
                        >
                          WRAP ↔ Kamchatka
                        </text>
                        <text
                          x={MAP_VIEWBOX.width - 125}
                          y={b.y - 8}
                          fill="#fecdd3"
                          fontSize="12"
                          fontWeight="800"
                          stroke="#0f172a"
                          strokeWidth="3"
                          paintOrder="stroke"
                        >
                          Alaska ↔ WRAP
                        </text>
                      </g>
                    );
                  }

                  const isDoubtfulApproved = Boolean(edge.note);
                  return (
                    <line
                      key={`dbg-edge-${idx}`}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={
                        isDoubtfulApproved
                          ? '#f59e0b'
                          : edge.kind === 'sea'
                            ? '#38bdf8'
                            : '#10b981'
                      }
                      strokeWidth={isDoubtfulApproved ? 3 : 2}
                      strokeDasharray={edge.kind === 'sea' ? '6 4' : undefined}
                      strokeOpacity="0.9"
                    />
                  );
                })}
              </g>
            )}

            {/* Frecce curve di attacco (anteprima targeting tratteggiata + attacchi attivi solidi) */}
            <g className="pointer-events-none">
              {previewAttackArrow && (() => {
                const fromPt = markerCoords[previewAttackArrow.from];
                const toPt = markerCoords[previewAttackArrow.to];
                const isWrap = isPacificWrapPair(
                  previewAttackArrow.from,
                  previewAttackArrow.to
                );
                const { paths, isShort } = buildCurvedArrowGeometry(fromPt, toPt, isWrap);
                const markerId = isShort ? 'arrow-head-preview-short' : 'arrow-head-preview';
                return paths.map((d, idx) => (
                  <g key={`prev-arrow-${idx}`}>
                    <path
                      d={d}
                      fill="none"
                      stroke="#09111a"
                      strokeWidth="6.8"
                      strokeLinecap="round"
                      strokeOpacity="0.68"
                      strokeDasharray="10 7"
                      className="map-arrow-preview"
                    />
                    <path
                      d={d}
                      fill="none"
                      stroke={previewAttackArrow.colorHex}
                      strokeWidth="3.8"
                      strokeLinecap="round"
                      strokeDasharray="10 7"
                      markerEnd={`url(#${markerId})`}
                      className="map-arrow-preview"
                    />
                  </g>
                ));
              })()}

              {(activeAttackArrows ?? []).map((arrow) => {
                const fromPt = markerCoords[arrow.from];
                const toPt = markerCoords[arrow.to];
                const { paths, isShort } = buildCurvedArrowGeometry(fromPt, toPt, arrow.isWrap);
                const markerId = isShort
                  ? `arrow-head-${arrow.seq}-short`
                  : `arrow-head-${arrow.seq}`;
                return (
                  <g key={`act-arrow-${arrow.id}-${arrow.seq}`} className="map-arrow-active">
                    {paths.map((d, idx) => (
                      <g key={idx}>
                        <path
                          d={d}
                          fill="none"
                          stroke="#09111a"
                          strokeWidth="8.5"
                          strokeLinecap="round"
                          strokeOpacity="0.85"
                        />
                        <path
                          d={d}
                          fill="none"
                          stroke={arrow.colorHex}
                          strokeWidth="5"
                          strokeLinecap="round"
                          markerEnd={`url(#${markerId})`}
                        />
                      </g>
                    ))}
                  </g>
                );
              })}

              {/* Frecce di spostamento truppe (FORTIFY e MOVE_AFTER_CONQUEST): trattini scorrevoli + punta aperta chevron (>) + pillola → N */}
              {previewMoveArrow && (() => {
                const fromPt = markerCoords[previewMoveArrow.from];
                const toPt = markerCoords[previewMoveArrow.to];
                const isWrap = isPacificWrapPair(previewMoveArrow.from, previewMoveArrow.to);
                const { paths, isShort, labelPoint } = buildCurvedArrowGeometry(
                  fromPt,
                  toPt,
                  isWrap
                );
                const markerId = isShort ? 'move-head-preview-short' : 'move-head-preview';
                const pillLabel =
                  previewMoveArrow.count !== undefined ? `→ ${previewMoveArrow.count}` : null;
                const pillW = pillLabel ? Math.max(30, pillLabel.length * 7.2 + 12) : 0;

                return (
                  <g opacity="0.92">
                    {paths.map((d, idx) => (
                      <g key={`prev-mv-${idx}`}>
                        <path
                          d={d}
                          fill="none"
                          stroke="#09111a"
                          strokeWidth="7"
                          strokeLinecap="round"
                          strokeOpacity="0.68"
                          strokeDasharray="11 7"
                          className="map-move-flow"
                        />
                        <path
                          d={d}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth="4.6"
                          strokeLinecap="round"
                          strokeOpacity="0.35"
                          strokeDasharray="11 7"
                          className="map-move-flow"
                        />
                        <path
                          d={d}
                          fill="none"
                          stroke={previewMoveArrow.colorHex}
                          strokeWidth="3.6"
                          strokeLinecap="round"
                          strokeDasharray="11 7"
                          markerEnd={`url(#${markerId})`}
                          className="map-move-flow"
                        />
                      </g>
                    ))}
                    {pillLabel && labelPoint && (
                      <g transform={`translate(${labelPoint.x}, ${labelPoint.y})`}>
                        <rect
                          x={-pillW / 2}
                          y={-10}
                          width={pillW}
                          height={20}
                          rx={10}
                          fill={previewMoveArrow.colorHex}
                          stroke="#ffffff"
                          strokeWidth="1.6"
                          filter="url(#badgeShadow)"
                        />
                        <text
                          y="0.5"
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={previewMoveArrow.textHex}
                          fontSize="10.5"
                          fontWeight="800"
                          fontFamily="Inter, system-ui, sans-serif"
                        >
                          {pillLabel}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })()}

              {(activeMoveArrows ?? []).map((mv) => {
                const fromPt = markerCoords[mv.from];
                const toPt = markerCoords[mv.to];
                const { paths, isShort, labelPoint } = buildCurvedArrowGeometry(
                  fromPt,
                  toPt,
                  mv.isWrap
                );
                const markerId = isShort
                  ? `move-head-${mv.seq}-short`
                  : `move-head-${mv.seq}`;
                const pillLabel = `→ ${mv.count}`;
                const pillW = Math.max(30, pillLabel.length * 7.2 + 12);

                return (
                  <g key={`act-mv-${mv.id}-${mv.seq}`} className="map-move-arrow-active">
                    {paths.map((d, idx) => (
                      <g key={idx}>
                        <path
                          d={d}
                          fill="none"
                          stroke="#09111a"
                          strokeWidth="8.2"
                          strokeLinecap="round"
                          strokeOpacity="0.82"
                          strokeDasharray="11 7"
                          className="map-move-flow"
                        />
                        <path
                          d={d}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth="5.4"
                          strokeLinecap="round"
                          strokeOpacity="0.4"
                          strokeDasharray="11 7"
                          className="map-move-flow"
                        />
                        <path
                          d={d}
                          fill="none"
                          stroke={mv.colorHex}
                          strokeWidth="4.2"
                          strokeLinecap="round"
                          strokeDasharray="11 7"
                          markerEnd={`url(#${markerId})`}
                          className="map-move-flow"
                        />
                      </g>
                    ))}
                    {labelPoint && (
                      <g transform={`translate(${labelPoint.x}, ${labelPoint.y})`}>
                        <rect
                          x={-pillW / 2}
                          y={-10.5}
                          width={pillW}
                          height={21}
                          rx={10.5}
                          fill={mv.colorHex}
                          stroke="#ffffff"
                          strokeWidth="1.8"
                          filter="url(#badgeShadow)"
                        />
                        <text
                          y="0.5"
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={mv.textHex}
                          fontSize="11"
                          fontWeight="800"
                          fontFamily="Inter, system-ui, sans-serif"
                        >
                          {pillLabel}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Etichette nome territorio + Badge Armate (trascinabili in modalità ?debug=1) */}
            <g>
              {TERRITORIES.map((t) => {
                const pos = markerCoords[t.id];
                const tState = territories?.[t.id];
                const ownerColor = tState ? playerColorById?.[tState.ownerId] : undefined;
                const colorMeta = ownerColor ? PLAYER_COLOR_META[ownerColor] : undefined;
                const armies = tState?.armies ?? 1;

                const isSelected = selectedTerritory === t.id;
                const isTarget = highlightedTargets.has(t.id);
                const pulse = territoryPulses?.[t.id];

                const badgeFill = colorMeta ? colorMeta.badgeBg : '#0f172a';
                const badgeText = colorMeta ? colorMeta.badgeText : '#f8fafc';
                const ringColor = isSelected
                  ? '#ffffff'
                  : isTarget
                    ? '#fde047'
                    : (colorMeta?.ring ?? '#cbd5e1');

                return (
                  <g
                    key={`marker-${t.id}`}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    className={debugMode ? 'cursor-move' : 'cursor-pointer'}
                    onPointerDown={(e) => {
                      if (debugMode && onDebugMarkerMove) {
                        e.stopPropagation();
                        setDraggingDebugId(t.id);
                      } else {
                        handleTerritoryPointerDown(e);
                      }
                    }}
                    onPointerUp={(e) => {
                      if (!debugMode) {
                        handleTerritoryPointerUp(e, t.id);
                      }
                    }}
                  >
                    {pulse && (
                      <circle
                        key={`pulse-${t.id}-${pulse.seq}`}
                        r={pulse.kind === 'conquest' ? 23 : 21}
                        fill="none"
                        stroke={pulse.kind === 'conquest' ? '#fde047' : '#ffffff'}
                        strokeWidth={pulse.kind === 'conquest' ? 3.8 : 3}
                        className={
                          pulse.kind === 'conquest' ? 'map-conquest-ring' : 'map-impact-ring'
                        }
                      />
                    )}
                    {isTarget && (
                      <circle
                        r={21}
                        fill="none"
                        stroke="#fde047"
                        strokeWidth="2.5"
                        strokeOpacity="0.85"
                      />
                    )}
                    <circle
                      r={15.5}
                      fill={badgeFill}
                      stroke={ringColor}
                      strokeWidth={isSelected || isTarget ? 3.2 : 2}
                      filter="url(#badgeShadow)"
                    />
                    <text
                      y={5}
                      textAnchor="middle"
                      fill={badgeText}
                      fontSize="14.5"
                      fontWeight="800"
                      fontFamily="Inter, system-ui, sans-serif"
                      pointerEvents="none"
                    >
                      {armies}
                    </text>
                    <text
                      y={27}
                      textAnchor="middle"
                      fill="#f8fafc"
                      stroke="#091e24"
                      strokeWidth="3.2"
                      paintOrder="stroke"
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily="Inter, system-ui, sans-serif"
                      pointerEvents="none"
                    >
                      {t.name}
                    </text>
                  </g>
                );
              })}
            </g>

            {/* Bollini circolari fluttuanti +X / -X nel colore del giocatore che agisce */}
            {deltaBubbles && (
              <g className="pointer-events-none">
                {TERRITORIES.map((t) => {
                  const bubble = deltaBubbles[t.id];
                  if (!bubble) return null;
                  const pos = markerCoords[t.id];
                  const label = bubble.delta > 0 ? `+${bubble.delta}` : `${bubble.delta}`;
                  const isWide = label.length >= 3;
                  const r = isWide ? 13 : 12;

                  return (
                    <g
                      key={`delta-wrap-${t.id}`}
                      transform={`translate(${pos.x + 14.5}, ${pos.y - 13.5})`}
                    >
                      <g
                        key={`delta-${t.id}-${bubble.seq}`}
                        className="map-delta-bubble"
                        style={{ animationDuration: `${bubble.durationMs}ms` }}
                      >
                        <circle
                          r={r}
                          fill={bubble.bgHex}
                          stroke="#ffffff"
                          strokeWidth="1.9"
                          filter="url(#badgeShadow)"
                        />
                        <text
                          y="0.5"
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={bubble.textHex}
                          fontSize={isWide ? '10.2' : '11.2'}
                          fontWeight="800"
                          fontFamily="Inter, system-ui, sans-serif"
                        >
                          {label}
                        </text>
                      </g>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Titolo decorativo "Terre Contese" nell'angolo in basso a sinistra dell'atlante */}
            <text
              x={40}
              y={1135}
              fill="#ffffff"
              fillOpacity="0.28"
              fontSize="44"
              fontFamily="'Lilita One', system-ui, sans-serif"
              pointerEvents="none"
            >
              Terre Contese
            </text>
          </svg>
        </TransformComponent>

        {/* Controlli flottanti Zoom / Centra Mappa / Colori */}
        <div className="safe-right-dock landscape-right-dock absolute top-3 z-20 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => transformRef.current?.zoomIn(0.35)}
            title="Ingrandisci"
            className="w-9 h-9 rounded-xl bg-slate-900/85 hover:bg-slate-800 border border-slate-700/80 text-slate-100 flex items-center justify-center shadow-lg backdrop-blur"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => transformRef.current?.zoomOut(0.35)}
            title="Riduci"
            className="w-9 h-9 rounded-xl bg-slate-900/85 hover:bg-slate-800 border border-slate-700/80 text-slate-100 flex items-center justify-center shadow-lg backdrop-blur"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => fitMapToContainer(220)}
            title="Centra mappa"
            className="w-9 h-9 rounded-xl bg-slate-900/85 hover:bg-slate-800 border border-slate-700/80 text-amber-300 flex items-center justify-center shadow-lg backdrop-blur"
          >
            <Crosshair className="w-4 h-4" />
          </button>
          {territories && (
            <button
              type="button"
              onClick={() => setUseAtlasColors((v) => !v)}
              title={
                useAtlasColors
                  ? 'Mostra riempimento colori giocatori'
                  : 'Mostra colori continenti originali'
              }
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shadow-lg backdrop-blur ${
                useAtlasColors
                  ? 'bg-amber-500/90 border-amber-300 text-slate-950'
                  : 'bg-slate-900/85 hover:bg-slate-800 border-slate-700/80 text-slate-200'
              }`}
            >
              <Eye className="w-4 h-4" />
            </button>
          )}
        </div>
      </TransformWrapper>
    </div>
  );
};
