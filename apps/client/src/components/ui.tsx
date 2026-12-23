import type { ButtonHTMLAttributes, ReactNode } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `main` es la acción principal, `plain` la alternativa y `quiet` la de salir. */
  look?: "main" | "plain" | "quiet";
}

export function Button({ look = "main", className = "", ...props }: ButtonProps) {
  return <button type="button" className={`button button-${look} ${className}`} {...props} />;
}

export function Logo() {
  return (
    <h1 className="logo">
      Snap
      <br />
      Roulette
    </h1>
  );
}

/** El sobre: ahí va todo lo que se escribe o se elige. */
export function Sheet({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`sheet envelope ${className}`}>{children}</div>;
}

export function CloseIcon() {
  return (
    <svg className="close-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 3l10 10M13 3L3 13" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg className="check-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 8.5l4 4 8-9" />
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
