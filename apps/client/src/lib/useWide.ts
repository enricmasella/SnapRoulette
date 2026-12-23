import { useSyncExternalStore } from "react";

/** Móvil tumbado, tablet tumbada u ordenador: hay sitio para dos columnas. Igual que en el CSS. */
const query = window.matchMedia("(min-width: 560px) and (orientation: landscape)");

function subscribe(onChange: () => void): () => void {
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => query.matches);
}
