import React from 'react';

export type DieSideRole = 'attack' | 'defense';
export type DieAnimState = 'idle' | 'rolling' | 'landed';

interface Die3DProps {
  role: DieSideRole;
  value: number;
  state: DieAnimState;
  index?: number;
  sizePx?: number;
}

/** Posizioni dei puntini su griglia 3x3 (indici 0..8) per le facce 1..6 */
const PIP_GRID: Record<number, readonly number[]> = {
  1: [4],
  2: [2, 6],
  3: [2, 4, 6],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function getCubeRotationForValue(value: number, state: DieAnimState, index: number): string {
  if (state === 'idle') {
    const tiltY = index % 2 === 0 ? 18 : -18;
    // Mostra valore iniziale con una leggera inclinazione tridimensionale
    return `${baseRotationForFace(value)} rotateX(-14deg) rotateY(${tiltY}deg)`;
  }
  return baseRotationForFace(value);
}

function baseRotationForFace(value: number): string {
  switch (value) {
    case 1:
      return 'rotateX(0deg) rotateY(0deg)';
    case 6:
      return 'rotateX(0deg) rotateY(180deg)';
    case 2:
      return 'rotateX(0deg) rotateY(-90deg)';
    case 5:
      return 'rotateX(0deg) rotateY(90deg)';
    case 3:
      return 'rotateX(-90deg) rotateY(0deg)';
    case 4:
      return 'rotateX(90deg) rotateY(0deg)';
    default:
      return 'rotateX(0deg) rotateY(0deg)';
  }
}

export const Die3D: React.FC<Die3DProps> = ({
  role,
  value,
  state,
  index = 0,
  sizePx = 44,
}) => {
  const half = sizePx / 2;
  const faceClass = role === 'attack' ? 'die-face die-face-attack' : 'die-face die-face-defense';
  const rollAnimClass =
    state === 'rolling' ? `die-rolling-${index % 3}` : '';

  const faces: Array<{ faceVal: number; transform: string }> = [
    { faceVal: 1, transform: `rotateY(0deg) translateZ(${half}px)` },
    { faceVal: 6, transform: `rotateY(180deg) translateZ(${half}px)` },
    { faceVal: 2, transform: `rotateY(90deg) translateZ(${half}px)` },
    { faceVal: 5, transform: `rotateY(-90deg) translateZ(${half}px)` },
    { faceVal: 3, transform: `rotateX(90deg) translateZ(${half}px)` },
    { faceVal: 4, transform: `rotateX(-90deg) translateZ(${half}px)` },
  ];

  const safeVal = value >= 1 && value <= 6 ? value : 6;

  return (
    <div
      className="die-scene shrink-0 select-none"
      style={{ width: `${sizePx}px`, height: `${sizePx}px` }}
    >
      <div
        className={`die-cube ${rollAnimClass}`}
        style={
          state === 'rolling'
            ? undefined
            : { transform: getCubeRotationForValue(safeVal, state, index) }
        }
      >
        {faces.map(({ faceVal, transform }) => {
          const pips = PIP_GRID[faceVal];
          return (
            <div key={faceVal} className={faceClass} style={{ transform }}>
              {Array.from({ length: 9 }).map((_, cellIdx) => (
                <div key={cellIdx} className="flex items-center justify-center">
                  {pips.includes(cellIdx) && <span className="die-pip" />}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};
