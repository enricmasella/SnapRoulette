import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";

import { poolSizeFor } from "@snaproulette/shared";
import type { GameMode, MediaItem, UploadedItem } from "@snaproulette/shared";

import { KickButton } from "../components/KickButton";
import { Lightbox } from "../components/Lightbox";
import { MediaTile } from "../components/MediaTile";
import { Avatar, Button, Logo, Spinner } from "../components/ui";
import { usePhotoPool } from "../lib/usePhotoPool";
import type { SnapGame } from "../lib/useSnapGame";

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

/** Lo sorteado aún no está en el servidor: se ve desde el propio dispositivo. */
function toLocalMedia(item: UploadedItem, index: number): MediaItem {
  return {
    id: `local-${index}`,
    kind: item.kind,
    url: item.data,
    ...(item.thumbData !== undefined ? { thumbUrl: item.thumbData } : {}),
  };
}

export function PoolReviewScreen({ game }: { game: SnapGame }) {
  const { room, pool, myId, acceptPool } = game;
  const [lightboxItem, setLightboxItem] = useState<MediaItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const mode: GameMode = room?.config.mode ?? "mixed";
  const total = room?.players.length ?? 0;
  const required = room === null ? 0 : (room.poolSize ?? poolSizeFor(room.config.rounds, total));
  const photoPool = usePhotoPool({ size: required, mode, players: total });
  const { status, items, canGrantFolder, fromFolder } = photoPool;
  const iAmReady = room?.players.some((p) => p.id === myId && p.poolReady) ?? false;

  // El jugador ya ha aceptado al subirlo: aquí solo se confirma al servidor. Tras
  // un corte, `pool` llega otra vez y la confirmación se repite.
  useEffect(() => {
    if (pool === null) return;
    setSubmitting(false);
    acceptPool();
  }, [pool, acceptPool]);

  // Si la subida falla se vuelve al pool preparado, para poder reintentarlo.
  useEffect(() => {
    if (game.errorId > 0) setSubmitting(false);
  }, [game.errorId]);

  if (room === null) return null;

  const noun = NOUN_BY_MODE[mode];
  const pending = room.players.filter((p) => !p.poolReady);
  const ready = total - pending.length;
  const isHost = room.hostId === myId;
  const canSkip = ready >= 2 && (isHost || room.anyoneCanStart === true);
  const uploading = submitting || (pool !== null && !iAmReady);
  const busy = status === "granting" || status === "building";
  const shown = iAmReady ? (pool ?? []) : items.map(toLocalMedia);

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

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 px-5 py-8">
      <header className="flex items-center justify-between">
        <Logo className="text-xl" />
        <span className="rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold text-muted">
          {ready}/{total} listos
        </span>
      </header>

      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT_BY_MODE[mode]}
        multiple
        hidden
        onChange={onFiles}
      />

      <section>
        <h2 className="font-display text-lg font-semibold">Tu pool</h2>
        <p className="text-sm text-muted">
          {iAmReady || uploading
            ? "Estas podrán caer en las rondas."
            : status === "ready"
              ? "Sorteada al azar. Nadie la ve hasta que la aceptes."
              : `El juego sortea ${required} ${noun} de tu galería.`}
        </p>
      </section>

      {uploading ? (
        <section className="flex flex-col items-center gap-3 py-10">
          <Spinner />
          <p className="text-sm text-muted">
            {game.uploadProgress === null
              ? "Subiendo tu pool…"
              : `Subiendo ${game.uploadProgress.sent} de ${game.uploadProgress.total}…`}
          </p>
        </section>
      ) : busy && !iAmReady ? (
        <section className="flex flex-col items-center gap-3 py-10">
          <Spinner />
          <p className="text-sm text-muted">
            {status === "granting" ? "Esperando tu permiso…" : "Sorteando tu pool…"}
          </p>
        </section>
      ) : (
        shown.length > 0 && (
          <div className="grid grid-cols-2 gap-2" aria-label="Tu pool">
            {shown.map((item) => (
              <MediaTile key={item.id} item={item} onClick={() => setLightboxItem(item)} />
            ))}
          </div>
        )
      )}

      {iAmReady ? (
        <section className="mt-auto flex flex-col gap-2 pb-2">
          <p className="text-center text-sm font-medium text-lime">
            ✓ Pool aceptada. Faltan por terminar:
          </p>
          <ul className="flex flex-col gap-2">
            {pending.map((p) => (
              <li
                key={p.id}
                className="relative flex items-center gap-2 rounded-xl border border-line bg-surface p-2"
              >
                <Avatar emoji={p.avatar} size="sm" />
                <span className="min-w-0 truncate text-sm font-semibold">{p.name}</span>
                {!p.connected && <span className="text-xs text-muted">Desconectado</span>}
                {isHost && <KickButton name={p.name} onKick={() => game.kickPlayer(p.id)} />}
              </li>
            ))}
          </ul>
          {canSkip && (
            <>
              <Button onClick={game.startWithoutPending} disabled={!game.connected}>
                Empezar sin esperar
              </Button>
              <p className="text-center text-xs text-muted">
                Quien falte podrá votar, pero sus fotos no saldrán.
              </p>
            </>
          )}
        </section>
      ) : (
        !uploading &&
        !busy && (
          <section className={`flex flex-col gap-2 pb-2 ${status === "idle" ? "py-6" : "mt-auto"}`}>
            {photoPool.message !== null && (
              <p role="alert" className="pb-1 text-center text-sm text-danger">
                {photoPool.message}
              </p>
            )}
            {status === "ready" ? (
              <>
                <Button onClick={accept} disabled={!game.connected}>
                  Aceptar pool
                </Button>
                {photoPool.canReroll && (
                  <Button variant="ghost" onClick={photoPool.reroll}>
                    🎲 Sortear otra pool
                  </Button>
                )}
                <Button variant="ghost" onClick={fromFolder ? photoPool.changeFolder : pickFiles}>
                  {fromFolder ? "Usar otra carpeta" : "Añadir más fotos al sorteo"}
                </Button>
                <p className="text-center text-xs text-muted">
                  Cuando aceptes ya no podrás cambiarla.
                </p>
              </>
            ) : canGrantFolder ? (
              <>
                <Button
                  onClick={
                    status === "partial" && fromFolder
                      ? photoPool.changeFolder
                      : photoPool.grantAccess
                  }
                >
                  📸 Dar acceso a mis fotos
                </Button>
                <Button variant="ghost" onClick={pickFiles}>
                  Elegir a mano
                </Button>
                <p className="pt-1 text-center text-xs text-muted">
                  Elige la carpeta de tu cámara (en Android, DCIM) y acepta el permiso. La próxima
                  vez el juego intentará usarla sin volver a preguntarte por la carpeta.
                </p>
              </>
            ) : (
              <>
                <Button onClick={pickFiles}>
                  {status === "partial" ? "Añadir más" : "📸 Elegir de la galería"}
                </Button>
                <p className="pt-1 text-center text-xs text-muted">
                  Este navegador no permite dar acceso a toda la galería. Marca {required} o más:
                  cuantas más marques, más variado será el sorteo.
                </p>
              </>
            )}
            {status !== "ready" && (
              <p className="text-center text-xs text-muted">
                Las fotos se reducen y se les quita la ubicación antes de subirlas.
              </p>
            )}
          </section>
        )
      )}

      {lightboxItem !== null && (
        <Lightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
      )}
    </main>
  );
}
