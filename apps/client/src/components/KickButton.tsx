import { useEffect, useState } from "react";

const CONFIRM_MS = 3_000;

/**
 * Expulsar pide un segundo toque sobre la propia ficha: en el móvil es fácil
 * darle sin querer. El contenedor tiene que ser `relative`.
 */
export function KickButton({ name, onKick }: { name: string; onKick: () => void }) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);

  if (armed) {
    return (
      <button
        type="button"
        onClick={onKick}
        className="absolute inset-0 truncate rounded-xl border border-danger bg-surface px-3 text-sm font-semibold text-danger"
      >
        ¿Expulsar a {name}?
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-label={`Expulsar a ${name}`}
      onClick={() => setArmed(true)}
      className="-my-2 -mr-2 ml-auto flex h-11 w-11 shrink-0 items-center justify-center text-muted transition-colors hover:text-danger"
    >
      ✕
    </button>
  );
}
