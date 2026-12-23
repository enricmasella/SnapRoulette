import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";

import { poolSizeFor } from "@snaproulette/shared";
import type { GameMode, MediaItem, UploadedItem } from "@snaproulette/shared";

import { Lightbox } from "../components/Lightbox";
import { PlayerLabel } from "../components/PlayerLabel";
import { MediaFace, Print } from "../components/Print";
import { Button, Loading, Sheet } from "../components/ui";
import { openAppSettings } from "../lib/app";
import type { Pose } from "../lib/spring";
import { usePhotoPool } from "../lib/usePhotoPool";
import { useSize } from "../lib/useSize";
import type { SnapGame } from "../lib/useSnapGame";
import { useWide } from "../lib/useWide";

const ACCEPT_BY_MODE: Record<GameMode, string> = {
  photos: "image/*,image/heic,image/heif",
  videos: "video/*",
  mixed: "image/*,video/*,image/heic,image/heif",
};

const NOUN_BY_MODE: Record<GameMode, string> = {
  photos: "fotos",
  videos: "vídeos",
  mixed: "fotos o vídeos",
};

const PRINT_RATIO = 0.8;
const GAP = 12;
const TILTS = [-2.4, 1.8, 1.4, -1.7, 2.3, -1.2];

/** Lo sorteado aún no está en el servidor: se ve desde el propio dispositivo. */
function toLocalMedia(item: UploadedItem, index: number): MediaItem {
  return {
    id: `local-${index}`,
    kind: item.kind,
    url: item.data,
    ...(item.thumbData !== undefined ? { thumbUrl: item.thumbData } : {}),
  };
}

/** La cuadrícula en la que las copias salen más grandes. */
function gridFor(count: number, width: number, height: number) {
  let best = { columns: 1, printWidth: 0 };
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns);
    const cellWidth = (width - GAP * (columns + 1)) / columns;
    const cellHeight = (height - GAP * (rows + 1)) / rows;
    const printWidth = Math.min(cellWidth, cellHeight * PRINT_RATIO, 250);
    if (printWidth > best.printWidth) best = { columns, printWidth };
  }
  return best;
}

