import type { IncomingMessage } from "node:http";

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // heic2any, que abre las fotos de iPhone, compila su decodificador en un worker.
  "script-src 'self' 'unsafe-eval'",
  "worker-src blob:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  // Safari antiguo no entiende que 'self' incluye el WebSocket.
  "connect-src 'self' wss: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Cabeceras de toda respuesta HTTP del servidor. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  // El enlace de invitación lleva el código de la sala: que no salga de aquí.
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000",
};

function first(header: string | string[] | undefined): string | undefined {
  return (Array.isArray(header) ? header[0] : header)?.split(",")[0]?.trim();
}

/**
 * Un WebSocket no pasa por CORS: sin esto, cualquier web abierta en otra pestaña
 * podría jugar en nombre del visitante. Sin `Origin` no hay navegador de por medio.
 */
export function isAllowedOrigin(req: IncomingMessage, extra: readonly string[]): boolean {
  const { origin } = req.headers;
  if (origin === undefined || extra.includes("*") || extra.includes(origin)) return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  return host === req.headers.host || host === first(req.headers["x-forwarded-host"]);
}
