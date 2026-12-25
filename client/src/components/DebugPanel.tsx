import React, { useEffect, useState } from 'react';
import { Check, Copy, RotateCcw, Wrench, X } from 'lucide-react';
import { ADJACENCY, BORDER_EDGES, TERRITORIES, type TerritoryId } from '@risiko/shared';
import type { MarkerOverride } from './MapBoard';

interface DebugPanelProps {
  overrides: Partial<Record<TerritoryId, MarkerOverride>>;
  selectedTerritory: TerritoryId | null;
  onSelectTerritory: (id: TerritoryId) => void;
  onUpdateCoord: (id: TerritoryId, x: number, y: number) => void;
  onReset: () => void;
  onClose?: () => void;
}

export const DebugPanel: React.FC<DebugPanelProps> = ({
  overrides,
  selectedTerritory,
  onSelectTerritory,
  onUpdateCoord,
  onReset,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const landCount = BORDER_EDGES.filter((e) => e.kind === 'land').length;
  const seaCount = BORDER_EDGES.filter((e) => e.kind === 'sea').length;

  const filtered = TERRITORIES.filter(
    (t) =>
      t.name.toLowerCase().includes(search.toLowerCase()) ||
      t.id.toLowerCase().includes(search.toLowerCase())
  );

  const handleCopyJson = async () => {
    const out = Object.fromEntries(
      TERRITORIES.map((t) => {
        const ov = overrides[t.id];
        return [t.id, { markerX: ov?.x ?? t.markerX, markerY: ov?.y ?? t.markerY }];
      })
    );
    await navigator.clipboard.writeText(JSON.stringify(out, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="absolute left-3 top-2 bottom-2 z-30 w-80 max-w-[calc(100vw-3.5rem)] max-h-[calc(100%-1rem)] bg-slate-900/95 border border-slate-700 rounded-2xl shadow-2xl backdrop-blur flex flex-col overflow-hidden">
      <div className="modal-header px-3.5 py-2 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-amber-400" />
          <span className="font-bold text-sm text-slate-100">Debug Mappa (?debug=1)</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi pannello debug"
            className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Legenda linee */}
      <div className="px-3.5 py-2 text-[11px] bg-slate-950/40 border-b border-slate-800 space-y-1 text-slate-300">
        <div className="flex items-center justify-between">
          <span>Totale nodi: <b>42</b></span>
          <span>Archi: <b>{BORDER_EDGES.length}</b> ({landCount} terra + {seaCount} mare)</span>
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]">
          <span className="text-emerald-400">● Terra continua</span>
          <span className="text-sky-400">● Mare tratteggiata</span>
          <span className="text-amber-400">● Casi D1/D3</span>
          <span className="text-rose-400">● Wrap Alaska↔Kamchatka</span>
        </div>
        <div className="text-[10px] text-slate-400">
          Trascina qualsiasi marker sulla mappa o modifica (x, y) qui sotto.
        </div>
      </div>

      <div className="p-2.5 border-b border-slate-800 flex gap-1.5">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filtra territorio..."
          className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
        />
        <button
          type="button"
          onClick={onReset}
          title="Ripristina coordinate originali"
          className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleCopyJson}
          title="Copia JSON coordinate"
          className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs flex items-center gap-1"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copiato' : 'JSON'}
        </button>
      </div>

      <div className="modal-body thin-scroll divide-y divide-slate-800/70">
        {filtered.map((t) => {
          const ov = overrides[t.id];
          const x = ov?.x ?? t.markerX;
          const y = ov?.y ?? t.markerY;
          const isModified = Boolean(ov);
          const isSelected = selectedTerritory === t.id;
          const neighbors = ADJACENCY[t.id];

          return (
            <div
              key={t.id}
              onClick={() => onSelectTerritory(t.id)}
              className={`px-3 py-2 text-xs cursor-pointer transition-colors ${
                isSelected ? 'bg-amber-500/15' : 'hover:bg-slate-800/50'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-slate-100">
                  {t.name}{' '}
                  {isModified && <span className="text-amber-400 text-[10px]">(mod)</span>}
                </span>
                <span className="text-[10px] text-slate-400">{neighbors.length} confini</span>
              </div>
              <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  X
                  <input
                    type="number"
                    step="0.5"
                    value={x}
                    onChange={(e) => onUpdateCoord(t.id, Number(e.target.value), y)}
                    className="w-20 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-slate-100"
                  />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  Y
                  <input
                    type="number"
                    step="0.5"
                    value={y}
                    onChange={(e) => onUpdateCoord(t.id, x, Number(e.target.value))}
                    className="w-20 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-slate-100"
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
