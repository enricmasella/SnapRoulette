import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent } from "react";

import { poolSizeFor } from "@snaproulette/shared";
import type { GameMode, MediaItem, UploadedItem } from "@snaproulette/shared";

import { KickButton } from "../components/KickButton";
import { Lightbox } from "../components/Lightbox";
import { MediaTile } from "../components/MediaTile";
import { Avatar, Button, Logo, Spinner } from "../components/ui";
import { fileToUploadedItem } from "../lib/media";
import { usePhotoPool } from "../lib/usePhotoPool";
import type { SnapGame } from "../lib/useSnapGame";

const ACCEPT_BY_MODE: Record<GameMode, string> = {
  photos: "image/*,image/heic,image/heif",
  videos: "video/*",
  mixed: "image/*,video/*,image/heic,image/heif",
};

/** Archivo convertido y aún no subido: se ve en la rejilla local. */
interface PreviewItem {
  id: string;
  kind: UploadedItem["kind"];
  url: string;
  thumbUrl?: string;
}

function toPreviewItem(item: UploadedItem, file: File | undefined, index: number): PreviewItem {
  return {
    id: file === undefined ? `preview-${index}` : `${index}-${file.name}-${file.size}`,
    kind: item.kind,
    url: item.data,
    ...(item.thumbData !== undefined ? { thumbUrl: item.thumbData } : {}),
  };
}

function toMediaItem(item: PreviewItem): MediaItem {
  return {
    id: item.id,
    kind: item.kind,
    url: item.url,
    ...(item.thumbUrl !== undefined ? { thumbUrl: item.thumbUrl } : {}),
  };
}

function toUploadedItem(item: PreviewItem): UploadedItem {
  return {
    kind: item.kind,
    data: item.url,
    ...(item.thumbUrl !== undefined ? { thumbData: item.thumbUrl } : {}),
  };
}

