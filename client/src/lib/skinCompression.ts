import { MAP_VIEWBOX } from '../data/mapPaths.generated';

export const MAX_CLIENT_SKIN_BYTES = 250 * 1024; // <= 250 KB obbligatorio lato client
const MAX_LONG_SIDE_PX = 1280;
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface CompressedSkinResult {
  dataUrl: string;
  byteSize: number;
  width: number;
  height: number;
  mime: 'image/webp' | 'image/jpeg';
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Impossibile decodificare il file immagine selezionato.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Valida il file (solo JPG, PNG, WebP — vieta SVG), ritaglia in proporzione al planisfero
 * (xMidYMid slice), ridimensiona a max 1280px sul lato lungo e comprime via <canvas> in WebP/JPEG <= 250 KB.
 */
export async function compressSkinImageFile(file: File): Promise<CompressedSkinResult> {
  const lowerName = file.name.toLowerCase();
  if (
    file.type.toLowerCase().includes('svg') ||
    lowerName.endsWith('.svg') ||
    lowerName.endsWith('.svgz')
  ) {
    throw new Error('I file .svg non sono consentiti per sicurezza. Carica una foto JPG, PNG o WebP.');
  }

  if (!ALLOWED_MIMES.has(file.type)) {
    throw new Error('Formato non supportato. Seleziona un file JPG, PNG o WebP.');
  }

  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW < 16 || srcH < 16) {
    throw new Error('Immagine troppo piccola (minimo 16×16 px).');
  }

  // Ritaglio centrale "cover / slice" sul rapporto esatto del planisfero (1683.78 : 1190.55)
  const targetAspect = MAP_VIEWBOX.width / MAP_VIEWBOX.height;
  const srcAspect = srcW / srcH;

  let cropX = 0;
  let cropY = 0;
  let cropW = srcW;
  let cropH = srcH;

  if (srcAspect > targetAspect) {
    cropW = Math.round(srcH * targetAspect);
    cropX = Math.round((srcW - cropW) / 2);
  } else if (srcAspect < targetAspect) {
    cropH = Math.round(srcW / targetAspect);
    cropY = Math.round((srcH - cropH) / 2);
  }

  // Ridimensiona a max 1280px sul lato lungo senza ingrandire foto più piccole
  let outW = Math.min(MAX_LONG_SIDE_PX, cropW);
  let outH = Math.max(1, Math.round(outW / targetAspect));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D non disponibile su questo browser.');
  }

  const qualities = [0.84, 0.75, 0.66, 0.56, 0.46, 0.36];

  for (let scaleStep = 0; scaleStep < 3; scaleStep++) {
    canvas.width = outW;
    canvas.height = outH;
    ctx.clearRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

    for (const q of qualities) {
      // Prova prima WebP; se il browser (es. vecchi Safari) restituisce PNG, ripiega su JPEG
      let mime: 'image/webp' | 'image/jpeg' = 'image/webp';
      let dataUrl = canvas.toDataURL('image/webp', q);
      if (!dataUrl.startsWith('data:image/webp')) {
        mime = 'image/jpeg';
        dataUrl = canvas.toDataURL('image/jpeg', q);
      }

      const byteSize = estimateDataUrlBytes(dataUrl);
      if (byteSize <= MAX_CLIENT_SKIN_BYTES) {
        return {
          dataUrl,
          byteSize,
          width: outW,
          height: outH,
          mime,
        };
      }
    }

    // Se anche a qualità 0.36 supera 250 KB (foto estremamente rumorosa), scala del 20% e riprova
    outW = Math.max(320, Math.round(outW * 0.8));
    outH = Math.max(226, Math.round(outW / targetAspect));
  }

  throw new Error('Impossibile comprimere la foto entro 250 KB. Prova con un’altra immagine.');
}
