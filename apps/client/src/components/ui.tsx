import type { ButtonHTMLAttributes, ReactNode } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `ink` manda en la mesa, `sun` en el sobre y `plain` es la opción secundaria. */
  look?: "ink" | "sun" | "plain";
}

export function Button({ look = "ink", className = "", ...props }: ButtonProps) {
  return <button type="button" className={`button button-${look} ${className}`} {...props} />;
}

export function Logo() {
  return (
    <h1 className="logo">
      snap
      <br />
      roulette
    </h1>
  );
}

/** El sobre de la tienda de revelado: ahí se rellena todo lo que se escribe o se elige. */
export function Envelope({
  className = "",
  children,
}: { className?: string; children: ReactNode }) {
  return <div className={`envelope ${className}`}>{children}</div>;
}

export function CloseIcon() {
  return (
    <svg className="close-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 3l10 10M13 3L3 13" />
    </svg>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <output className="loading">
      <span className="loading-print" aria-hidden="true" />
      {children}
    </output>
  );
}

export function ErrorToast({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div className="toast" role="alert">
      <p>{message}</p>
      <button type="button" className="icon-button" aria-label="Cerrar aviso" onClick={onClose}>
        <CloseIcon />
      </button>
    </div>
  );
}
