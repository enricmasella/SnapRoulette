import { useCallback, useEffect, useRef, useState } from "react";

import { EV } from "@snaproulette/shared";
import type {
  FinishPoolAck,
  GameResultPayload,
  MediaItem,
  RoomConfig,
  RoomState,
  RoundRevealPayload,
  UploadItemAck,
  UploadedItem,
} from "@snaproulette/shared";

import { type GameSocket, createSocket } from "./socket";

export const AVATARS = ["🦊", "🐼", "🐸", "🦄", "🐙", "🐯", "🦁", "🐵", "🐨", "👾"];
export const DEFAULT_AVATAR = "🦊";

export interface CurrentRound {
  index: number;
  total: number;
  item: MediaItem;
  /** Fin de la ronda en el reloj de este dispositivo. */
  targetTs: number;
  isOwner: boolean;
}

interface AckFailure {
  ok: false;
  message: string;
  /** La conexión se cortó antes de la respuesta: se puede reintentar. */
  dropped?: boolean;
}

/** 20 MB por datos móviles pueden tardar más de un minuto. */
const ACK_TIMEOUT_MS = 120_000;
const REJOIN_TIMEOUT_MS = 30_000;
const UPLOAD_ATTEMPTS = 4;
/** Tope de espera al recuperar la partida tras recargar la página. */
const RESTORE_TIMEOUT_MS = 8_000;
const SESSION_KEY = "snap.session";

interface Session {
  code: string;
  playerId: string;
  token: string;
}

/** `sessionStorage`: sobrevive a una recarga, pero cada pestaña es un jugador. */
function loadSession(): Session | null {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null");
    if (typeof parsed !== "object" || parsed === null) return null;
    if (!("code" in parsed && "playerId" in parsed && "token" in parsed)) return null;
    const { code, playerId, token } = parsed;
    if (typeof code !== "string" || typeof playerId !== "string" || typeof token !== "string") {
      return null;
    }
    return { code, playerId, token };
  } catch {
    return null;
  }
}

function saveSession(session: Session | null): void {
  try {
    if (session === null) sessionStorage.removeItem(SESSION_KEY);
    else sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // sin acceso a sessionStorage → solo se pierde la recuperación al recargar
  }
}

/**
 * Envía un evento con ACK y resuelve también si el servidor no contesta: sin
 * esto, una subida quedaría esperando para siempre y la UI bloqueada.
 */
