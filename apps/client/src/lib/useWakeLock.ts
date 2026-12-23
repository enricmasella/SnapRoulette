import { useEffect } from "react";

/** Mantiene la pantalla encendida: apagada, el móvil corta la conexión con la sala. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(
        (sentinel) => {
          if (done) sentinel.release().catch(() => undefined);
          else lock = sentinel;
        },
        // Con poca batería el móvil puede negarse: se juega igual.
        () => undefined,
      );
    };
    acquire();
    // Al cambiar de app se pierde: hay que volver a pedirlo.
    document.addEventListener("visibilitychange", acquire);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", acquire);
      lock?.release().catch(() => undefined);
    };
  }, [active]);
}
