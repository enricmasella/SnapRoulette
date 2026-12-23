import { ErrorToast, Loading } from "./components/ui";
import { useSnapGame } from "./lib/useSnapGame";
import { useWakeLock } from "./lib/useWakeLock";
import { GameScreen } from "./screens/Game";
import { HomeScreen } from "./screens/Home";
import { LobbyScreen } from "./screens/Lobby";
import { PoolReviewScreen } from "./screens/PoolReview";
import { ResultsScreen } from "./screens/Results";

export default function App() {
  const game = useSnapGame();
  const phase = game.room?.phase;
  useWakeLock(phase === "pools" || phase === "playing");
  const waiting =
    (phase === undefined && game.restoring) || (phase === "playing" && game.round === null);

  return (
    <>
      {phase === undefined && !game.restoring && <HomeScreen game={game} />}
      {waiting && (
        <main className="screen screen-center">
          <Loading>Un segundo</Loading>
        </main>
      )}
      {phase === "lobby" && <LobbyScreen game={game} />}
      {phase === "pools" && <PoolReviewScreen game={game} />}
      {phase === "playing" && game.round !== null && (
        <GameScreen key={game.round.index} game={game} round={game.round} />
      )}
      {phase === "results" && <ResultsScreen game={game} />}

      {game.error !== null && <ErrorToast message={game.error} onClose={game.clearError} />}
      {game.room !== null && !game.connected && (
        <div className="offline">
          <Loading>Se ha cortado la conexión. Volviendo a entrar</Loading>
        </div>
      )}
    </>
  );
}
