import { useCallback, useState } from "react";

/** Tamaño en píxeles de un elemento; se actualiza al girar el móvil o abrir el teclado. */
export function useSize(): [
  { width: number; height: number },
  (el: HTMLElement | null) => (() => void) | undefined,
] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((el: HTMLElement | null) => {
    if (el === null) return undefined;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = el;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [size, ref];
}
