import { useEffect, useState } from "react";

import type { RoomConfig } from "@snaproulette/shared";

import { KickButton } from "../components/KickButton";
import { MODE_LABEL, ModePicker, RangeField } from "../components/RoomConfigFields";
import { Avatar, Button, Logo } from "../components/ui";
import type { SnapGame } from "../lib/useSnapGame";

export function LobbyScreen({ game }: { game: SnapGame }) {
  const { room, myId } = game;
  const [copied, setCopied] = useState(false);
  /**
   * Los ajustes del host mandan en su pantalla: si esperara el eco del servidor,
   * los deslizadores darían saltos hacia atrás al arrastrarlos.
   */
  const [draft, setDraft] = useState<RoomConfig | null>(null);
  const { connected } = game;
  const isHost = room !== null && room.hostId === myId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: al reconectar o cambiar de host vale lo del servidor
  useEffect(() => setDraft(null), [connected, isHost]);

  if (room === null || myId === null) return null;

  const config = draft ?? room.config;
  const update = (change: Partial<RoomConfig>) => {
    if (!connected) return;
    const next = { ...config, ...change };
    setDraft(next);
    game.setConfig(next);
  };
  const canStart = room.players.filter((p) => p.connected).length >= 2;

  const shareRoom = async () => {
    const url = `${window.location.origin}/?room=${room.code}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "SnapRoulette",
          text: `¡Únete a mi partida de SnapRoulette! Código: ${room.code}`,
          url,
        });
        return;
      } catch {
        // usuario canceló o share no disponible -> fallback a clipboard
      }
    }
    await copyCode();
  };

  const copyCode = async () => {
    const url = `${window.location.origin}/?room=${room.code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      try {
        await navigator.clipboard.writeText(room.code);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1_500);
      } catch {
        // clipboard no disponible → no-op
      }
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 px-5 py-8">
      <header>
        <Logo className="text-xl" />
      </header>

      <section className="text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Código de sala</p>
        <div className="mt-1 flex items-center justify-center gap-3">
          <p className="font-display text-5xl font-bold tracking-[0.25em] text-lime">{room.code}</p>
          <button
            type="button"
            onClick={copyCode}
            aria-label="Copiar código o enlace"
            title="Copiar enlace"
            className="text-muted transition-colors hover:text-ink"
          >
            {copied ? "✓" : "📋"}
          </button>
        </div>
        <div className="mt-2 flex items-center justify-center">
          <Button
            variant="ghost"
            onClick={shareRoom}
            className="!h-9 !px-4 text-xs font-medium text-lime"
          >
            {copied ? "✓ Enlace copiado" : "🔗 Compartir enlace"}
          </Button>
        </div>
        <p className="mt-2 text-sm text-muted">
          {MODE_LABEL[room.config.mode]} · {room.config.rounds} rondas ·{" "}
          {Math.round(room.config.roundDurationMs / 1000)}s por ronda
        </p>
      </section>

      <section aria-label="Jugadores">
        <h2 className="mb-2 font-display text-lg font-semibold">
          Jugadores ({room.players.length}/10)
        </h2>
        <ul className="grid grid-cols-2 gap-2">
          {room.players.map((p) => (
            <li
              key={p.id}
              className="relative flex items-center gap-2 rounded-xl border border-line bg-surface p-2"
            >
              <span className={p.connected ? "" : "opacity-40"}>
                <Avatar emoji={p.avatar} size="sm" />
              </span>
              <span className={`min-w-0 ${p.connected ? "" : "opacity-40"}`}>
                <span className="block truncate text-sm font-semibold">
                  {p.name}
                  {p.id === myId ? " (tú)" : ""}
                </span>
                <span className="block text-xs text-muted">
                  {p.isHost ? "👑 Host" : p.connected ? "Listo" : "Desconectado"}
                </span>
              </span>
              {isHost && p.id !== myId && (
                <KickButton name={p.name} onKick={() => game.kickPlayer(p.id)} />
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-auto flex flex-col gap-3">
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
              label="Duración por ronda"
              min={3}
              max={15}
              unit="s"
              value={Math.round(config.roundDurationMs / 1000)}
              onChange={(seconds) => update({ roundDurationMs: seconds * 1000 })}
            />
            <Button onClick={game.startGame} disabled={!canStart}>
              {canStart ? "Empezar partida" : "Esperando jugadores…"}
            </Button>
          </>
        ) : (
          <p className="text-center text-sm text-muted">Esperando a que el host empiece…</p>
        )}
        <Button variant="ghost" onClick={game.leaveRoom}>
          Salir
        </Button>
      </section>
    </main>
  );
}
