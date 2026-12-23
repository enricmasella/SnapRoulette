import { useEffect, useState } from "react";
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

const CODE_LENGTH = 5;

/** Código que viene en el enlace de invitación, o cadena vacía. */
function codeFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get("room") || params.get("code") || "").trim().toUpperCase().slice(0, 5);
}

/** Las copias que asoman por detrás de la hoja. */
function Peeking() {
  const [{ width, height }, ref] = useSize();
  const printWidth = Math.min(width * 0.46, height * 0.82, 230);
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
              x: width / 2 + (i - 1) * Math.min(width * 0.25, printWidth * 0.62),
              y: height - printHeight * 0.36 + Math.abs(i - 1) * 16,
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
  const canAct = cleanName.length > 0 && game.connected && busy === null;
  const canJoin = canAct && code.trim().length >= 4;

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
    game.setGuestName(cleanName);
    setBusy("create");
    game.createRoom(cleanName, { mode: "mixed", rounds: 10, roundDurationMs: ROUND_DURATION_MS });
  };

  const join = () => {
    if (!canJoin) return;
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
              id="guest-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={20}
              autoComplete="nickname"
              enterKeyHint="go"
            />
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
                  id="room-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                  maxLength={CODE_LENGTH + 1}
                  placeholder="Código"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                />
                <Button look="plain" onClick={join} disabled={!canJoin}>
                  {busy === "join" ? "Entrando" : "Entrar"}
                </Button>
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
