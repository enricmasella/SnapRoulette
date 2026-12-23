import { useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode, Ref } from "react";

import type { MediaItem } from "@snaproulette/shared";

import { Body, type Pose, type Spring, forget } from "../lib/spring";

interface PrintProps {
  width: number;
  height: number;
  /** Dónde descansa sobre la mesa; al cambiar, va hasta allí. */
  pose: Pose;
  /** De dónde sale al aparecer. */
  from?: Pose;
  /** Espera antes del primer movimiento, para repartirlas de una en una. */
  delay?: number;
  spring?: Spring;
  bodyRef?: Ref<Body>;
  className?: string;
  children?: ReactNode;
}

function assign(ref: Ref<Body> | undefined, body: Body | null): void {
  if (typeof ref === "function") ref(body);
  else if (ref !== undefined && ref !== null) ref.current = body;
}

/** Una copia en papel: marco blanco y sombra corta. Sin contenido, está del revés. */
export function Print(props: PrintProps) {
  const { width, height, pose, from, delay = 0, spring, bodyRef, className = "", children } = props;
  const element = useRef<HTMLDivElement>(null);
  const body = useRef<Body | null>(null);
  const initial = useRef({ from: from ?? pose, delay });

  useLayoutEffect(() => {
    if (element.current === null) return;
    const created = new Body(element.current, initial.current.from);
    body.current = created;
    assign(bodyRef, created);
    return () => {
      forget(created);
      body.current = null;
      assign(bodyRef, null);
    };
  }, [bodyRef]);

  const { x, y, r, scale, lift } = pose;
  useEffect(() => {
    const go = () => body.current?.moveTo({ x, y, r, scale, lift }, spring);
    const wait = initial.current.delay;
    initial.current.delay = 0;
    if (wait === 0) {
      go();
      return;
    }
    const timer = window.setTimeout(go, wait);
    return () => {
      window.clearTimeout(timer);
      initial.current.delay = wait;
    };
  }, [x, y, r, scale, lift, spring]);

  return (
    <div ref={element} className={`print ${className}`} style={{ width, height }}>
      {children}
    </div>
  );
}

/** Lo que se ve en una copia pequeña. Los vídeos enseñan su primer fotograma. */
export function MediaFace({ item }: { item: MediaItem }) {
  const src = item.thumbUrl ?? item.url;
  return (
    <>
      {item.kind === "video" && item.thumbUrl === undefined ? (
        <video src={src} muted playsInline preload="metadata" />
      ) : (
        <img src={src} alt="" draggable={false} />
      )}
      {item.kind === "video" && (
        <svg className="print-play" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 3v18l16-9z" />
        </svg>
      )}
    </>
  );
}
