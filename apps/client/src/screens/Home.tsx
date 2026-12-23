import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { ROUND_DURATION_MS } from "@snaproulette/shared";

import coffee from "../assets/cafe.jpg";
import rocket from "../assets/cohete.jpg";
import cat from "../assets/gato.jpg";
import { Print } from "../components/Print";
import { Button, Logo, Sheet } from "../components/ui";
import { SUGGEST_APP } from "../lib/app";
import { useSize } from "../lib/useSize";
import type { SnapGame } from "../lib/useSnapGame";
import { useWide } from "../lib/useWide";

const CODE_LENGTH = 5;

/** Código que viene en el enlace de invitación, o cadena vacía. */
function codeFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get("room") || params.get("code") || "").trim().toUpperCase().slice(0, 5);
}

/** Las copias que asoman por detrás de la hoja; con sitio al lado, se ven enteras. */
function Peeking() {
  const [{ width, height }, ref] = useSize();
  const wide = useWide();
  const printWidth = wide
    ? Math.min(width * 0.42, height * 0.56, 330)
    : Math.min(width * 0.46, height * 0.82, 260);
  const printHeight = printWidth * 1.22;
  return (
    <div ref={ref} className="peeking" aria-hidden="true">
      {width > 0 &&
        [cat, rocket, coffee].map((src, i) => (
          <Print
            key={src}
            width={printWidth}
            height={printHeight}
            from={{ x: width / 2, y: height + printHeight, r: 0 }}
            delay={i * 90}
            pose={{
              x: width / 2 + (i - 1) * Math.min(width * (wide ? 0.23 : 0.25), printWidth * 0.62),
              y: (wide ? height / 2 : height - printHeight * 0.36) + Math.abs(i - 1) * 16,
              r: (i - 1) * 11 - 2,
            }}
          >
            <img src={src} alt="" draggable={false} />
          </Print>
        ))}
    </div>
  );
}

export function HomeScreen({ game }: { game: SnapGame }) {
  const [name, setName] = useState(game.guestName);
  const [code, setCode] = useState(codeFromUrl);
  /** Quien llega por un enlace solo quiere entrar: el resto queda a un toque. */
  const [invited, setInvited] = useState(() => codeFromUrl().length >= 4);
  const [busy, setBusy] = useState<"create" | "join" | null>(null);

  const cleanName = name.trim().slice(0, 20);
  const canAct = game.connected && busy === null;
  /** Lo que falta por escribir, dicho al pulsar en vez de apagar el botón sin explicar por qué. */
  const [missing, setMissing] = useState<"name" | "code" | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const ask = (what: "name" | "code") => {
    setMissing(what);
    (what === "name" ? nameInput : codeInput).current?.focus();
  };

  useEffect(() => {
    if (game.room !== null) setBusy(null);
  }, [game.room]);

  // Si el servidor rechaza la acción (sala inexistente, límite de salas…) no
  // llega `room`, así que sin esto el botón queda en "Entrando" para siempre.
  useEffect(() => {
    if (game.errorId > 0) setBusy(null);
  }, [game.errorId]);

  const create = () => {
    if (!canAct) return;
    if (cleanName === "") return ask("name");
    game.setGuestName(cleanName);
    setBusy("create");
    game.createRoom(cleanName, { mode: "mixed", rounds: 10, roundDurationMs: ROUND_DURATION_MS });
  };

  const join = () => {
    if (!canAct) return;
    if (cleanName === "") return ask("name");
    if (code.trim().length < 4) return ask("code");
    game.setGuestName(cleanName);
    setBusy("join");
    game.joinRoom(code, cleanName);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (invited || code.trim().length >= 4) join();
    else create();
  };

  return (
    <main className="screen home">
      <Peeking />
      <Sheet>
        <form onSubmit={onSubmit}>
          <Logo />
          <p className="lead">
            {invited
              ? "Te están esperando. Mezclad vuestras fotos y adivinad de quién es cada una."
              : "Mezclad vuestras fotos y adivinad de quién es cada una."}
          </p>
          <div className="field">
            <label htmlFor="guest-name">¿Cómo te llamas?</label>
            <input
              ref={nameInput}
              id="guest-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setMissing(null);
              }}
              aria-invalid={missing === "name"}
              aria-describedby="name-missing"
              maxLength={20}
              autoComplete="nickname"
              enterKeyHint="go"
            />
            <p id="name-missing" className="missing" aria-live="polite">
              {missing === "name" && "Escribe un nombre para que te reconozcan."}
            </p>
          </div>

          {invited ? (
            <>
              <Button type="submit" disabled={!canAct}>
                {busy === "join" ? "Entrando" : `Entrar en ${code}`}
              </Button>
              <Button look="plain" onClick={() => setInvited(false)} disabled={busy !== null}>
                Prefiero crear la mía
              </Button>
            </>
          ) : (
            <>
              <Button onClick={create} disabled={!canAct}>
                {busy === "create" ? "Creando sala" : "Crear sala"}
              </Button>
              <div className="join field">
                <label htmlFor="room-code">¿Ya tienes un código?</label>
                <input
                  ref={codeInput}
                  id="room-code"
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value.toUpperCase());
                    setMissing(null);
                  }}
                  aria-invalid={missing === "code"}
                  aria-describedby="code-missing"
                  maxLength={CODE_LENGTH + 1}
                  placeholder="Código"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                />
                <Button look="plain" onClick={join} disabled={!canAct}>
                  {busy === "join" ? "Entrando" : "Entrar"}
                </Button>
                <p id="code-missing" className="missing" aria-live="polite">
                  {missing === "code" && "Escribe el código de 5 letras."}
                </p>
              </div>
            </>
          )}
          {!game.connected && (
            <output className="note">Despertando el servidor. Tarda unos segundos.</output>
          )}
        </form>
      </Sheet>
      {SUGGEST_APP && (
        <p className="note get-app">
          <a href="/SnapRoulette.apk">Bájate la app para Android</a> y las fotos salen solas de tu
          galería.
        </p>
      )}
    </main>
  );
}
