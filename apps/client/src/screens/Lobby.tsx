import { useEffect, useState } from "react";

import type { RoomConfig } from "@snaproulette/shared";

import { PlayerLabel } from "../components/PlayerLabel";
import { ModePicker, RangeField, describeConfig } from "../components/RoomConfigFields";
import { Button, Envelope } from "../components/ui";
import { IN_APP, shareFromApp } from "../lib/app";
import type { SnapGame } from "../lib/useSnapGame";

const MAX_PLAYERS = 10;

export function LobbyScreen({ game }: { game: SnapGame }) {
  const { room, myId } = game;
  const [copied, setCopied] = useState(false);
  /**
   * Los ajustes del anfitrión mandan en su pantalla: si esperara el eco del
   * servidor, los deslizadores darían saltos hacia atrás al arrastrarlos.
   */
  const [draft, setDraft] = useState<RoomConfig | null>(null);
  const { connected } = game;
  const isHost = room !== null && room.hostId === myId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: al reconectar o cambiar de anfitrión vale lo del servidor
  useEffect(() => setDraft(null), [connected, isHost]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (room === null || myId === null) return null;

  const config = draft ?? room.config;
  const update = (change: Partial<RoomConfig>) => {
    if (!connected) return;
    const next = { ...config, ...change };
    setDraft(next);
    game.setConfig(next);
  };
  const canStart = room.players.filter((p) => p.connected).length >= 2;
  const host = room.players.find((p) => p.isHost);
  const url = `${window.location.origin}/?room=${room.code}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Sin permiso de portapapeles queda el código, que está a la vista.
    }
  };

  const invite = async () => {
    const text = `Entra en mi sala de SnapRoulette, código ${room.code}`;
    if (IN_APP) return shareFromApp(`${text}: ${url}`);
    if (typeof navigator.share !== "function") return copyLink();
    try {
      await navigator.share({
        title: "SnapRoulette",
        text,
        url,
      });
    } catch (error) {
      // Cerrar el menú de compartir no es un fallo.
      if (error instanceof DOMException && error.name === "AbortError") return;
      await copyLink();
    }
  };

  return (
    <main className="screen lobby">
      <section className="room-code">
        <p>Entrad con este código</p>
        <h1 aria-label={`Código de sala ${room.code.split("").join(" ")}`}>{room.code}</h1>
        <Button onClick={invite}>{copied ? "Enlace copiado" : "Invitar"}</Button>
      </section>

      <section className="players">
        <h2>
          {room.players.length} de {MAX_PLAYERS} en la mesa
        </h2>
        <ul>
          {room.players.map((p) => (
            <PlayerLabel
              key={p.id}
              player={p}
              isMe={p.id === myId}
              onKick={isHost && p.id !== myId ? () => game.kickPlayer(p.id) : undefined}
            />
          ))}
        </ul>
      </section>

      <Envelope>
        {isHost ? (
          <>
            <ModePicker value={config.mode} onChange={(mode) => update({ mode })} />
            <RangeField
              id="rounds"
              label="Rondas"
              min={3}
              max={20}
              value={config.rounds}
              onChange={(rounds) => update({ rounds })}
            />
            <RangeField
              id="round-duration"
              label="Cada una"
              min={3}
              max={15}
              unit=" s"
              value={Math.round(config.roundDurationMs / 1000)}
              onChange={(seconds) => update({ roundDurationMs: seconds * 1000 })}
            />
            <Button look="sun" onClick={game.startGame} disabled={!canStart || !connected}>
              {canStart ? "Empezar" : "Falta alguien más"}
            </Button>
          </>
        ) : (
          <>
            <p className="envelope-lead">{describeConfig(room.config)}</p>
            <p>Empieza cuando {host?.name ?? "el anfitrión"} quiera.</p>
          </>
        )}
        <Button look="plain" onClick={game.leaveRoom}>
          Salir de la sala
        </Button>
      </Envelope>
    </main>
  );
}