export function PoolReviewScreen({ game }: { game: SnapGame }) {
  const { room, pool, myId, acceptPool } = game;
  const [enlarged, setEnlarged] = useState<MediaItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [table, tableRef] = useSize();
  const wide = useWide();
  const fileInput = useRef<HTMLInputElement>(null);

  const mode: GameMode = room?.config.mode ?? "mixed";
  const total = room?.players.length ?? 0;
  const required = room === null ? 0 : (room.poolSize ?? poolSizeFor(room.config.rounds, total));
  const photoPool = usePhotoPool({ size: required, mode, players: total });
  const { status, items, reach, access, fromLibrary } = photoPool;
  const iAmReady = room?.players.some((p) => p.id === myId && p.poolReady) ?? false;

  // El jugador ya ha aceptado al subirlo: aquí solo se confirma al servidor. Tras
  // un corte, `pool` llega otra vez y la confirmación se repite.
  useEffect(() => {
    if (pool === null) return;
    setSubmitting(false);
    acceptPool();
  }, [pool, acceptPool]);

  // Si la subida falla se vuelve a las fotos preparadas, para poder reintentarlo.
  useEffect(() => {
    if (game.errorId > 0) setSubmitting(false);
  }, [game.errorId]);

  /** Cada sorteo es una mano nueva: las copias entran otra vez en la mesa. */
  const hand = useRef({ items, number: 0 });
  if (hand.current.items !== items) {
    hand.current = { items, number: hand.current.number + 1 };
  }
  const local = useMemo(() => items.map(toLocalMedia), [items]);

  if (room === null) return null;

  const noun = NOUN_BY_MODE[mode];
  const pending = room.players.filter((p) => !p.poolReady);
  const isHost = room.hostId === myId;
  const canSkip = total - pending.length >= 2 && (isHost || room.anyoneCanStart === true);
  const uploading = submitting || (pool !== null && !iAmReady);
  const handedIn = uploading || iAmReady;
  const busy = status === "granting" || status === "building";
  const prints = local.length > 0 ? local : handedIn ? (pool ?? []) : [];
  const sent = iAmReady ? prints.length : (game.uploadProgress?.sent ?? 0);

  const pickFiles = () => fileInput.current?.click();
  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    photoPool.addFiles(files);
  };
  const accept = () => {
    if (status !== "ready" || submitting || !game.connected) return;
    setSubmitting(true);
    game.uploadPool(items);
  };

  const { width, height } = table;
  const count = Math.max(1, prints.length === 0 ? required : prints.length);
  const { columns, printWidth } = gridFor(count, width, height);
  const printHeight = printWidth / PRINT_RATIO;
  const rows = Math.ceil(count / columns);
  const spot = (index: number): Pose => {
    const row = Math.floor(index / columns);
    const inRow = Math.min(columns, count - row * columns);
    const stepX = Math.min(width / columns, printWidth + GAP * 3);
    const stepY = Math.min(height / rows, printHeight + GAP * 2);
    return {
      x: width / 2 + ((index % columns) - (inRow - 1) / 2) * stepX,
      y: height / 2 + (row - (rows - 1) / 2) * stepY,
      r: TILTS[index % TILTS.length] ?? 0,
    };
  };
  /** Ya subida: detrás de la hoja, asomando por arriba, o en abanico si la hoja está al lado. */
  const tucked = (index: number): Pose => {
    const spread = (index - (count - 1) / 2) / Math.max(1, count - 1);
    const scale = Math.min(1.25, (height * 0.62) / printHeight, (width * 0.5) / printWidth);
    return {
      x: width / 2 + spread * width * 0.44,
      y: (wide ? height / 2 : height - printHeight * scale * 0.3) + Math.abs(spread) * 20,
      r: spread * 20,
      scale,
    };
  };

  let title = `Pon ${required} ${noun}`;
  if (handedIn) title = iAmReady ? "¡Ya están dentro!" : "Metiéndolas en el sobre";
  else if (status === "granting") title = "Dale a permitir";
  else if (status === "building") title = "Barajando tus fotos";
  else if (status === "ready") title = "Te han tocado estas";

  return (
    <main className="screen pool">
      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT_BY_MODE[mode]}
        multiple
        hidden
        onChange={onFiles}
      />
      <h1>{title}</h1>

      <div ref={tableRef} className="pool-table">
        {width > 0 &&
          (prints.length > 0
            ? prints.map((item, i) => {
                const away = i < sent && handedIn;
                const leaving = busy && !handedIn;
                const pose = away
                  ? tucked(i)
                  : leaving
                    ? { ...spot(i), x: -printWidth * 1.5, r: -40 }
                    : spot(i);
                return (
                  <Print
                    key={`${hand.current.number}-${item.id}`}
                    width={printWidth}
                    height={printHeight}
                    from={{ x: width + printWidth, y: height * 0.9, r: 50 }}
                    delay={i * 70}
                    pose={pose}
                  >
                    <MediaFace item={item} />
                    {!handedIn && (
                      <button
                        type="button"
                        className="print-open"
                        aria-label={`Ampliar la ${i + 1}`}
                        onClick={() => setEnlarged(item)}
                      />
                    )}
                  </Print>
                );
              })
            : Array.from({ length: count }, (_, i) => (
                // Copias boca abajo: todavía no se sabe qué va a salir.
                <Print
                  // biome-ignore lint/suspicious/noArrayIndexKey: son todas iguales
                  key={`blank-${i}`}
                  width={printWidth}
                  height={printHeight}
                  className={`print-blank ${busy ? "print-shuffling" : ""}`}
                  from={{ x: width / 2, y: -printHeight * 1.5, r: 0 }}
                  delay={i * 50}
                  pose={busy ? { x: width / 2, y: height / 2, r: (i - count / 2) * 4 } : spot(i)}
                />
              )))}
      </div>

      {handedIn ? (
        <Sheet>
          {uploading ? (
            <Loading>
              {game.uploadProgress === null
                ? "Un segundo"
                : `${game.uploadProgress.sent} de ${game.uploadProgress.total}`}
            </Loading>
          ) : (
            <>
              <p className="lead">
                {pending.length === 1
                  ? "Solo falta una persona."
                  : `Faltan ${pending.length} por poner las suyas.`}
              </p>
              <ul className="labels">
                {pending.map((p) => (
                  <PlayerLabel
                    key={p.id}
                    player={p}
                    isMe={false}
                    onKick={isHost ? () => game.kickPlayer(p.id) : undefined}
                  />
                ))}
              </ul>
              {canSkip && (
                <>
                  <Button onClick={game.startWithoutPending} disabled={!game.connected}>
                    Empezar sin ellos
                  </Button>
                  <p className="note">Podrán votar, pero sus fotos no saldrán.</p>
                </>
              )}
            </>
          )}
        </Sheet>
      ) : (
        <footer>
          {photoPool.message !== null && (
            <p role="alert" className="warning">
              {photoPool.message}
            </p>
          )}
          {status === "ready" ? (
            <>
              {access === "some" && (
                <p className="note">Solo salen las que has marcado. Con todas hay más sorpresa.</p>
              )}
              <div className="row">
                <Button onClick={accept} disabled={!game.connected}>
                  Me valen
                </Button>
                {photoPool.canReroll && (
                  <Button look="plain" onClick={photoPool.reroll}>
                    Dame otras
                  </Button>
                )}
              </div>
              {access === "some" ? (
                <Button look="quiet" onClick={photoPool.grantAccess}>
                  Ampliar el permiso
                </Button>
              ) : reach !== "gallery" ? (
                <Button look="quiet" onClick={fromLibrary ? photoPool.changeFolder : pickFiles}>
                  {fromLibrary ? "Usar otra carpeta" : "Añadir más"}
                </Button>
              ) : null}
            </>
          ) : busy ? null : reach === "picked" ? (
            <>
              <Button onClick={pickFiles}>
                {status === "partial" ? "Añadir más" : "Elegir de la galería"}
              </Button>
              <p className="note">Marca {required} o más. Cuantas más marques, más sorpresa.</p>
            </>
          ) : (
            <>
              <Button
                onClick={
                  access === "blocked"
                    ? openAppSettings
                    : status === "partial" && fromLibrary && reach === "folder"
                      ? photoPool.changeFolder
                      : photoPool.grantAccess
                }
              >
                {access === "blocked" ? "Abrir ajustes" : "Usar mis fotos"}
              </Button>
              <Button look="plain" onClick={pickFiles}>
                Las elijo yo
              </Button>
              {access === "blocked" ? (
                <p className="note">
                  En Permisos, abre Fotos y vídeos y marca «Permitir todo». Después, vuelve aquí.
                </p>
              ) : reach === "folder" ? (
                <p className="note">
                  Selecciona la carpeta de la cámara (en Android, DCIM) y acepta el permiso. El
                  juego elegirá al azar.
                </p>
              ) : (
                <p className="note">Permite todas y el juego saca unas cuantas al azar.</p>
              )}
            </>
          )}
          {status !== "ready" && !busy && (
            <p className="note">Se suben sin la ubicación y se borran al cerrar la sala.</p>
          )}
        </footer>
      )}

      {enlarged !== null && <Lightbox item={enlarged} onClose={() => setEnlarged(null)} />}
    </main>
  );
}
