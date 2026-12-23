import { useLayoutEffect } from "react";

/** Da la vuelta a los colores de la mesa mientras se descubre algo; el resto lo hace el CSS. */
export function useRevealTable(on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const usual = bar?.content ?? "";
    root.dataset.table = "reveal";
    if (bar !== null) bar.content = getComputedStyle(root).getPropertyValue("--table");
    return () => {
      delete root.dataset.table;
      if (bar !== null) bar.content = usual;
    };
  }, [on]);
}
