import { MAX_UPLOAD_BYTES, stripVideoMetadata } from "@snaproulette/shared";
import type { UploadedItem } from "@snaproulette/shared";

/** Lado mayor de la foto que se sube: de sobra para verla en un móvil. */
const MAX_PHOTO_SIDE = 1600;
const PHOTO_QUALITY = 0.82;
const MAX_THUMB_SIDE = 480;
/** iOS no siempre avisa de que el vídeo está listo: la miniatura es opcional. */
const THUMB_TIMEOUT_MS = 6_000;

/** Algunos sistemas entregan el archivo sin `type`: la extensión también cuenta. */
const HEIC_EXTENSION = /\.(heic|heif)$/i;
const VIDEO_EXTENSION = /\.(mp4|m4v|mov|webm)$/i;
const PHOTO_EXTENSION = /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i;

/** Tipo según la extensión, para no tener que abrir el archivo. */
export function mediaKindFromName(name: string): "photo" | "video" | null {
  if (VIDEO_EXTENSION.test(name)) return "video";
  return PHOTO_EXTENSION.test(name) ? "photo" : null;
}

function isHeic(file: File): boolean {
  return file.type === "image/heic" || file.type === "image/heif" || HEIC_EXTENSION.test(file.name);
}

export function isPhotoFile(file: File): boolean {
  return file.type.startsWith("image/") || isHeic(file);
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || (file.type === "" && VIDEO_EXTENSION.test(file.name));
}

/** Las fotos se reducen antes de subirlas; vídeos y GIF van tal cual. */
export function isTooBig(file: File): boolean {
  return (isVideoFile(file) || file.type === "image/gif") && file.size > MAX_UPLOAD_BYTES;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("No se pudo leer el archivo"));
    };
    reader.onerror = () => reject(new Error("No se pudo leer el archivo"));
    reader.readAsDataURL(blob);
  });
}

function drawToJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxSide: number,
  quality: number,
): string {
  if (width === 0 || height === 0) throw new Error("medio sin dimensiones");
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("sin contexto de canvas");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

/**
 * Reduce la foto y la vuelve a codificar. Además de pesar mucho menos, así no
 * salen del móvil los metadatos: las fotos suelen llevar la ubicación GPS.
 */
async function shrinkPhoto(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  try {
    return drawToJpeg(bitmap, bitmap.width, bitmap.height, MAX_PHOTO_SIDE, PHOTO_QUALITY);
  } finally {
    bitmap.close();
  }
}

async function photoToDataUrl(file: File): Promise<string> {
  // Pasar un GIF por canvas lo dejaría congelado.
  if (file.type === "image/gif") return blobToDataUrl(file);
  try {
    return await shrinkPhoto(file);
  } catch (error) {
    if (!isHeic(file)) throw error;
  }
  // Safari abre HEIC por sí solo; el resto necesita heic2any (~1,3 MB), que
  // por eso se carga únicamente cuando hace falta.
  const { default: heic2any } = await import("heic2any");
  const converted = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.9 });
  const blob = Array.isArray(converted) ? converted[0] : converted;
  if (blob === undefined) throw new Error("conversión vacía");
  return shrinkPhoto(blob);
}

/** El vídeo no se recodifica, pero sale del móvil sin ubicación ni otros metadatos. */
async function videoToDataUrl(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  stripVideoMetadata(bytes);
  return blobToDataUrl(new Blob([bytes], { type: file.type || "video/mp4" }));
}

function videoThumbnail(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    const finish = (thumb: string | undefined) => {
      window.clearTimeout(timer);
      video.removeAttribute("src");
      URL.revokeObjectURL(objectUrl);
      resolve(thumb);
    };
    const timer = window.setTimeout(() => finish(undefined), THUMB_TIMEOUT_MS);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadeddata = () => {
      video.currentTime = 0.1;
    };
    video.onseeked = () => {
      try {
        finish(drawToJpeg(video, video.videoWidth, video.videoHeight, MAX_THUMB_SIDE, 0.7));
      } catch {
        finish(undefined);
      }
    };
    video.onerror = () => finish(undefined);
    video.src = objectUrl;
  });
}

const converted = new WeakMap<File, UploadedItem>();

/** Prepara un archivo para subirlo; recuerda el resultado por si vuelve a salir. */
export async function fileToUploadedItem(file: File): Promise<UploadedItem> {
  const cached = converted.get(file);
  if (cached !== undefined) return cached;
  let item: UploadedItem;
  if (isVideoFile(file)) {
    const thumbData = await videoThumbnail(file);
    item = {
      kind: "video",
      data: await videoToDataUrl(file),
      ...(thumbData !== undefined ? { thumbData } : {}),
    };
  } else {
    item = { kind: "photo", data: await photoToDataUrl(file) };
  }
  converted.set(file, item);
  return item;
}