export function PoolReviewScreen({ game }: { game: SnapGame }) {
  const { room, pool, myId } = game;
  const [lightboxItem, setLightboxItem] = useState<MediaItem | null>(null);
  const [preview, setPreview] = useState<PreviewItem[] | null>(null);
  const [converting, setConverting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  /** Ya hay un pool subido, pero el jugador quiere preparar otro. */
  const [changing, setChanging] = useState(false);

  const mode: GameMode = room?.config.mode ?? "mixed";
  const required =
    room === null ? 0 : (room.poolSize ?? poolSizeFor(room.config.rounds, room.players.length));
  const photoPool = usePhotoPool({ size: required, accept: ACCEPT_BY_MODE[mode], mode });
  const { status, selected, discard } = photoPool;

  const previewMedia = useMemo(() => (preview ?? []).map((item) => toMediaItem(item)), [preview]);

  useEffect(() => {
    if (status !== "ready" && status !== "partial") {
      setPreview(null);
      setConverting(false);
      return;
    }
    let cancelled = false;
    setConverting(true);
    // De una en una: doce fotos de móvil descomprimidas a la vez agotan la memoria.
    const convert = async (): Promise<void> => {
      const items: PreviewItem[] = [];
      for (const [index, file] of selected.entries()) {
        try {
          items.push(toPreviewItem(await fileToUploadedItem(file), file, index));
        } catch {
          if (!cancelled) discard(file, `No se pudo abrir ${file.name}, así que no entra.`);
          return;
        }
        if (cancelled) return;
      }
      setPreview(items);
      setConverting(false);
    };
    void convert();
    return () => {
      cancelled = true;
    };
  }, [status, selected, discard]);

  useEffect(() => {
    if (pool === null) return;
    setSubmitting(false);
    setChanging(false);
  }, [pool]);

  // Si la subida falla (ACK con error o timeout), el hook emite errorId y la
  // pantalla vuelve al preview en vez de quedarse en "Subiendo tu pool…".
  useEffect(() => {
    if (game.errorId === 0) return;
    setSubmitting(false);
  }, [game.errorId]);

  if (room === null) return null;

  const ready = room.players.filter((p) => p.poolReady).length;
  const total = room.players.length;
  const iAmReady = room.players.some((p) => p.id === myId && p.poolReady);
  const modeNoun =
    room.config.mode === "photos"
      ? "fotos"
      : room.config.mode === "videos"
        ? "vídeos"
        : "fotos o vídeos";
  const busyCopy =
    status === "granting"
      ? "Elige una carpeta…"
      : status === "reading"
        ? "Cargando tus fotos…"
        : "Preparando tu pool…";
  const missing = Math.max(0, required - photoPool.allFiles.length);
  const hasSpare = photoPool.allFiles.length > required;
  const uploaded = pool !== null && !changing && !submitting;
  const pending = room.players.filter((p) => !p.poolReady);
  const isHost = room.hostId === myId;
  const canSkip = ready >= 2 && (isHost || room.anyoneCanStart === true);

  const onFallbackFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    photoPool.ingest(files);
  };

  const enterWithPool = () => {
    if (preview === null || preview.length < required || submitting || converting) return;
    setSubmitting(true);
    game.uploadPool(preview.map(toUploadedItem));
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
        ref={photoPool.fallbackRef}
        type="file"
        accept={ACCEPT_BY_MODE[mode]}
        multiple
        hidden
        onChange={onFallbackFiles}
      />

      <section>
        <h2 className="font-display text-lg font-semibold">Tu pool</h2>
        <p className="text-sm text-muted">
          {uploaded || submitting
            ? "Estas podrán caer en las rondas."
            : status === "partial"
              ? `Llevas ${photoPool.allFiles.length} de ${required} ${modeNoun}.`
              : preview !== null
                ? `Tu pool de ${required} ${modeNoun}. Todavía no se ha subido nada: cuando te gusten, entra con ellas.`
                : `Elige al menos ${required} ${modeNoun} de tu galería.`}
        </p>
      </section>

      {submitting ? (
        <section className="flex flex-col items-center gap-3 py-10">
          <Spinner />
          <p className="text-sm text-muted">
            {game.uploadProgress === null
              ? "Subiendo tu pool…"
              : `Subiendo ${game.uploadProgress.sent} de ${game.uploadProgress.total}…`}
          </p>
        </section>
      ) : !uploaded ? (
        status === "granting" || status === "reading" || (converting && preview === null) ? (
          <section className="flex flex-col items-center gap-3 py-10">
            <Spinner />
            <p className="text-sm text-muted">{busyCopy}</p>
          </section>
        ) : preview !== null ? (
          <>
            <div className="grid grid-cols-2 gap-2" aria-label="Tu pool">
              {previewMedia.map((item, index) => (
                <div key={item.id} className="relative">
                  <MediaTile item={item} onClick={() => setLightboxItem(item)} />
                  {hasSpare && (
                    <button
                      type="button"
                      aria-label="Cambiar esta foto"
                      disabled={converting}
                      onClick={() => photoPool.rerollOne(index)}
                      className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-ink shadow disabled:opacity-40"
                    >
                      🎲
                    </button>
                  )}
                </div>
              ))}
            </div>

            <section className="mt-auto flex flex-col gap-2 pb-2">
              {photoPool.notice !== null && (
                <p className="text-center text-sm text-danger">{photoPool.notice}</p>
              )}
              {missing > 0 ? (
                <Button onClick={photoPool.openFilesPicker} disabled={converting}>
                  {missing === 1 ? "Añadir 1 más" : `Añadir ${missing} más`}
                </Button>
              ) : (
                <Button onClick={enterWithPool} disabled={converting || !game.connected}>
                  Entrar con estas
                </Button>
              )}
              <div className="flex gap-2">
                {hasSpare && (
                  <Button
                    variant="ghost"
                    className="flex-1 !px-3"
                    onClick={photoPool.rerollAll}
                    disabled={converting}
                  >
                    🎲 Otras
                  </Button>
                )}
                {missing === 0 && (
                  <Button
                    variant="ghost"
                    className="flex-1 !px-3"
                    onClick={photoPool.openFilesPicker}
                    disabled={converting}
                  >
                    Añadir más
                  </Button>
                )}
                <Button
                  variant="ghost"
                  className="flex-1 !px-3"
                  onClick={photoPool.reset}
                  disabled={converting}
                >
                  Vaciar
                </Button>
              </div>
            </section>
          </>
        ) : (
          <section className="flex flex-col items-center gap-4 py-8">
            <div className="flex w-full flex-col gap-3">
              <Button onClick={photoPool.openFilesPicker} className="w-full">
                📸 Elegir de la galería
              </Button>
              <Button variant="ghost" onClick={photoPool.openFolderPicker} className="w-full">
                📁 O elegir una carpeta
              </Button>
            </div>
            <p className="text-center text-xs text-muted">
              Si eliges más de {required}, sortearemos cuáles entran. Las fotos se reducen y se les
              quita la ubicación antes de subirlas.
            </p>
            {photoPool.error !== null && (
              <p className="text-center text-sm text-danger">{photoPool.error}</p>
            )}
            {photoPool.notice !== null && (
              <p className="text-center text-sm text-danger">{photoPool.notice}</p>
            )}
          </section>
        )
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2" aria-label="Tu pool">
            {pool.map((item) => (
              <MediaTile key={item.id} item={item} onClick={() => setLightboxItem(item)} />
            ))}
          </div>

          <section className="mt-auto flex flex-col gap-2 pb-2">
            {iAmReady ? (
              <>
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
              </>
            ) : (
              <>
                <div className="flex gap-2">
                  <Button variant="ghost" className="flex-1" onClick={() => setChanging(true)}>
                    Cambiar
                  </Button>
                  <Button className="flex-1" onClick={game.acceptPool}>
                    Aceptar pool
                  </Button>
                </div>
                <p className="text-center text-xs text-muted">
                  Cuando aceptes ya no podrás cambiarlas.
                </p>
              </>
            )}
          </section>
        </>
      )}

      {lightboxItem !== null && (
        <Lightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
      )}
    </main>
  );
}
