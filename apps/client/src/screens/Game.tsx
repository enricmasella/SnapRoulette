import { useEffect, useRef, useState } from "react";
import type { PointerEvent, SyntheticEvent } from "react";

import { OWNER_BONUS, computeVideoPlaybackRate } from "@snaproulette/shared";
import type { Player, RoundRevealPayload } from "@snaproulette/shared";

import { Print } from "../components/Print";
import { type Body, HELD, type Pose, REST } from "../lib/spring";
import { useNow } from "../lib/useNow";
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
const RESTING_TILT = -2.5;

/** Reparte los nombres por los bordes de arriba y de abajo: vale de 2 a 10. */
function seats(count: number, width: number, height: number): { spots: Spot[]; rows: number[] } {
  const spots: Spot[] = [];
  const top = Math.ceil(count / 2);
  const rows = [top, count - top].map((side, edge) => {
    const lines = Math.ceil(side / PER_ROW);
    const perLine = Math.ceil(side / Math.max(1, lines));
    for (let i = 0; i < side; i += 1) {
      const line = Math.floor(i / perLine);
      const inLine = Math.min(perLine, side - line * perLine);
      const fromTop = ROW_HEIGHT * (line + 0.5) + 14;
      spots.push({
        x: (width * ((i % perLine) + 0.5)) / inLine,
        y: edge === 0 ? fromTop : height - ROW_HEIGHT * (lines - 1 - line + 0.5) - 14,
        room: width / inLine - 6,
      });
    }
    return lines * ROW_HEIGHT + 14;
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

  if (room === null || myId === null) return null;

  const { players } = room;
  const { width, height } = table;
  const { spots, rows } = seats(players.length, width, height);
  const remaining = Math.max(0, Math.ceil((round.targetTs - now) / 1000));
  const timeUp = now >= round.targetTs;
  const open = !timeUp && !revealed && guessedId === null;

  // La foto ocupa el hueco entre los nombres sin deformarse, con sitio para la pista.
  const [topRows = 0, bottomRows = 0] = rows;
  const free = Math.max(120, height - topRows - bottomRows - 64);
  const maxWidth = Math.min(width * 0.68, 460);
  const photoWidth = Math.min(maxWidth, free * ratio);
  const photoHeight = photoWidth / ratio;
  const center = { x: width / 2, y: topRows + 10 + free / 2 };

  const guessedIndex = players.findIndex((p) => p.id === guessedId);
  const guessedSpot = spots[guessedIndex];
  let pose: Pose = { ...center, r: RESTING_TILT };
  let spring = REST;
  if (revealed) {
    const area = Math.max(110, height - verdict.height - 16);
    const scale = Math.min(1, (area - 30) / photoHeight);
    pose = { x: width / 2, y: area / 2 + 6, r: 2, scale };
  } else if (guessedSpot !== undefined) {
    // Se queda junto al nombre, sin taparlo.
    const inward = guessedSpot.y < height / 2 ? 1 : -1;
    const scale = Math.min(0.4, 96 / photoHeight);
    pose = {
      x: guessedSpot.x + (guessedSpot.x < width / 2 ? 14 : -14),
      y: guessedSpot.y + inward * (30 + (photoHeight * scale) / 2),
      r: guessedIndex % 2 === 0 ? 14 : -11,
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
    const swing = hand.vx * 0.018 * (hand.offsetY > 0 ? -1 : 1);
    body.current?.moveTo({ x, y, r: Math.max(-24, Math.min(24, swing)), lift: 1 }, HELD);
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
  let hint = `Foto ${round.index + 1} de ${round.total}`;
  if (guessed !== undefined) {
    hint = guessed.id === myId ? "Dices que es tuya" : `Dices que es de ${guessed.name}`;
  } else if (timeUp) hint = "Se acabó el tiempo";
  else if (round.isOwner) hint = "Es tuya: vota por ti, o despista";
  else if (round.index === 0) hint = "Lánzala a su dueño o toca un nombre";

  return (
    <main ref={tableRef} className={`table ${revealed ? "table-revealed" : ""}`}>
      <p className="countdown" role="timer">
        <span className="sr-only">Quedan </span>
        {remaining}
      </p>

      {width > 0 && (
        <>
          {players.map((p, i) => {
            const spot = spots[i];
            const chosen = p.id === guessedId;
            const label = p.id === myId ? "Mía" : p.name;
            // Un nombre cortado no se puede votar con seguridad: mejor en dos líneas.
            const long = label.length * 12.5 + 20 > (spot?.room ?? 0);
            return (
              <button
                key={p.id}
                type="button"
                className={`seat ${long ? "seat-long" : ""} ${aim === i ? "seat-aimed" : ""} ${chosen ? "seat-chosen" : ""}`}
                style={{ left: spot?.x, top: spot?.y, maxWidth: spot?.room }}
                disabled={!open}
                aria-pressed={chosen}
                onClick={() => vote(i)}
              >
                {label}
              </button>
            );
          })}
          <p className="hint" style={{ top: center.y + photoHeight / 2 + 20 }} aria-live="polite">
            {hint}
          </p>
          <Print
            width={photoWidth}
            height={photoHeight}
            pose={pose}
            from={{ x: width / 2, y: -photoHeight, r: -30 }}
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
              <p className="print-broken">Esta no se ha podido abrir</p>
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
        <section ref={verdictRef} className="verdict" aria-live="polite">
          <h2>{reveal.ownerId === myId ? "Era tuya" : `Era de ${reveal.ownerName}`}</h2>
          <Verdicts reveal={reveal} players={players} myId={myId} />
        </section>
      )}
    </main>
  );
}

function Verdicts({
  reveal,
  players,
  myId,
}: {
  reveal: RoundRevealPayload;
  players: Player[];
  myId: string;
}) {
  const nameOf = (id: string) => {
    if (id === myId) return "tú";
    return players.find((p) => p.id === id)?.name ?? "alguien que ya no está";
  };
  return (
    <ul className={players.length > 6 ? "verdicts-tight" : ""}>
      {players.map((p) => {
        const guess = reveal.guesses.find((g) => g.playerId === p.id);
        const isOwner = p.id === reveal.ownerId;
        const points = (guess?.points ?? 0) + (isOwner && p.connected ? OWNER_BONUS : 0);
        let said = "no votó";
        if (isOwner) said = guess === undefined || guess.correct ? "su foto" : "quiso despistar";
        else if (guess?.correct) said = "lo sabía";
        else if (guess?.guessedPlayerId === p.id) said = "dijo que suya";
        else if (guess !== undefined) said = `dijo ${nameOf(guess.guessedPlayerId)}`;
        return (
          <li key={p.id} className={points > 0 ? "" : "verdict-miss"}>
            <b>{p.id === myId ? "Tú" : p.name}</b>
            <span>{said}</span>
            <i>{points > 0 ? `+${points}` : ""}</i>
          </li>
        );
      })}
    </ul>
  );
}
