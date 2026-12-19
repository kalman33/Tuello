/**
 * Décodage et encodage d'images par le navigateur, utilisables dans le service worker.
 * Nettement plus rapides que pngjs (JavaScript pur) sur une capture plein écran retina.
 */
import type { PngImage } from './imageCompare';

export function blobToDataUrl(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    // Par blocs : `String.fromCharCode(...bytes)` sur un trop grand tableau dépasse la limite
    // d'arguments d'un appel de fonction.
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return `data:${blob.type};base64,${btoa(binary)}`;
  });
}

/** Pixels RGBA d'une image en data URL, sans conversion de couleurs (elle fausserait une comparaison) */
export async function decodeImage(dataUrl: string): Promise<PngImage> {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = context.getImageData(0, 0, width, height);
  return { data: new Uint8Array(data.buffer), width, height };
}

/** Encode des pixels RGBA en PNG (data URL) */
export async function encodePng({ data, width, height }: PngImage): Promise<string> {
  const canvas = new OffscreenCanvas(width, height);
  const imageData = new ImageData(width, height);
  imageData.data.set(data);
  canvas.getContext('2d').putImageData(imageData, 0, 0);
  return blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}
