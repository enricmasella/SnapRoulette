import { useEffect, useRef } from "react";

import type { MediaItem } from "@snaproulette/shared";

import { CloseIcon } from "./ui";

export function Lightbox({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current?.showModal(); // Escape y el foco los lleva el navegador
  }, []);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: con teclado se cierra con Escape o con el botón
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label="Foto ampliada"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      {item.kind === "video" ? (
        // biome-ignore lint/a11y/useMediaCaption: vídeo casero del propio jugador
        <video src={item.url} controls autoPlay playsInline />
      ) : (
        <img src={item.url} alt="" />
      )}
      <button type="button" className="icon-button" aria-label="Cerrar" onClick={onClose}>
        <CloseIcon />
      </button>
    </dialog>
  );
}
