import { useEffect, useRef, useState } from "react";
import type { PointerEvent, SyntheticEvent } from "react";

import { OWNER_BONUS, computeVideoPlaybackRate } from "@snaproulette/shared";
import type { Player, RoundRevealPayload } from "@snaproulette/shared";

import { Print } from "../components/Print";
import { CheckIcon } from "../components/ui";
import { type Body, HELD, type Pose, REST } from "../lib/spring";
import { useNow } from "../lib/useNow";
import { useRevealTable } from "../lib/useRevealTable";
import { useSize } from "../lib/useSize";
import type { CurrentRound, SnapGame } from "../lib/useSnapGame";

interface GameScreenProps {
  game: SnapGame;
  round: CurrentRound;
}

interface Spot {
  x: number;
  y: number;
  /** Ancho disponible para el nombre. */
  room: number;
}

const ROW_HEIGHT = 50;
const PER_ROW = 3;
const THROW_SPRING = { stiffness: 90, damping: 15 };
const MAX_SEAT_WIDTH = 190;

/** Reparte los nombres por los bordes de arriba y de abajo: vale de 2 a 10. */
function seats(
  count: number,
  width: number,
  height: number,
  start: number,
): { spots: Spot[]; rows: number[] } {
  const spots: Spot[] = [];
  const top = Math.ceil(count / 2);
  const rows = [top, count - top].map((side, edge) => {
    const lines = Math.ceil(side / PER_ROW);
    const perLine = Math.ceil(side / Math.max(1, lines));
    const column = Math.min((width - 20) / perLine, MAX_SEAT_WIDTH);
    for (let i = 0; i < side; i += 1) {
      const line = Math.floor(i / perLine);
      const inLine = Math.min(perLine, side - line * perLine);
      const fromTop = ROW_HEIGHT * (line + 0.5);
      spots.push({
        x: width / 2 + ((i % perLine) - (inLine - 1) / 2) * column,
        y: edge === 0 ? start + fromTop : height - ROW_HEIGHT * (lines - 1 - line + 0.5) - 14,
        room: column - 8,
      });
    }
    return lines * ROW_HEIGHT + (edge === 0 ? start : 14);
  });
  return { spots, rows };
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

  if (room === null || myId === null) return null;

  const { players } = room;
  const { width, height } = table;
  const { spots, rows } = seats(players.length, width, height, bar.height + 10);
  const remaining = Math.max(0, Math.ceil((round.targetTs - now) / 1000));
  const timeUp = now >= round.targetTs;
  const open = !timeUp && !revealed && guessedId === null;

  // La foto ocupa el hueco entre los nombres sin deformarse, con sitio para la pista.
  const [topRows = 0, bottomRows = 0] = rows;
  const free = Math.max(120, height - topRows - bottomRows - 64);
  const maxWidth = Math.min(width * 0.84, 520);
  const photoWidth = Math.min(maxWidth, free * ratio);
  const photoHeight = photoWidth / ratio;
  const center = { x: width / 2, y: topRows + 10 + free / 2 };

  const guessedIndex = players.findIndex((p) => p.id === guessedId);
  const guessedSpot = spots[guessedIndex];
  let pose: Pose = { ...center, r: -2 };
  let spring = REST;
  if (revealed) {
    const area = Math.max(110, height - verdict.height - bar.height);
    const scale = Math.min(1, (area - 28) / photoHeight);
    pose = { x: width / 2, y: bar.height + area / 2, r: 2, scale };
  } else if (guessedSpot !== undefined) {
    // Se queda junto al nombre, sin taparlo.
    const inward = guessedSpot.y < height / 2 ? 1 : -1;
    const scale = Math.min(0.4, 96 / photoHeight);
    pose = {
      x: guessedSpot.x + (guessedSpot.x < width / 2 ? 14 : -14),
      y: guessedSpot.y + inward * (30 + (photoHeight * scale) / 2),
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
        <p>
          {isVideo ? "Vídeo" : "Foto"} {round.index + 1} de {round.total}
        </p>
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
            const label = p.id === myId ? "Mía" : p.name;
            // Un nombre cortado no se puede votar con seguridad: mejor en dos líneas.
            const long = label.length * 11 + 24 > (spot?.room ?? 0);
            return (
              <button
                key={p.id}
                type="button"
                className={`seat ${long ? "seat-long" : ""} ${aim === i ? "seat-aimed" : ""} ${chosen ? "seat-chosen" : guessedId !== null ? "seat-passed" : ""}`}
                style={{ left: spot?.x, top: spot?.y, width: spot?.room }}
                disabled={!open}
                aria-pressed={chosen}
                onClick={() => vote(i)}
              >
                {label}
              </button>
            );
          })}
          <p
            className="hint"
            style={{ top: center.y + (guessed === undefined ? photoHeight / 2 + 14 : -11) }}
            aria-live="polite"
          >
            {hint}
          </p>
          <Print
            width={photoWidth}
            height={photoHeight}
            pose={pose}
            from={{ x: width / 2, y: -photoHeight, r: -25 }}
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
              <th scope="row">{nameOf(p.id)}</th>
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
                      <span>{nameOf(guess.guessedPlayerId)}</span>
                    </span>
                  ) : (
                    nameOf(guess.guessedPlayerId)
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
