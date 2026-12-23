import type { CSSProperties } from "react";

import { Button } from "../components/ui";
import { useSize } from "../lib/useSize";
import type { SnapGame } from "../lib/useSnapGame";

const SHEET_HEIGHT = 8;
/** Más hojas ya no se distinguen y solo cargan el móvil. */
const MAX_SHEETS = 42;
/** Nadie apila las hojas a escuadra; siempre igual para no bailar al repintar. */
const jitter = (i: number, column: number) =>
  Math.round(Math.sin(i * 12.99 + column * 78.23) * 43_758) % 4;
const list = new Intl.ListFormat("es");

/** Cada montón de copias mide los puntos de un jugador. */
export function ResultsScreen({ game }: { game: SnapGame }) {
  const { room, myId, result } = game;
  const [area, areaRef] = useSize();
  if (room === null || result === null) return null;

  const { standings } = result;
  const best = standings[0]?.score ?? 0;
  const winners = standings.filter((p) => p.score === best);
  const isHost = room.hostId === myId;
  const host = room.players.find((p) => p.isHost);
  const crowded = standings.length > 5;
  const free = Math.max(80, area.height - (crowded ? 150 : 56));
  const tallest = Math.min(MAX_SHEETS, Math.floor(free / SHEET_HEIGHT));

  const title =
    winners.length > 1
      ? "Empate"
      : winners[0]?.playerId === myId
        ? "Ganas tú"
        : `Gana ${winners[0]?.name ?? "nadie"}`;

  return (
    <main className="screen results">
      <header>
        <h1>{title}</h1>
        <p>
          {winners.length > 1
            ? `${list.format(winners.map((p) => p.name))}, con ${best} puntos cada uno.`
            : `Se lleva el montón más alto, con ${best} puntos.`}
        </p>
      </header>

      <ol
        ref={areaRef}
        className={`stacks ${crowded ? "stacks-crowded" : ""}`}
        aria-label="Puntos de cada uno"
      >
        {standings.map((p, column) => {
          const sheets = best > 0 ? Math.max(1, Math.round((p.score / best) * tallest)) : 1;
          return (
            <li key={p.playerId}>
              <b>{p.name}</b>
              <span>{p.score}</span>
              <div aria-hidden="true">
                {Array.from({ length: sheets }, (_, i) => (
                  <i
                    // biome-ignore lint/suspicious/noArrayIndexKey: hojas idénticas que no se reordenan
                    key={i}
                    style={
                      {
                        "--slide": `${jitter(i, column)}px`,
                        animationDelay: `${column * 70 + (sheets - i) * 22}ms`,
                      } as CSSProperties
                    }
                  />
                ))}
              </div>
            </li>
          );
        })}
      </ol>

      <footer>
        {isHost ? (
          <Button onClick={game.playAgain} disabled={!game.connected}>
            Otra partida
          </Button>
        ) : (
          <p>La siguiente la prepara {host?.name ?? "el anfitrión"}.</p>
        )}
        <Button look="plain" onClick={game.leaveRoom}>
          Salir
        </Button>
        <p className="results-code">
          ¿Falta alguien? Ya puede entrar con el código <b>{room.code}</b>
        </p>
      </footer>
    </main>
  );
}
