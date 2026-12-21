import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { isPhotoFile, isTooBig, isVideoFile } from "./media";

/**
 * File System Access API: `window.showDirectoryPicker`, `queryPermission` y los
 * iteradores asíncronos de `FileSystemDirectoryHandle` todavía no forman parte de
 * lib.dom, así que declaramos únicamente la superficie que usamos aquí. Es
 * declaración de tipos, no una aserción: el narrowing se hace con `instanceof`.
 */
declare global {
  interface FileSystemHandlePermissionDescriptor {
    mode?: "read" | "write";
  }

  interface FileSystemHandle {
    queryPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  }

  interface FileSystemDirectoryHandle {
    entries(): AsyncIterableIterator<FileSystemHandle>;
    values(): AsyncIterableIterator<FileSystemHandle>;
  }

  interface DirectoryPickerOptions {
    id?: string;
    mode?: "read" | "write";
  }

  interface Window {
    showDirectoryPicker?(options?: DirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;
  }
}

/** `partial`: hay archivos elegidos, pero faltan para completar el pool. */
export type PhotoPoolStatus = "idle" | "granting" | "reading" | "partial" | "ready" | "error";
export type PhotoPoolMode = "photos" | "videos" | "mixed";

export interface PhotoPoolOptions {
  /** Número de archivos que forman el pool (poolSizeFor). */
  size: number;
  /** Valor del atributo `accept` para el selector de respaldo. */
  accept: string;
  /** Tipo de medio admitido por la sala. */
  mode: PhotoPoolMode;
}

export interface PhotoPoolController {
  status: PhotoPoolStatus;
  error: string | null;
  /** Aviso no bloqueante: archivos descartados por tamaño o formato. */
  notice: string | null;
  selected: File[];
  allFiles: File[];
  openFilesPicker: () => void;
  openFolderPicker: () => void;
  rerollAll: () => void;
  rerollOne: (index: number) => void;
  ingest: (files: File[]) => void;
  /** Quita un archivo que no se puede usar y lo sustituye si hay repuesto. */
  discard: (file: File, reason: string) => void;
  reset: () => void;
  fallbackRef: RefObject<HTMLInputElement | null>;
}

/** Techo de archivos leídos de la biblioteca: evita congelar el navegador. */
const MAX_LIBRARY_FILES = 2000;
const HANDLE_DB_NAME = "snaproulette";
const HANDLE_DB_VERSION = 1;
const HANDLE_STORE = "photo-handles";
const HANDLE_KEY = "dir";

type DirectoryPicker = (options?: DirectoryPickerOptions) => Promise<FileSystemDirectoryHandle>;

interface PhotoPoolState {
  status: PhotoPoolStatus;
  error: string | null;
  notice: string | null;
  selected: File[];
  allFiles: File[];
}

const INITIAL_STATE: PhotoPoolState = {
  status: "idle",
  error: null,
  notice: null,
  selected: [],
  allFiles: [],
};

/**
 * Devuelve el selector nativo si existe y no estamos embebidos en un iframe de
 * otro origen (allí el permiso siempre falla), y `null` en caso contrario.
 */
function pickDirectoryIfPossible(): DirectoryPicker | null {
  const picker = window.showDirectoryPicker;
  if (typeof picker !== "function") return null;
  try {
    if (window.self !== window.top) return null;
  } catch {
    return null; // iframe de origen cruzado: el permiso siempre fallaría
  }
  return picker;
}

function isWantedMedia(file: File, mode: PhotoPoolMode): boolean {
  if (mode === "photos") return isPhotoFile(file);
  if (mode === "videos") return isVideoFile(file);
  return isPhotoFile(file) || isVideoFile(file);
}

function fileKey(file: File): string {
  return `${file.name}|${file.size}|${file.type}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "error desconocido";
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** Quita lo que no entra en la sala y explica qué se ha quedado fuera. */
function filterUsable(
  files: File[],
  mode: PhotoPoolMode,
): { usable: File[]; notice: string | null } {
  const wanted = files.filter((file) => isWantedMedia(file, mode));
  const usable = wanted.filter((file) => !isTooBig(file));
  const wrongKind = files.length - wanted.length;
  const tooBig = wanted.length - usable.length;
  const notices: string[] = [];
  if (wrongKind > 0) {
    notices.push(
      `${wrongKind} que no ${wrongKind === 1 ? "vale" : "valen"} en el modo de esta sala`,
    );
  }
  if (tooBig > 0) notices.push(`${tooBig} de más de 20 MB`);
  return {
    usable,
    notice: notices.length > 0 ? `Descartados: ${notices.join(" y ")}.` : null,
  };
}

/**
 * Estado que corresponde a una biblioteca: conserva lo ya elegido que siga
 * disponible y completa los huecos al azar.
 */
function poolFrom(
  allFiles: File[],
  keep: File[],
  size: number,
  notice: string | null,
): PhotoPoolState {
  const base = { error: null, notice, allFiles };
  if (allFiles.length === 0) return { ...base, status: "idle", selected: [] };
  if (allFiles.length < size) return { ...base, status: "partial", selected: allFiles };
  const kept = keep.filter((file) => allFiles.includes(file)).slice(0, size);
  const spare = allFiles.filter((file) => !kept.includes(file));
  return {
    ...base,
    status: "ready",
    selected: [...kept, ...sampleRandom(spare, size - kept.length)],
  };
}

/** Fisher-Yates sobre una copia: devuelve `size` archivos al azar. */
function sampleRandom(files: File[], size: number): File[] {
  const shuffled = [...files];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const current = shuffled[i];
    const picked = shuffled[j];
    if (current === undefined || picked === undefined) continue;
    shuffled[i] = picked;
    shuffled[j] = current;
  }
  return shuffled.slice(0, size);
}

/** Recorre la carpeta (y sus subcarpetas) quedándose con los medios admitidos. */
async function readAllMedia(dir: FileSystemDirectoryHandle, mode: PhotoPoolMode): Promise<File[]> {
  const found: File[] = [];
  const walk = async (current: FileSystemDirectoryHandle): Promise<void> => {
    for await (const entry of current.values()) {
      if (found.length >= MAX_LIBRARY_FILES) return;
      if (entry instanceof FileSystemDirectoryHandle) {
        await walk(entry);
        continue;
      }
      if (!(entry instanceof FileSystemFileHandle)) continue;
      const file = await entry.getFile();
      if (isWantedMedia(file, mode) && !isTooBig(file)) found.push(file);
    }
  };
  await walk(dir);
  return found;
}

/* ── Persistencia del handle en IndexedDB (sin dependencias) ─────────────── */

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB no disponible"));
  });
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(HANDLE_DB_NAME, HANDLE_DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(HANDLE_STORE)) {
        request.result.createObjectStore(HANDLE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB no disponible"));
    request.onblocked = () => reject(new Error("IndexedDB bloqueada"));
  });
}

function isDirectoryHandle(value: unknown): value is FileSystemDirectoryHandle {
  return (
    typeof value === "object" && value !== null && "kind" in value && value.kind === "directory"
  );
}

async function storeDirHandle(dir: FileSystemDirectoryHandle): Promise<void> {
  const db = await openHandleDb();
  try {
    await requestResult(
      db.transaction(HANDLE_STORE, "readwrite").objectStore(HANDLE_STORE).put(dir, HANDLE_KEY),
    );
  } finally {
    db.close();
  }
}

async function readStoredDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  const db = await openHandleDb();
  try {
    const stored: unknown = await requestResult(
      db.transaction(HANDLE_STORE, "readonly").objectStore(HANDLE_STORE).get(HANDLE_KEY),
    );
    return isDirectoryHandle(stored) ? stored : null;
  } finally {
    db.close();
  }
}

async function readPermission(dir: FileSystemDirectoryHandle): Promise<PermissionState> {
  const query = dir.queryPermission;
  if (query === undefined) return "prompt";
  try {
    return await query.call(dir, { mode: "read" });
  } catch {
    return "denied";
  }
}

/**
 * Pool de fotos local: pide acceso a la biblioteca una vez, elige `size` archivos
 * al azar y deja que el jugador tire de nuevo. Nada se sube hasta que la pantalla
 * llama a `game.uploadPool`.
 */
export function usePhotoPool({ size, accept, mode }: PhotoPoolOptions): PhotoPoolController {
  const [state, setState] = useState<PhotoPoolState>(INITIAL_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const fallbackRef = useRef<HTMLInputElement | null>(null);
  // Últimos valores de las opciones: los callbacks deben ser estables.
  const optsRef = useRef({ size, accept, mode });
  optsRef.current = { size, accept, mode };

  /** Biblioteca leída de una carpeta: sustituye a lo que hubiera. */
  const selectFrom = useCallback((files: File[], notice: string | null = null): void => {
    const { size: wanted } = optsRef.current;
    if (files.length === 0) {
      setState({ ...INITIAL_STATE, notice, status: "error", error: "Ahí no hay nada que sirva." });
      return;
    }
    setState(poolFrom(files, [], wanted, notice));
  }, []);

  /** Respaldo para Safari/Firefox/iOS: input con `webkitdirectory` + `directory`. */
  const openFallback = useCallback((): void => {
    const input = fallbackRef.current;
    if (input === null) return;
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
    input.setAttribute("accept", optsRef.current.accept);
    input.click();
  }, []);

  /** Abre el selector estándar de fotos/vídeos (galería en móviles / archivos múltiples). */
  const openFilesPicker = useCallback((): void => {
    const input = fallbackRef.current;
    if (input === null) return;
    input.removeAttribute("webkitdirectory");
    input.removeAttribute("directory");
    input.setAttribute("accept", optsRef.current.accept);
    input.click();
  }, []);

  /** Abre el selector de carpetas (directorio nativo o fallback). */
  const openFolderPicker = useCallback(async (): Promise<void> => {
    const picker = pickDirectoryIfPossible();
    if (picker === null) {
      openFallback();
      return;
    }
    // Si cierra el selector se queda con lo que tenía.
    const previous = stateRef.current;
    setState((prev) => ({ ...prev, status: "granting", error: null }));
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await picker.call(window, { mode: "read" });
    } catch (error) {
      if (isAbortError(error)) {
        setState(previous);
        return;
      }
      setState((prev) => ({
        ...prev,
        status: "error",
        error: `No se pudo abrir la carpeta: ${errorMessage(error)}`,
      }));
      return;
    }
    setState((prev) => ({ ...prev, status: "reading" }));
    try {
      await storeDirHandle(dir);
    } catch {
      // Persistencia es best-effort: seguimos leyendo aunque IndexedDB falle.
    }
    try {
      selectFrom(await readAllMedia(dir, optsRef.current.mode));
    } catch (error) {
      setState((prev) => ({
        ...prev,
        status: "error",
        error: `No se pudo leer la carpeta: ${errorMessage(error)}`,
      }));
    }
  }, [openFallback, selectFrom]);

  /**
   * Archivos del selector. Los de galería se suman a los anteriores, porque
   * desde el móvil es habitual elegirlos en varias tandas.
   */
  const ingest = useCallback(
    (files: File[]): void => {
      if (files.length === 0) return; // selector cerrado sin elegir nada
      const { usable, notice } = filterUsable(files, optsRef.current.mode);
      const capped = usable.slice(0, MAX_LIBRARY_FILES);
      if (fallbackRef.current?.hasAttribute("webkitdirectory") === true) {
        selectFrom(capped, notice);
        return;
      }
      setState((prev) => {
        const known = new Set(prev.allFiles.map(fileKey));
        const added = capped.filter((file) => {
          const key = fileKey(file);
          if (known.has(key)) return false;
          known.add(key);
          return true;
        });
        return poolFrom([...prev.allFiles, ...added], prev.selected, optsRef.current.size, notice);
      });
    },
    [selectFrom],
  );

  const discard = useCallback((file: File, reason: string): void => {
    setState((prev) =>
      poolFrom(
        prev.allFiles.filter((other) => other !== file),
        prev.selected.filter((other) => other !== file),
        optsRef.current.size,
        prev.notice === null ? reason : `${prev.notice} ${reason}`,
      ),
    );
  }, []);

  const rerollAll = useCallback((): void => {
    setState((prev) => poolFrom(prev.allFiles, [], optsRef.current.size, null));
  }, []);

  const rerollOne = useCallback((index: number): void => {
    setState((prev) => {
      // Solo entre las no elegidas: si no, la misma foto saldría dos veces.
      const spare = prev.allFiles.filter((file) => !prev.selected.includes(file));
      const next = spare[Math.floor(Math.random() * spare.length)];
      if (prev.selected[index] === undefined || next === undefined) return prev;
      const selected = [...prev.selected];
      selected[index] = next;
      return { ...prev, selected };
    });
  }, []);

  const reset = useCallback((): void => setState(INITIAL_STATE), []);

  // Al montar, recupera el handle guardado: si el permiso sigue concedido,
  // releemos la biblioteca y entramos directo a "ready".
  useEffect(() => {
    if (pickDirectoryIfPossible() === null) return;
    let cancelled = false;
    const restore = async (): Promise<void> => {
      const stored = await readStoredDirHandle();
      if (stored === null || cancelled) return;
      if ((await readPermission(stored)) !== "granted") return;
      if (cancelled) return;
      setState((prev) => ({ ...prev, status: "reading", error: null }));
      try {
        const files = await readAllMedia(stored, optsRef.current.mode);
        if (cancelled) return;
        selectFrom(files);
      } catch (error) {
        if (cancelled) return;
        setState((prev) => ({
          ...prev,
          status: "error",
          error: `No se pudo leer la carpeta: ${errorMessage(error)}`,
        }));
      }
    };
    restore().catch(() => {
      // Sin IndexedDB o handle corrupto: se vuelve a pedir permiso.
    });
    return () => {
      cancelled = true;
    };
  }, [selectFrom]);

  return {
    status: state.status,
    error: state.error,
    notice: state.notice,
    selected: state.selected,
    allFiles: state.allFiles,
    openFilesPicker,
    openFolderPicker,
    rerollAll,
    rerollOne,
    ingest,
    discard,
    reset,
    fallbackRef,
  };
}
