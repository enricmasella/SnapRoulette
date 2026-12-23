import { useEffect, useRef, useState } from "react";
import type { PointerEvent, SyntheticEvent } from "react";

import { OWNER_BONUS, computeVideoPlaybackRate } from "@snaproulette/shared";
import type { Player, RoundRevealPayload } from "@snaproulette/shared";

import { FitName } from "../components/FitName";
import { Print } from "../components/Print";
import { CheckIcon } from "../components/ui";
import { type Body, HELD, type Pose, REST } from "../lib/spring";
import { useNow } from "../lib/useNow";
import { useRevealTable } from "../lib/useRevealTable";
import { useSize } from "../lib/useSize";
import type { CurrentRound, SnapGame } from "../lib/useSnapGame";
import { useWide } from "../lib/useWide";

interface GameScreenProps {
  game: SnapGame;
  round: CurrentRound;
}

interface Spot {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** El hueco que dejan los nombres: ahí va la foto con su pista. */
interface Hole {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ROW_HEIGHT = 52;
const SEAT_HEIGHT = 48;
const MAX_SEAT_WIDTH = 190;
const EDGE = 12;
/** Sitio para la pista de debajo de la foto, que en móviles estrechos ocupa dos líneas. */
const HINT_HEIGHT = 54;
const THROW_SPRING = { stiffness: 90, damping: 15 };

/** Separación de la tabla de votos con el borde derecho. Igual que en el CSS. */
const verdictMargin = (width: number) => Math.max(20, Math.min(110, width * 0.05));

/** Reparte los nombres por los bordes, de 2 a 10. `start` es donde acaba la barra del tiempo. */
function seats(count: number, width: number, height: number, start: number) {
  // Con el móvil tumbado no hay alto para filas: van en dos columnas, a los lados.
  if (width > height && height < 560) {
    const column = Math.min(MAX_SEAT_WIDTH, width * 0.25);
    const left = Math.ceil(count / 2);
    const step = Math.min(ROW_HEIGHT + 8, (height - start - EDGE) / left);
    const middle = (start + height - EDGE) / 2;
    const spots = Array.from({ length: count }, (_, i): Spot => {
      const inside = i < left ? left : count - left;
      return {
        x: i < left ? EDGE + column / 2 : width - EDGE - column / 2,
        y: middle + ((i < left ? i : i - left) - (inside - 1) / 2) * step,
        width: column,
        height: Math.min(SEAT_HEIGHT, step - 4),
      };
    });
    const x = column + EDGE * 2;
    const hole: Hole = { x, y: start, width: width - x * 2, height: height - start - EDGE };
    return { spots, hole, beside: true };
  }
  const perRow = Math.max(3, Math.min(5, Math.floor(width / MAX_SEAT_WIDTH)));
  const top = Math.ceil(count / 2);
  const spots: Spot[] = [];
  const [above = 0, below = 0] = [top, count - top].map((side, edge) => {
    const lines = Math.ceil(side / perRow);
    const perLine = Math.ceil(side / Math.max(1, lines));
    const column = Math.min((width - 20) / perLine, MAX_SEAT_WIDTH);
    for (let i = 0; i < side; i += 1) {
      const line = Math.floor(i / perLine);
      const inLine = Math.min(perLine, side - line * perLine);
      const fromTop = ROW_HEIGHT * (line + 0.5);
      spots.push({
        x: width / 2 + ((i % perLine) - (inLine - 1) / 2) * column,
        y: edge === 0 ? start + fromTop : height - ROW_HEIGHT * (lines - 1 - line + 0.5) - 14,
        width: column - 8,
        height: SEAT_HEIGHT,
      });
    }
    return lines * ROW_HEIGHT;
  });
  const y = start + above;
  const hole: Hole = { x: 0, y, width, height: height - 14 - below - y };
  return { spots, hole, beside: false };
}

/** Nombre hacia el que va la foto, o `null` si apenas se ha movido. */
function aimedAt(spots: Spot[], center: { x: number; y: number }, dx: number, dy: number) {
  if (Math.hypot(dx, dy) < 46) return null;
  const angle = Math.atan2(dy, dx);
  let best: number | null = null;
  let closest = Number.POSITIVE_INFINITY;
  spots.forEach((spot, i) => {
    const off = angle - Math.atan2(spot.y - center.y, spot.x - center.x);
    const distance = Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
    if (distance < closest) {
      closest = distance;
      best = i;
    }
  });
  return best;
}

export function GameScreen({ game, round }: GameScreenProps) {
  const now = useNow(200);
  const [table, tableRef] = useSize();
  const [verdict, verdictRef] = useSize();
  const [bar, barRef] = useSize();
  const [timeLeft] = useState(() => Math.max(0, round.targetTs - Date.now()));
  const [guessedId, setGuessedId] = useState<string | null>(null);
  const [aim, setAim] = useState<number | null>(null);
  const [held, setHeld] = useState(false);
  const [broken, setBroken] = useState(false);
  /** Ancho entre alto; hasta que carga, el de una foto vertical de móvil. */
  const [ratio, setRatio] = useState(0.8);
  const body = useRef<Body | null>(null);
  const drag = useRef<{
    offsetX: number;
    offsetY: number;
    x: number;
    y: number;
    at: number;
    vx: number;
    vy: number;
  } | null>(null);

  const { room, myId, reveal } = game;
  const revealed = reveal !== null;

  // El tiempo se acaba con la foto en la mano: se suelta sola.
  useEffect(() => {
    if (!revealed) return;
    drag.current = null;
    setHeld(false);
    setAim(null);
  }, [revealed]);

  useRevealTable(revealed);
  const wide = useWide();

  if (room === null || myId === null) return null;

  const { players } = room;
  const { width, height } = table;
  const { spots, hole, beside } = seats(players.length, width, height, bar.height + 10);
  const remaining = Math.max(0, Math.ceil((round.targetTs - now) / 1000));
  const timeUp = now >= round.targetTs;
  const open = !timeUp && !revealed && guessedId === null;

  // La foto ocupa el hueco entre los nombres sin deformarse, con sitio para la pista.
  // Los márgenes cuentan con que va un poco girada y las esquinas sobresalen.
  const maxHeight = Math.max(90, hole.height - HINT_HEIGHT - 32);
  const photoWidth = Math.min(hole.width * 0.86, 820, maxHeight * ratio);
  const photoHeight = photoWidth / ratio;
  const center = { x: hole.x + hole.width / 2, y: hole.y + 18 + maxHeight / 2 };

  /** Con la copia pegada al nombre de un lado, la pista se estrecha para no quedar debajo. */
  const hintInset = beside && guessedId !== null ? 116 : 12;

  const guessedIndex = players.findIndex((p) => p.id === guessedId);
  const guessedSpot = spots[guessedIndex];
  let pose: Pose = { ...center, r: -2 };
  let spring = REST;
  if (revealed) {
    // La tabla va debajo o, si hay ancho, al lado: la foto se queda con lo demás.
    const freeWidth = wide ? width - verdict.width - verdictMargin(width) : width;
    const freeHeight = Math.max(90, height - bar.height - (wide ? 0 : verdict.height));
    const scale = Math.min(1, (freeHeight - 32) / photoHeight, (freeWidth - 64) / photoWidth);
    pose = { x: freeWidth / 2, y: bar.height + freeHeight / 2, r: 2, scale };
  } else if (guessedSpot !== undefined) {
    // Se queda junto al nombre, sin tapar ninguno.
    const scale = beside
      ? Math.min(72 / photoHeight, 88 / photoWidth)
      : Math.min(0.4, 96 / photoHeight, 130 / photoWidth);
    const sideways = guessedSpot.x < width / 2 ? 1 : -1;
    const halfHeight = (photoHeight * scale) / 2 + 10;
    const rowsEdge =
      guessedSpot.y < height / 2 ? hole.y + halfHeight : hole.y + hole.height - halfHeight;
    pose = {
      x:
        guessedSpot.x +
        sideways * (beside ? (guessedSpot.width + photoWidth * scale) / 2 + 12 : 14),
      y: beside ? guessedSpot.y : rowsEdge,
      r: guessedIndex % 2 === 0 ? 9 : -7,
      scale,
    };
    spring = THROW_SPRING;
  }

  const vote = (index: number) => {
    const player = players[index];
    if (!open || player === undefined) return;
    navigator.vibrate?.(14);
    setGuessedId(player.id);
    setAim(null);
    setHeld(false);
    game.guess(round.index, player.id);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const print = body.current;
    if (!open || print === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      offsetX: event.clientX - print.now.x,
      offsetY: event.clientY - print.now.y,
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
      vx: 0,
      vy: 0,
    };
    setHeld(true);
    print.moveTo({ x: print.now.x, y: print.now.y, r: print.now.r, lift: 1 }, HELD);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const hand = drag.current;
    if (hand === null) return;
    const seconds = Math.max(8, event.timeStamp - hand.at) / 1000;
    hand.vx += ((event.clientX - hand.x) / seconds - hand.vx) * 0.4;
    hand.vy += ((event.clientY - hand.y) / seconds - hand.vy) * 0.4;
    hand.x = event.clientX;
    hand.y = event.clientY;
    hand.at = event.timeStamp;
    const x = hand.x - hand.offsetX;
    const y = hand.y - hand.offsetY;
    // Cuelga del dedo: el papel se inclina hacia donde se arrastra.
    const swing = hand.vx * 0.015 * (hand.offsetY > 0 ? -1 : 1);
    body.current?.moveTo({ x, y, r: Math.max(-20, Math.min(20, swing)), lift: 1 }, HELD);
    setAim(aimedAt(spots, center, x - center.x + hand.vx * 0.12, y - center.y + hand.vy * 0.12));
  };

  const release = (event: PointerEvent<HTMLDivElement>) => {
    const hand = drag.current;
    if (hand === null) return;
    drag.current = null;
    const x = hand.x - hand.offsetX - center.x;
    const y = hand.y - hand.offsetY - center.y;
    // Si el dedo se paró antes de soltar, ya no hay impulso.
    const moving = event.type === "pointerup" && event.timeStamp - hand.at < 90;
    const [vx, vy] = moving ? [hand.vx, hand.vy] : [0, 0];
    const target = aimedAt(spots, center, x + vx * 0.12, y + vy * 0.12);
    const meant = Math.hypot(x, y) > 70 || Math.hypot(vx, vy) > 420;
    if (event.type === "pointerup" && target !== null && meant && open) vote(target);
    else {
      setHeld(false);
      setAim(null);
      body.current?.moveTo(pose, REST);
    }
  };

  const onMedia = (naturalWidth: number, naturalHeight: number) => {
    if (naturalWidth > 0 && naturalHeight > 0) setRatio(naturalWidth / naturalHeight);
  };
  const onVideoReady = (event: SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    video.playbackRate = computeVideoPlaybackRate(video.duration, room.config.roundDurationMs);
    onMedia(video.videoWidth, video.videoHeight);
  };

  const guessed = players[guessedIndex];
  const isVideo = round.item.kind === "video";
  let hint = isVideo ? "¿De quién es este vídeo?" : "¿De quién es esta foto?";
  if (guessed !== undefined) {
    hint = guessed.id === myId ? "Dices que es tuya" : `Dices que es de ${guessed.name}`;
  } else if (timeUp) hint = "¡Tiempo!";
  else if (round.isOwner) hint = "Es tuya. Disimula y vota a quien quieras";
  else if (round.index === 0) hint = "Lánzala a su dueño o toca un nombre";

  const mine = reveal?.guesses.find((g) => g.playerId === myId);
  let outcome = "No has votado";
  if (reveal?.ownerId === myId) outcome = `Te llevas ${OWNER_BONUS} puntos por ponerla`;
  else if (mine?.correct) outcome = `Has acertado: ${mine.points} puntos`;
  else if (mine !== undefined) outcome = "Esta vez no";

  return (
    <main ref={tableRef} className={`table ${revealed ? "table-revealed" : ""}`}>
      <div ref={barRef} className="round-bar">
        <h1>
          {isVideo ? "Vídeo" : "Foto"} {round.index + 1} de {round.total}
        </h1>
        {!revealed && (
          <>
            <p role="timer">
              <span className="sr-only">Quedan </span>
              {remaining}
              <span className="sr-only"> segundos</span>
            </p>
            <span className="round-time" aria-hidden="true">
              <i style={{ animationDuration: `${timeLeft}ms` }} />
            </span>
          </>
        )}
      </div>

      {width > 0 && (
        <>
          {players.map((p, i) => {
            const spot = spots[i];
            const chosen = p.id === guessedId;
            return (
              <button
                key={p.id}
                type="button"
                className={`seat ${aim === i ? "seat-aimed" : ""} ${chosen ? "seat-chosen" : guessedId !== null ? "seat-passed" : ""}`}
                style={{ left: spot?.x, top: spot?.y, width: spot?.width, height: spot?.height }}
                disabled={!open}
                aria-pressed={chosen}
                onClick={() => vote(i)}
              >
                <FitName name={p.id === myId ? "Mía" : p.name} />
              </button>
            );
          })}
          <p
            className="hint"
            style={{
              left: hole.x + hintInset,
              width: hole.width - hintInset * 2,
              top:
                center.y + (guessed === undefined ? photoHeight / 2 + 14 + photoWidth * 0.02 : -11),
            }}
            aria-live="polite"
          >
            {hint}
          </p>
          <Print
            width={photoWidth}
            height={photoHeight}
            pose={pose}
            from={{ x: center.x, y: -photoHeight, r: -25 }}
            spring={spring}
            bodyRef={body}
            className={`print-live ${held ? "print-held" : ""}`}
          >
            {/* El lienzo que se agarra; los nombres hacen lo mismo con teclado. */}
            <div
              className="print-grip"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={release}
              onPointerCancel={release}
            />
            {broken ? (
              <p className="print-broken">No se ha podido abrir el archivo</p>
            ) : round.item.kind === "video" ? (
              <video
                src={round.item.url}
                muted
                loop
                autoPlay
                playsInline
                onLoadedMetadata={onVideoReady}
                onError={() => setBroken(true)}
              />
            ) : (
              <img
                src={round.item.url}
                alt="¿De quién es?"
                draggable={false}
                onLoad={(event) =>
                  onMedia(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
                }
                onError={() => setBroken(true)}
              />
            )}
          </Print>
        </>
      )}

      {reveal !== null && (
        <section ref={verdictRef} className="sheet verdict" aria-live="polite">
          <h2>{reveal.ownerId === myId ? "¡Era tuya!" : `¡Era de ${reveal.ownerName}!`}</h2>
          <p>{outcome}</p>
          <Votes reveal={reveal} noun={isVideo ? "vídeo" : "foto"} players={players} myId={myId} />
        </section>
      )}
    </main>
  );
}

/** Qué ha votado cada uno, lo que suma en esta ronda y cómo va la partida. */
function Votes({
  reveal,
  noun,
  players,
  myId,
}: {
  reveal: RoundRevealPayload;
  noun: string;
  players: Player[];
  myId: string;
}) {
  const nameOf = (id: string) => {
    if (id === myId) return "Tú";
    return players.find((p) => p.id === id)?.name ?? "Alguien que ya no está";
  };
  const totals = new Map(reveal.scores.map((s) => [s.playerId, s.score]));
  const totalOf = (p: Player) => totals.get(p.id) ?? p.score;
  const ranked = [...players].sort((a, b) => totalOf(b) - totalOf(a));
  return (
    <table className={`scores ${players.length > 6 ? "scores-tight" : ""}`}>
      <thead>
        <tr>
          <th scope="col">Quién</th>
          <th scope="col">Dijo</th>
          <th className="number" scope="col">
            Gana
          </th>
          <th className="number" scope="col">
            Total
          </th>
        </tr>
      </thead>
      <tbody>
        {ranked.map((p) => {
          const guess = reveal.guesses.find((g) => g.playerId === p.id);
          const isOwner = p.id === reveal.ownerId;
          const points = (guess?.points ?? 0) + (isOwner && p.connected ? OWNER_BONUS : 0);
          // El voto del dueño a sí mismo no es un acierto.
          const own = isOwner && (guess === undefined || guess.correct);
          return (
            <tr key={p.id}>
              <th scope="row">
                <FitName name={nameOf(p.id)} lines={1} />
              </th>
              {own || guess === undefined ? (
                <td className="soft">
                  {own ? `${p.id === myId ? "Tu" : "Su"} ${noun}` : "No votó"}
                </td>
              ) : (
                <td>
                  {guess.correct ? (
                    <span className="hit">
                      <CheckIcon />
                      <span className="sr-only">Acierto: </span>
                      <FitName name={nameOf(guess.guessedPlayerId)} lines={1} />
                    </span>
                  ) : (
                    <FitName name={nameOf(guess.guessedPlayerId)} lines={1} />
                  )}
                </td>
              )}
              <td className={`number ${points > 0 ? "" : "soft"}`}>
                {points > 0 ? `+${points}` : "0"}
              </td>
              <td className="number total">{totalOf(p)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
