/** Recuerda en IndexedDB la carpeta de fotos a la que el jugador dio acceso. */

const DB_NAME = "snaproulette";
const STORE = "photo-handles";
const KEY = "dir";

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB no disponible"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE);
  };
  const db = await result(open);
  try {
    return await result(use(db.transaction(STORE, mode).objectStore(STORE)));
  } finally {
    db.close();
  }
}

export async function saveDirectory(dir: FileSystemDirectoryHandle): Promise<void> {
  await withStore("readwrite", (store) => store.put(dir, KEY));
}

export async function loadDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const stored: unknown = await withStore("readonly", (store) => store.get(KEY));
  return stored instanceof FileSystemDirectoryHandle ? stored : null;
}
