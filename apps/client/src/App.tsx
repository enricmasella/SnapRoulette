import { ErrorToast, Spinner } from "./components/ui";
import { useSnapGame } from "./lib/useSnapGame";
import { GameScreen } from "./screens/Game";
import { HomeScreen } from "./screens/Home";
import { LobbyScreen } from "./screens/Lobby";
import { PoolReviewScreen } from "./screens/PoolReview";
import { ResultsScreen } from "./screens/Results";

export default function App() {
  const game = useSnapGame();
  const phase = game.room?.phase;

  return (
    <div className="min-h-dvh">
      {game.error !== null && <ErrorToast message={game.error} onClose={game.clearError} />}
      {game.room !== null && !game.connected && (
        <output className="fixed inset-x-0 bottom-0 z-50 flex items-center justify-center gap-2 bg-surface-2 py-3 text-sm font-medium">
          <Spinner /> Reconectando…
        </output>
      )}
      {phase === undefined && !game.restoring && <HomeScreen game={game} />}
      {phase === undefined && game.restoring && (
        <div className="flex min-h-dvh items-center justify-center">
          <Spinner />
        </div>
      )}
      {phase === "lobby" && <LobbyScreen game={game} />}
      {phase === "pools" && <PoolReviewScreen game={game} />}
      {phase === "playing" && game.round !== null && (
        <GameScreen key={game.round.index} game={game} round={game.round} />
      )}
      {phase === "playing" && game.round === null && (
        <div className="flex min-h-dvh items-center justify-center">
          <Spinner />
        </div>
      )}
      {phase === "results" && <ResultsScreen game={game} />}
    </div>
  );
}
