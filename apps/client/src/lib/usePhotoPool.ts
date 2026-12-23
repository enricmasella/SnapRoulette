import { useCallback, useEffect, useRef, useState } from "react";

import { MAX_MEDIA_STORE_BYTES } from "@snaproulette/shared";
import type { GameMode, UploadedItem } from "@snaproulette/shared";

import { type GalleryAccess, type GalleryFile, IN_APP, openGallery } from "./app";
import { loadDirectory, saveDirectory } from "./directoryStore";
import { fileToUploadedItem, isPhotoFile, isTooBig, isVideoFile, mediaKindFromName } from "./media";

/**
 * File System Access API: `showDirectoryPicker`, los permisos y los iteradores de
 * `FileSystemDirectoryHandle` todavía no forman parte de lib.dom, así que se
 * declara únicamente la superficie que se usa aquí.
 */
declare global {
  interface FileSystemHandlePermissionDescriptor {
    mode?: "read" | "readwrite";
  }

  interface FileSystemHandle {
    queryPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
    requestPermission?(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  }

  interface FileSystemDirectoryHandle {
    values(): AsyncIterableIterator<FileSystemHandle>;
  }

  interface DirectoryPickerOptions {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: "pictures";
  }

  interface Window {
    showDirectoryPicker?(options?: DirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;
  }
}

/** Un archivo ya abierto o, si viene de una carpeta o de la app, la forma de abrirlo. */
type Source = File | FileSystemFileHandle | GalleryFile;

/**
 * - `granting`: el navegador o la app están pidiendo permiso.
 * - `building`: buscando y preparando las fotos.
 * - `partial`: no hay suficientes para completar el pool.
 */
export type PhotoPoolStatus = "idle" | "granting" | "building" | "partial" | "ready";

export interface PhotoPoolOptions {
  /** Archivos que forman el pool. */
  size: number;
  mode: GameMode;
  /** Jugadores de la sala: se reparten la memoria del servidor. */
  players: number;
}

export interface PhotoPoolController {
  status: PhotoPoolStatus;
  /**
   * A qué se puede pedir acceso: a la galería entera (app de Android), a una
   * carpeta (Chrome en Android y ordenador) o solo a fotos marcadas a mano.
   */
  reach: "gallery" | "folder" | "picked";
  /** Las fotos salen de la galería o carpeta con permiso, no de una selección a mano. */
  fromLibrary: boolean;
  /** Permiso de la galería en la app; `null` hasta que se pide. */
  access: GalleryAccess | null;
  items: UploadedItem[];
  /** Hay más archivos que los que caben: tiene sentido volver a sortear. */
  canReroll: boolean;
  message: string | null;
  /** Pide permiso para la galería o la carpeta; con una guardada no la vuelve a pedir. */
  grantAccess: () => void;
  /** Vuelve a elegir carpeta aunque ya haya una guardada. */
  changeFolder: () => void;
  /** Fotos marcadas a mano: se suman a las de tandas anteriores. */
  addFiles: (files: File[]) => void;
  /** Sortea un pool entero nuevo. */
  reroll: () => void;
}

interface PhotoPoolState {
  status: PhotoPoolStatus;
  fromLibrary: boolean;
  access: GalleryAccess | null;
  items: UploadedItem[];
  canReroll: boolean;
  message: string | null;
}

const INITIAL_STATE: PhotoPoolState = {
  status: "idle",
  fromLibrary: false,
  access: null,
  items: [],
  canReroll: false,
  message: null,
};

/** Topes al recorrer la carpeta: una galería grande puede tardar mucho en el móvil. */
const MAX_LIBRARY_FILES = 5_000;
const MAX_WALK_MS = 8_000;
/** Parte de la memoria del servidor que puede ocupar una sala. */
const ROOM_BYTES = MAX_MEDIA_STORE_BYTES * 0.8;

function canPickFolder(): boolean {
  if (typeof window.showDirectoryPicker !== "function") return false;
  try {
    return window.self === window.top; // en un iframe ajeno el permiso siempre falla
  } catch {
    return false;
  }
}

function shuffled<T>(list: readonly T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const current = copy[i] as T;
    copy[i] = copy[j] as T;
    copy[j] = current;
  }
  return copy;
}

function fits(kind: "photo" | "video", mode: GameMode): boolean {
  return mode === "mixed" || (mode === "photos" ? kind === "photo" : kind === "video");
}

function isUsable(file: File, mode: GameMode): boolean {
  const kind = isVideoFile(file) ? "video" : isPhotoFile(file) ? "photo" : null;
  return kind !== null && fits(kind, mode) && !isTooBig(file);
}

/**
 * Recorre la carpeta y sus subcarpetas mirando solo los nombres: abrir miles de
 * fotos para sortear unas pocas dejaría el móvil colgado.
 */
async function listMedia(dir: FileSystemDirectoryHandle, mode: GameMode): Promise<Source[]> {
  const found: Source[] = [];
  const deadline = Date.now() + MAX_WALK_MS;
  const full = () => found.length >= MAX_LIBRARY_FILES || Date.now() > deadline;
  const walk = async (current: FileSystemDirectoryHandle): Promise<void> => {
    for await (const entry of current.values()) {
      if (full()) return;
      // Android guarda así las miniaturas y las fotos enviadas a la papelera.
      if (entry.name.startsWith(".")) continue;
      if (entry instanceof FileSystemDirectoryHandle) await walk(entry);
      else if (entry instanceof FileSystemFileHandle) {
        const kind = mediaKindFromName(entry.name);
        if (kind !== null && fits(kind, mode)) found.push(entry);
      }
    }
  };
  await walk(dir);
  return found;
}

/**
 * Prepara el pool del jugador con archivos sorteados de su biblioteca. Nada sale
 * del dispositivo hasta que la pantalla llama a `game.uploadPool`.
 */
export function usePhotoPool({ size, mode, players }: PhotoPoolOptions): PhotoPoolController {
  const [state, setState] = useState<PhotoPoolState>(INITIAL_STATE);
  const [reach] = useState((): PhotoPoolController["reach"] => {
    if (IN_APP) return "gallery";
    return canPickFolder() ? "folder" : "picked";
  });
  const optsRef = useRef({ size, mode, players });
  optsRef.current = { size, mode, players };
  const libraryRef = useRef<Source[]>([]);
  /** Ya han salido en algún sorteo: no se repiten mientras queden otras. */
  const seenRef = useRef(new Set<Source>());
  const savedDirRef = useRef<FileSystemDirectoryHandle | null>(null);
  /** Cada sorteo invalida al anterior, y desmontar la pantalla los invalida todos. */
  const runRef = useRef(0);

  const build = useCallback(async (fromLibrary: boolean): Promise<void> => {
    runRef.current += 1;
    const run = runRef.current;
    const { size: wanted, mode: wantedMode, players: sharing } = optsRef.current;
    const seen = seenRef.current;
    setState((prev) => ({ ...prev, status: "building", fromLibrary, message: null }));

    const budget = ROOM_BYTES / Math.max(1, sharing);
    const items: UploadedItem[] = [];
    const heavy: { source: Source; file: File }[] = [];
    let bytes = 0;
    const take = async (source: Source, file: File): Promise<void> => {
      try {
        items.push(await fileToUploadedItem(file));
        // Las fotos se encogen; solo los vídeos y los GIF suben enteros.
        if (isVideoFile(file) || file.type === "image/gif") bytes += file.size;
        seen.add(source);
      } catch {
        // Archivo dañado o formato que el navegador no abre: fuera del sorteo.
        libraryRef.current = libraryRef.current.filter((other) => other !== source);
      }
    };

    const library = libraryRef.current;
    const fresh = library.filter((source) => !seen.has(source));
    const repeated = library.filter((source) => seen.has(source));
    if (fresh.length < wanted) seen.clear();
    // De una en una: varias fotos descomprimidas a la vez agotan la memoria del móvil.
    for (const source of [...shuffled(fresh), ...shuffled(repeated)]) {
      if (items.length >= wanted) break;
      let file: File;
      try {
        file = source instanceof File ? source : await source.getFile();
      } catch {
        libraryRef.current = libraryRef.current.filter((other) => other !== source);
        continue;
      }
      if (runRef.current !== run) return;
      if (!isUsable(file, wantedMode)) {
        libraryRef.current = libraryRef.current.filter((other) => other !== source);
        continue;
      }
      if (isVideoFile(file) && bytes + file.size > budget) {
        heavy.push({ source, file });
        continue;
      }
      await take(source, file);
      if (runRef.current !== run) return;
    }
    // Solo si no hay nada más ligero.
    heavy.sort((a, b) => a.file.size - b.file.size);
    for (const { source, file } of heavy) {
      if (items.length >= wanted) break;
      await take(source, file);
      if (runRef.current !== run) return;
    }

    const missing = wanted - items.length;
    setState((prev) => ({
      ...prev,
      status: missing > 0 ? "partial" : "ready",
      fromLibrary,
      items,
      canReroll: libraryRef.current.length > wanted,
      message:
        missing <= 0
          ? null
          : fromLibrary
            ? `Ahí solo hay ${items.length} que sirvan y hacen falta ${wanted}.`
            : `${missing === 1 ? "Falta 1" : `Faltan ${missing}`} para completar las tuyas.`,
    }));
  }, []);

  const readFolder = useCallback(
    async (dir: FileSystemDirectoryHandle): Promise<void> => {
      runRef.current += 1;
      const run = runRef.current;
      setState({ ...INITIAL_STATE, status: "building", fromLibrary: true });
      try {
        const library = await listMedia(dir, optsRef.current.mode);
        if (runRef.current !== run) return;
        libraryRef.current = library;
        seenRef.current.clear();
        await build(true);
      } catch {
        // La carpeta guardada puede haberse movido o borrado.
        savedDirRef.current = null;
        if (runRef.current !== run) return;
        setState({
          ...INITIAL_STATE,
          message: "No se ha podido leer la carpeta. Selecciónala de nuevo.",
        });
      }
    },
    [build],
  );

  /** Solo en la app: lista la galería, pidiendo antes el permiso si `ask`. */
  const readGallery = useCallback(
    async (ask: boolean): Promise<void> => {
      runRef.current += 1;
      const run = runRef.current;
      if (ask) setState({ ...INITIAL_STATE, status: "granting" });
      try {
        const { access, files } = await openGallery(optsRef.current.mode, ask);
        if (runRef.current !== run) return;
        if (access === "denied" || access === "blocked") {
          if (ask) {
            const message = "Sin permiso no podemos sacar tus fotos.";
            setState({ ...INITIAL_STATE, access, message });
          }
          return;
        }
        libraryRef.current = files;
        seenRef.current.clear();
        setState({ ...INITIAL_STATE, access, status: "building", fromLibrary: true });
        await build(true);
      } catch {
        if (runRef.current !== run || !ask) return;
        setState({
          ...INITIAL_STATE,
          message: "No se ha podido abrir la galería. Inténtalo de nuevo.",
        });
      }
    },
    [build],
  );

  const changeFolder = useCallback(async (): Promise<void> => {
    const picker = window.showDirectoryPicker;
    if (picker === undefined) return;
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await picker.call(window, { id: "snaproulette", mode: "read", startIn: "pictures" });
    } catch (error) {
      // Cerrar el selector no es un fallo: se queda todo como estaba.
      if (error instanceof DOMException && error.name === "AbortError") return;
      setState({ ...INITIAL_STATE, message: "No se ha podido abrir la carpeta. Selecciona otra." });
      return;
    }
    savedDirRef.current = dir;
    saveDirectory(dir).catch(() => undefined); // solo ahorra pedirla la próxima vez
    await readFolder(dir);
  }, [readFolder]);

  const grantAccess = useCallback(async (): Promise<void> => {
    if (reach === "gallery") return readGallery(true);
    const saved = savedDirRef.current;
    if (saved?.requestPermission === undefined) return changeFolder();
    setState({ ...INITIAL_STATE, status: "granting" });
    const permission = await saved.requestPermission({ mode: "read" }).catch(() => "denied");
    if (permission === "granted") return readFolder(saved);
    savedDirRef.current = null;
    setState({ ...INITIAL_STATE, message: "Sin permiso no podemos sacar tus fotos." });
  }, [reach, readGallery, changeFolder, readFolder]);

  const addFiles = useCallback(
    (files: File[]): void => {
      if (files.length === 0) return; // selector cerrado sin elegir nada
      const key = (file: File) => `${file.name}|${file.size}|${file.lastModified}`;
      // Lo elegido a mano no se mezcla con lo de la galería o una carpeta.
      const previous = libraryRef.current.filter((source) => source instanceof File);
      const known = new Set(previous.map(key));
      const added = files.filter((file) => {
        if (!isUsable(file, optsRef.current.mode) || known.has(key(file))) return false;
        known.add(key(file));
        return true;
      });
      libraryRef.current = [...previous, ...added];
      void build(false);
    },
    [build],
  );

  const { fromLibrary } = state;
  const reroll = useCallback(() => void build(fromLibrary), [build, fromLibrary]);

  // Con el permiso ya concedido (p. ej. en la revancha) el pool sale solo.
  useEffect(() => {
    if (reach === "gallery") void readGallery(false);
    if (reach === "folder") {
      const run = runRef.current;
      loadDirectory()
        .then(async (dir) => {
          if (dir === null) return;
          savedDirRef.current = dir;
          const permission = await dir.queryPermission?.({ mode: "read" });
          if (permission === "granted" && runRef.current === run) await readFolder(dir);
        })
        .catch(() => undefined); // sin IndexedDB se vuelve a pedir la carpeta
    }
    return () => {
      runRef.current += 1;
    };
  }, [reach, readGallery, readFolder]);

  // De vuelta de los ajustes del móvil: si ya hay permiso, no hace falta tocar nada.
  const { access } = state;
  useEffect(() => {
    if (access !== "blocked") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void readGallery(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [access, readGallery]);

  return {
    ...state,
    reach,
    grantAccess: () => void grantAccess(),
    changeFolder: () => void changeFolder(),
    addFiles,
    reroll,
  };
}
