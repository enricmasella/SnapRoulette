import type { CSSProperties } from "react";

import { FitName } from "../components/FitName";
import { Button } from "../components/ui";
import { useRevealTable } from "../lib/useRevealTable";
import type { SnapGame } from "../lib/useSnapGame";

const list = new Intl.ListFormat("es");
const number = new Intl.NumberFormat("es");

export function ResultsScreen({ game }: { game: SnapGame }) {
  const { room, myId, result } = game;
  const winners = result?.standings.filter((p) => result.championIds.includes(p.playerId)) ?? [];
  const [first] = winners;
  useRevealTable(true);
  if (room === null || result === null) return null;

  const { standings, championIds } = result;
  const best = first?.score ?? 0;
  const isHost = room.hostId === myId;
  const host = room.players.find((p) => p.isHost);

  let title = "Aquí no gana nadie";
  let summary = "Cero puntos para todos. Pedid la revancha.";
  if (first !== undefined && winners.length > 1) {
    title = "¡Empate!";
    summary = `${list.format(winners.map((p) => p.name))} comparten el primer puesto.`;
  } else if (first !== undefined) {
    const me = first.playerId === myId;
    title = me ? "¡Has ganado!" : `¡Gana ${first.name}!`;
    summary = `${me ? "Has" : "Ha"} acertado ${first.hits} de ${first.turns}.`;
  }

  return (
    <main className="screen results">
      <header>
        <h1>{title}</h1>
        <p className="lead">{summary}</p>
      </header>

      <ol
        className={`ranking ${standings.length > 6 ? "ranking-crowded" : ""}`}
        aria-label="Clasificación"
      >
        {standings.map((p) => {
          const share = best > 0 ? `${(100 * p.score) / best}%` : "0%";
          return (
            <li
              key={p.playerId}
              className={championIds.includes(p.playerId) ? "ranking-first" : ""}
              style={{ "--share": share } as CSSProperties}
            >
              {/* A igualdad de puntos, mismo puesto: 1, 1, 3. */}
              <span>{1 + standings.filter((q) => q.score > p.score).length}</span>
              <span>
                <FitName name={p.playerId === myId ? `${p.name} (tú)` : p.name} />
                <small>
                  Aciertos: {p.hits} de {p.turns}
                </small>
              </span>
              <strong>
                {number.format(p.score)}
                <span className="sr-only"> puntos</span>
              </strong>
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
          <p className="note">La revancha la prepara {host?.name ?? "el anfitrión"}.</p>
        )}
        <Button look={isHost ? "quiet" : "plain"} onClick={game.leaveRoom}>
          Salir
        </Button>
        <p className="note">¿Falta alguien? Que entre con el código {room.code}</p>
      </footer>
    </main>
  );
}