function sendWithAck<T extends { ok: boolean }>(
  socket: GameSocket,
  send: (ack: (result: T) => void) => void,
): Promise<T | AckFailure> {
  return new Promise((resolve) => {
    const finish = (result: T | AckFailure) => {
      window.clearTimeout(timer);
      socket.off("disconnect", onDrop);
      resolve(result);
    };
    const onDrop = () => finish({ ok: false, dropped: true, message: "Se cortó la conexión" });
    const timer = window.setTimeout(
      () => finish({ ok: false, message: "La subida tardó demasiado. Inténtalo de nuevo." }),
      ACK_TIMEOUT_MS,
    );
    socket.on("disconnect", onDrop);
    send(finish);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Descarga el siguiente medio en la pausa: con rondas de 5 s, cargar es perder. */
function preload(item: MediaItem): void {
  if (item.kind === "photo") {
    new Image().src = item.url;
    return;
  }
  fetch(item.url)
    .then((response) => response.blob())
    .catch(() => undefined);
}

export interface SnapGame {
  socket: GameSocket;
  connected: boolean;
  /** Recuperando la partida guardada tras recargar la página. */
  restoring: boolean;
  myId: string | null;
  room: RoomState | null;
  pool: MediaItem[] | null;
  poolLoading: boolean;
  round: CurrentRound | null;
  reveal: RoundRevealPayload | null;
  result: GameResultPayload | null;
  error: string | null;
  /** Se incrementa con cada error recibido, aunque el mensaje se repita. */
  errorId: number;
  guestName: string;
  guestAvatar: string;
  setGuest: (name: string, avatar: string) => void;
  createRoom: (name: string, avatar: string, config: RoomConfig) => void;
  joinRoom: (code: string, name: string, avatar: string) => void;
  startGame: () => void;
  setConfig: (config: RoomConfig) => void;
  kickPlayer: (playerId: string) => void;
  startWithoutPending: () => void;
  uploadPool: (items: UploadedItem[]) => void;
  /** Progreso de la subida por archivo; `null` si no hay subida en curso. */
  uploadProgress: { sent: number; total: number } | null;
  acceptPool: () => void;
  guess: (roundIndex: number, guessedPlayerId: string) => void;
  playAgain: () => void;
  leaveRoom: () => void;
  clearError: () => void;
}

function loadGuestName(): string {
  try {
    const stored = localStorage.getItem("snap.name");
    if (stored !== null && stored.length > 0) return stored.slice(0, 20);
  } catch {
    // sin acceso a localStorage → default
  }
  return "";
}

function loadGuestAvatar(): string {
  try {
    const stored = localStorage.getItem("snap.avatar");
    if (stored !== null && stored.length > 0) return stored;
  } catch {
    // sin acceso a localStorage → default
  }
  return DEFAULT_AVATAR;
}

/**
 * Estado del juego en el cliente. El server es la autoridad: aquí solo se
 * reflejan sus eventos y se envían intenciones.
 */
export function useSnapGame(): SnapGame {
  const socketRef = useRef<GameSocket | null>(null);
  if (socketRef.current === null) socketRef.current = createSocket();
  const socket = socketRef.current;

  const [connected, setConnected] = useState(socket.connected);
  const sessionRef = useRef<Session | null | undefined>(undefined);
  if (sessionRef.current === undefined) sessionRef.current = loadSession();
  const [restoring, setRestoring] = useState(sessionRef.current !== null);
  /** El servidor ya nos reconoce en la sala con el socket actual. */
  const joinedRef = useRef(false);
  const uploadRun = useRef(0);
  const [myId, setMyId] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [pool, setPool] = useState<MediaItem[] | null>(null);
  const [poolLoading, setPoolLoading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ sent: number; total: number } | null>(
    null,
  );
  const [round, setRound] = useState<CurrentRound | null>(null);
  const [reveal, setReveal] = useState<RoundRevealPayload | null>(null);
  const [result, setResult] = useState<GameResultPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorId, setErrorId] = useState(0);
  const [guestName, setGuestNameState] = useState(loadGuestName);
  const [guestAvatar, setGuestAvatarState] = useState(loadGuestAvatar);
  const errorTimer = useRef<number | null>(null);
  const prevPhaseRef = useRef<string | null>(null);
  const myIdRef = useRef<string | null>(null);
  const guestNameRef = useRef(guestName);
  const guestAvatarRef = useRef(guestAvatar);
  myIdRef.current = myId;
  guestNameRef.current = guestName;
  guestAvatarRef.current = guestAvatar;

  const showError = useCallback((message: string) => {
    setError(message);
    setErrorId((count) => count + 1);
    if (errorTimer.current !== null) window.clearTimeout(errorTimer.current);
    errorTimer.current = window.setTimeout(() => setError(null), 5_000);
  }, []);

  /** Olvida la sala en este dispositivo y vuelve a la portada. */
  const resetRoom = useCallback(() => {
    sessionRef.current = null;
    saveSession(null);
    joinedRef.current = false;
    uploadRun.current += 1;
    prevPhaseRef.current = null;
    myIdRef.current = null;
    setRestoring(false);
    setMyId(null);
    setRoom(null);
    setPool(null);
    setPoolLoading(false);
    setUploadProgress(null);
    setRound(null);
    setReveal(null);
    setResult(null);
  }, []);

  useEffect(() => {
    const credentials: { playerId: string; token: string } = { playerId: "", token: "" };
    const onConnect = () => {
      setConnected(true);
      const session = sessionRef.current;
      if (session === null || session === undefined) return;
      socket.emit(
        EV.joinRoom,
        {
          code: session.code,
          name: guestNameRef.current || "Jugador",
          avatar: guestAvatarRef.current,
          playerId: session.playerId,
          token: session.token,
        },
        (ack) => {
          if (ack.ok || sessionRef.current !== session) return;
          resetRoom();
          showError(`No se pudo volver a la sala: ${ack.message}`);
        },
      );
    };
    const onDisconnect = () => {
      joinedRef.current = false;
      setConnected(false);
    };
    const onYourId = (payload: { playerId: string; token: string }) => {
      credentials.playerId = payload.playerId;
      credentials.token = payload.token;
      myIdRef.current = payload.playerId;
      joinedRef.current = true;
      setMyId(payload.playerId);
    };
    const onRoomState = (payload: RoomState) => {
      // Al salir puede quedar un estado en camino: sin sitio en la sala, se ignora.
      if (!joinedRef.current) return;
      sessionRef.current = { code: payload.code, ...credentials };
      saveSession(sessionRef.current);
      setRestoring(false);
      const prevPhase = prevPhaseRef.current;
      prevPhaseRef.current = payload.phase;
      setRoom(payload);
      // Reinicia la pool solo en la ENTRADA a la fase pools, no en cada broadcast (otro jugador aceptar su pool tambien emite room_state).
      if (payload.phase === "pools" && prevPhase !== "pools") {
        setPool(null);
        setPoolLoading(true);
        setResult(null);
      }
      if (payload.phase !== "pools") {
        uploadRun.current += 1;
        setUploadProgress(null);
      }
      if (payload.phase !== "playing") {
        setRound(null);
        setReveal(null);
      }
    };
    const onYourPool = (payload: { items: MediaItem[] }) => {
      setPool(payload.items);
      setPoolLoading(false);
      setUploadProgress(null);
    };
    const onRoundStart = (payload: {
      index: number;
      totalRounds: number;
      item: MediaItem;
      remainingMs: number;
    }) => {
      setReveal(null);
      setRound({
        index: payload.index,
        total: payload.totalRounds,
        item: payload.item,
        targetTs: Date.now() + payload.remainingMs,
        isOwner: false,
      });
    };
    const onYouAreOwner = (payload: { index: number }) => {
      setRound((prev) =>
        prev !== null && prev.index === payload.index ? { ...prev, isOwner: true } : prev,
      );
    };
    const onRoundReveal = (payload: RoundRevealPayload) => {
      setReveal(payload);
      if (payload.nextItem !== undefined) preload(payload.nextItem);
    };
    const onGameResult = (payload: GameResultPayload) => setResult(payload);
    const onKicked = () => {
      resetRoom();
      showError("El host te ha sacado de la sala");
    };
    const onError = (payload: { message: string }) => {
      showError(payload.message);
      setUploadProgress(null);
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on(EV.yourId, onYourId);
    socket.on(EV.roomState, onRoomState);
    socket.on(EV.yourPool, onYourPool);
    socket.on(EV.roundStart, onRoundStart);
    socket.on(EV.youAreOwner, onYouAreOwner);
    socket.on(EV.roundReveal, onRoundReveal);
    socket.on(EV.gameResult, onGameResult);
    socket.on(EV.kicked, onKicked);
    socket.on(EV.error, onError);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off(EV.yourId, onYourId);
      socket.off(EV.roomState, onRoomState);
      socket.off(EV.yourPool, onYourPool);
      socket.off(EV.roundStart, onRoundStart);
      socket.off(EV.youAreOwner, onYouAreOwner);
      socket.off(EV.roundReveal, onRoundReveal);
      socket.off(EV.gameResult, onGameResult);
      socket.off(EV.kicked, onKicked);
      socket.off(EV.error, onError);
    };
  }, [socket, showError, resetRoom]);

  useEffect(() => {
    if (!restoring) return;
    const timer = window.setTimeout(() => setRestoring(false), RESTORE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [restoring]);

  useEffect(() => {
    return () => {
      if (errorTimer.current !== null) window.clearTimeout(errorTimer.current);
    };
  }, []);

  const setGuest = useCallback((name: string, avatar: string) => {
    setGuestNameState(name);
    setGuestAvatarState(avatar);
    try {
      localStorage.setItem("snap.name", name);
      localStorage.setItem("snap.avatar", avatar);
    } catch {
      // sin acceso a localStorage → no-op
    }
  }, []);

  const createRoom = useCallback(
    (name: string, avatar: string, config: RoomConfig) => {
      socket.emit(EV.createRoom, { name, avatar, config });
    },
    [socket],
  );

  const joinRoom = useCallback(
    (code: string, name: string, avatar: string) => {
      socket.emit(EV.joinRoom, { code: code.trim().toUpperCase(), name, avatar }, (ack) => {
        if (!ack.ok) showError(ack.message);
      });
    },
    [socket, showError],
  );

  const startGame = useCallback(() => socket.emit(EV.startGame), [socket]);
  const setConfig = useCallback(
    (config: RoomConfig) => socket.emit(EV.setConfig, config),
    [socket],
  );
  const kickPlayer = useCallback(
    (playerId: string) => socket.emit(EV.kickPlayer, { playerId }),
    [socket],
  );
  const startWithoutPending = useCallback(() => socket.emit(EV.startWithoutPending), [socket]);
  // Secuencial a propósito: un archivo en vuelo como mucho, así el pico de
  // memoria del servidor no depende del tamaño del pool.
  const uploadPool = useCallback(
    (items: UploadedItem[]) => {
      uploadRun.current += 1;
      const run = uploadRun.current;
      const stale = () => uploadRun.current !== run;
      const fail = (message: string) => {
        setUploadProgress(null);
        showError(message);
      };
      /** Reintenta si se corta la conexión; el servidor guarda lo ya subido. */
      const send = async <T extends { ok: boolean }>(
        emit: (ack: (result: T) => void) => void,
      ): Promise<T | AckFailure> => {
        for (let attempt = 1; ; attempt += 1) {
          const deadline = Date.now() + REJOIN_TIMEOUT_MS;
          while (!joinedRef.current && Date.now() < deadline && !stale()) await sleep(250);
          if (stale() || !joinedRef.current) {
            return { ok: false, message: "Sin conexión: no se pudo completar la subida" };
          }
          const result = await sendWithAck<T>(socket, emit);
          if (!("dropped" in result) || attempt >= UPLOAD_ATTEMPTS) return result;
        }
      };
      setUploadProgress({ sent: 0, total: items.length });
      void (async () => {
        for (let index = 0; index < items.length; index += 1) {
          const item = items[index];
          if (item === undefined) continue;
          const result = await send<UploadItemAck>((ack) => {
            socket.emit(EV.uploadItem, { index, item }, ack);
          });
          if (stale()) return;
          if (!result.ok) return fail(result.message);
          setUploadProgress({ sent: index + 1, total: items.length });
        }
        const finished = await send<FinishPoolAck>((ack) => {
          socket.emit(EV.finishPool, ack);
        });
        if (!stale() && !finished.ok) fail(finished.message);
      })();
    },
    [socket, showError],
  );
  const acceptPool = useCallback(() => socket.emit(EV.acceptPool), [socket]);
  const playAgain = useCallback(() => socket.emit(EV.playAgain), [socket]);

  const guess = useCallback(
    (roundIndex: number, guessedPlayerId: string) => {
      socket.emit(EV.guess, { roundIndex, guessedPlayerId });
    },
    [socket],
  );

  const leaveRoom = useCallback(() => {
    // Sin cerrar el socket: desconectado no se podría crear ni entrar en otra sala.
    if (socket.connected) socket.emit(EV.leaveRoom);
    resetRoom();
  }, [socket, resetRoom]);

  const clearError = useCallback(() => setError(null), []);

  return {
    socket,
    connected,
    restoring,
    myId,
    room,
    pool,
    poolLoading,
    round,
    reveal,
    result,
    error,
    errorId,
    guestName,
    guestAvatar,
    setGuest,
    createRoom,
    joinRoom,
    startGame,
    setConfig,
    kickPlayer,
    startWithoutPending,
    uploadPool,
    uploadProgress,
    acceptPool,
    guess,
    playAgain,
    leaveRoom,
    clearError,
  };
}
