import React from 'react';
import { TERRITORY_BY_ID, type DeckCardSymbol, type TerritoryId } from '@risiko/shared';
import { TERRITORY_PATHS } from '../data/mapPaths.generated';

export const CardSymbolIcon: React.FC<{
  symbol: DeckCardSymbol;
  className?: string;
}> = ({ symbol, className = 'w-6 h-6' }) => {
  if (symbol === 'tank') {
    return (
      <svg viewBox="0 0 36 24" className={className} fill="none">
        <path
          d="M11 6C11 4.3 12.6 3 14.8 3H19.5C21.4 3 22.8 4.2 23.2 5.8H32C32.8 5.8 33.5 6.4 33.5 7.2C33.5 8 32.8 8.6 32 8.6H23.4L24.5 11H8.5L11 6Z"
          fill="#b5282f"
        />
        <rect x="4" y="11" width="26" height="9" rx="4.5" fill="#b5282f" />
        <circle cx="9.5" cy="15.5" r="2" fill="#ffffff" />
        <circle cx="17" cy="15.5" r="2" fill="#ffffff" />
        <circle cx="24.5" cy="15.5" r="2" fill="#ffffff" />
      </svg>
    );
  }

  if (symbol === 'cavalry') {
    return (
      <svg viewBox="0 0 36 32" className={className} fill="none">
        {/* Cavaliere stilizzato fedele al Mazzo Atlante */}
        <circle cx="15" cy="6.5" r="2.6" fill="#bf820f" />
        <path
          d="M12.5 10.5C12.5 9.4 13.4 8.8 14.8 8.8H16.8L20.5 13L25.5 8.5L29.8 11.5L31.5 15.2L28.5 16.5L26.5 14.2L24 17.5L25.8 28H23.2L21.5 20.5H15.2L13 28H10.2L12.2 19.5L8.2 22.5L6.5 20.5L10.8 15.8L12.5 15V10.5Z"
          fill="#bf820f"
        />
      </svg>
    );
  }

  if (symbol === 'infantry') {
    return (
      <svg viewBox="0 0 36 32" className={className} fill="none">
        {/* Fante con fucile fedele al Mazzo Atlante */}
        <circle cx="14.5" cy="6" r="2.8" fill="#1f4f8f" />
        <path d="M11.2 5.5H18.2C18 3.6 16.4 2.5 14.5 2.5C12.6 2.5 11.4 3.6 11.2 5.5Z" fill="#1f4f8f" />
        <rect x="17" y="10.8" width="15" height="1.8" rx="0.8" fill="#1f4f8f" />
        <path
          d="M12 9.5H16.8L20.5 12.2L18.8 14L16.4 12.6V18.5L21 28.5H17.8L14.4 21L10.8 28.5H7.8L12 18.8V9.5Z"
          fill="#1f4f8f"
        />
      </svg>
    );
  }

  // Jolly: combina i 3 simboli in miniatura
  return (
    <div className="inline-flex items-center gap-0.5">
      <CardSymbolIcon symbol="tank" className="w-4 h-4" />
      <CardSymbolIcon symbol="cavalry" className="w-4 h-4" />
      <CardSymbolIcon symbol="infantry" className="w-4 h-4" />
    </div>
  );
};

export const TerritorySilhouette: React.FC<{
  territoryId: TerritoryId | null;
  symbol: DeckCardSymbol;
  ownerColorHex?: string;
  className?: string;
}> = ({ territoryId, symbol, ownerColorHex, className = 'w-full h-24' }) => {
  if (!territoryId) {
    return (
      <div
        className={`${className} rounded-lg bg-gradient-to-br from-amber-500/25 via-yellow-500/15 to-amber-600/25 border border-amber-400/50 flex flex-col items-center justify-center p-2`}
      >
        <div className="text-[11px] font-extrabold uppercase tracking-widest text-amber-300 mb-1">
          Jolly · Terre Contese
        </div>
        <CardSymbolIcon symbol="joker" />
      </div>
    );
  }

  const def = TERRITORY_BY_ID[territoryId];
  const d = TERRITORY_PATHS[territoryId];
  const [minX, minY, maxX, maxY] = def.bbox;
  const w = Math.max(20, maxX - minX);
  const h = Math.max(20, maxY - minY);
  const pad = Math.max(w, h) * 0.16;
  const vb = `${minX - pad} ${minY - pad} ${w + pad * 2} ${h + pad * 2}`;

  const fill =
    ownerColorHex ??
    (symbol === 'tank' ? '#b5282f' : symbol === 'cavalry' ? '#bf820f' : '#1f4f8f');

  return (
    <div
      className={`${className} rounded-lg bg-slate-100/95 border flex items-center justify-center p-1.5 overflow-hidden`}
      style={ownerColorHex ? { borderColor: `${ownerColorHex}88` } : undefined}
    >
      <svg viewBox={vb} className="w-full h-full">
        <path
          d={d}
          fill={fill}
          fillRule="evenodd"
          stroke="#0f172a"
          strokeWidth={Math.max(w, h) * 0.015}
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};
