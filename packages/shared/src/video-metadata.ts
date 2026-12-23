/** Cajas de MP4 y MOV con datos que no hacen falta para reproducir: ahí va la ubicación. */
const PRIVATE_BOXES = new Set(["udta", "meta", "uuid", "XMP_"]);
const CONTAINERS = new Set(["moov", "trak", "mdia"]);

/**
 * Borra en el sitio la ubicación, el modelo de móvil y demás metadatos de un vídeo.
 *
 * Las cajas pasan a ser relleno (`free`) del mismo tamaño y a cero: si se
 * quitaran, habría que recalcular dónde empieza cada fotograma.
 */
export function stripVideoMetadata(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isMp4 = bytes.length > 12 && readType(bytes, 4) === "ftyp";
  if (isMp4) walk(bytes, view, 0, bytes.length);
}

function readType(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + 4));
}

function walk(bytes: Uint8Array, view: DataView, from: number, to: number): void {
  let at = from;
  while (at + 8 <= to) {
    let header = 8;
    let size = view.getUint32(at);
    if (size === 1 && at + 16 <= to) {
      header = 16;
      size = Number(view.getBigUint64(at + 8));
    } else if (size === 0) size = to - at;
    // Tamaño imposible: archivo cortado o corrupto, no se toca nada más.
    if (size < header || at + size > to) return;

    const type = readType(bytes, at + 4);
    if (PRIVATE_BOXES.has(type)) {
      bytes.set([0x66, 0x72, 0x65, 0x65], at + 4);
      bytes.fill(0, at + header, at + size);
    } else if (CONTAINERS.has(type)) walk(bytes, view, at + header, at + size);
    at += size;
  }
}
