import { useEffect, useState } from "react";

import type { Player } from "@snaproulette/shared";

import { CloseIcon } from "./ui";

const CONFIRM_MS = 3_000;

interface PlayerLabelProps {
  player: Player;
  isMe: boolean;
  /** Solo para el anfitrión, y nunca sobre sí mismo. */
  onKick?: (() => void) | undefined;
}

/**
 * Etiqueta con el nombre de un jugador. Echarlo pide un segundo toque sobre la
 * propia etiqueta: en el móvil es fácil darle sin querer.
 */
export function PlayerLabel({ player, isMe, onKick }: PlayerLabelProps) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);

  const note = !player.connected ? "sin conexión" : player.isHost ? "anfitrión" : null;
  return (
    <li className={`label ${player.connected ? "" : "label-away"}`}>
      <span className="label-name">{player.name}</span>
      {(isMe || note !== null) && (
        <span className="label-note">{[isMe ? "tú" : null, note].filter(Boolean).join(", ")}</span>
      )}
      {onKick !== undefined && (
        <button
          type="button"
          className="icon-button"
          aria-label={`Echar a ${player.name}`}
          onClick={() => setArmed(true)}
        >
          <CloseIcon />
        </button>
      )}
      {armed && (
        <button type="button" className="label-confirm" onClick={onKick}>
          ¿Echar a {player.name}?
        </button>
      )}
    </li>
  );
}
