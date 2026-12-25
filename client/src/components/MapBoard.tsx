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
  type TerritoryId,
  type TerritoryState,
} from '@risiko/shared';
import {
  MAP_DECOR_PATHS,
  MAP_VIEWBOX,
  SEA_ROUTE_SEGMENTS,
  TERRITORY_PATHS,
} from '../data/mapPaths.generated';

export interface MarkerOverride {
  x: number;
  y: number;
}

interface MapBoardProps {
  territories?: Record<TerritoryId, TerritoryState>;
  playerColorById?: Record<string, PlayerColor>;
  selectedTerritory: TerritoryId | null;
  highlightedTargets: ReadonlySet<TerritoryId>;
  secondaryTerritory?: TerritoryId | null;
  onTerritoryClick: (id: TerritoryId) => void;
  debugMode: boolean;
  markerOverrides: Partial<Record<TerritoryId, MarkerOverride>>;
  onDebugMarkerMove?: (id: TerritoryId, x: number, y: number) => void;
}

const GRID_X = [
  19.8, 156.8, 294.0, 430.9, 567.8, 705.0, 841.9, 978.8, 1116.0, 1252.9, 1389.8, 1527.0, 1663.9,
];
const GRID_Y = [197.4, 347.0, 539.1, 682.3, 825.2, 974.8];

export const MapBoard: React.FC<MapBoardProps> = ({
  territories,
  playerColorById,
  selectedTerritory,
  highlightedTargets,
  secondaryTerritory,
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

            {/* I 42 Territori interattivi vettoriali */}
            <g fillRule="evenodd" strokeLinejoin="round">
              {TERRITORIES.map((t) => {
                const tState = territories?.[t.id];
                const ownerColor = tState ? playerColorById?.[tState.ownerId] : undefined;
                const colorMeta = ownerColor ? PLAYER_COLOR_META[ownerColor] : undefined;

                const isSelected = selectedTerritory === t.id;
                const isSecondary = secondaryTerritory === t.id;
                const isTarget = highlightedTargets.has(t.id);

                const fill =
                  !colorMeta || useAtlasColors ? t.originalColor : colorMeta.mapFill;

                return (
                  <path
                    key={t.id}
                    d={TERRITORY_PATHS[t.id]}
                    fill={fill}
                    fillOpacity={
                      selectedTerritory && !isSelected && !isTarget && !isSecondary
                        ? 0.78
                        : 0.95
                    }
                    stroke={
                      isSelected
                        ? '#ffffff'
                        : isSecondary
                          ? '#fde047'
                          : isTarget
                            ? '#fef08a'
                            : '#0c2f38'
                    }
                    strokeWidth={isSelected ? 4.2 : isTarget || isSecondary ? 3.4 : 1.55}
                    className="cursor-pointer transition-[fill-opacity,stroke-width] duration-150 hover:brightness-110"
                    onPointerDown={handleTerritoryPointerDown}
                    onPointerUp={(e) => handleTerritoryPointerUp(e, t.id)}
                  />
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
