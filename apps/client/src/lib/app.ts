import type { GameMode, MediaKind } from "@snaproulette/shared";

/**
 * Lo que la app de Android hace por la web. La app carga esta misma página y
 * contesta ella a las rutas de `/__app`, que en un navegador no existen; por eso
 * no hay ningún objeto global que otra página pudiera usar.
 */
const BASE = "/__app";

export const IN_APP = /\bSnapRouletteApp\//.test(navigator.userAgent);

/** Una web no puede pedir permiso para toda la galería; la app sí. */
export const SUGGEST_APP = !IN_APP && /\bAndroid\b/.test(navigator.userAgent);

/**
 * - `some`: Android 14 deja dar permiso solo a unas cuantas fotos.
 * - `blocked`: ya no vuelve a preguntar; hay que ir a los ajustes del móvil.
 */
export type GalleryAccess = "all" | "some" | "denied" | "blocked";

export interface GalleryFile {
  getFile(): Promise<File>;
}

interface GalleryEntry {
  id: string;
  kind: MediaKind;
}

function isEntry(value: unknown): value is GalleryEntry {
  if (typeof value !== "object" || value === null) return false;
  if (!("id" in value && "kind" in value)) return false;
  return typeof value.id === "string" && (value.kind === "photo" || value.kind === "video");
}

function isAccess(value: unknown): value is GalleryAccess {
  return value === "all" || value === "some" || value === "denied" || value === "blocked";
}

async function readEntry({ id, kind }: GalleryEntry): Promise<File> {
  const response = await fetch(`${BASE}/archivo/${kind}/${id}`);
  if (!response.ok) throw new Error("No se pudo leer de la galería");
  const blob = await response.blob();
  return new File([blob], id, { type: blob.type });
}

/** Lista la galería. Con `ask`, la app pide el permiso de Android si hace falta. */
export async function openGallery(
  mode: GameMode,
  ask: boolean,
): Promise<{ access: GalleryAccess; files: GalleryFile[] }> {
  const response = await fetch(`${BASE}/galeria?modo=${mode}&pedir=${ask ? 1 : 0}`);
  const body: unknown = await response.json();
  if (typeof body !== "object" || body === null || !("access" in body && "files" in body)) {
    throw new Error("Respuesta inesperada de la app");
  }
  if (!isAccess(body.access) || !Array.isArray(body.files)) {
    throw new Error("Respuesta inesperada de la app");
  }
  const files = body.files.filter(isEntry).map((entry) => ({ getFile: () => readEntry(entry) }));
  return { access: body.access, files };
}

/** Abre los ajustes de permisos de la app. */
export function openAppSettings(): void {
  fetch(`${BASE}/ajustes`).catch(() => undefined);
}

/** Abre el menú de compartir del móvil: el WebView no tiene `navigator.share`. */
export function shareFromApp(text: string): void {
  fetch(`${BASE}/compartir?texto=${encodeURIComponent(text)}`).catch(() => undefined);
}
