import type {
  ClientToServerEvents,
  GameResultPayload,
  RoomState,
  ServerToClientEvents,
  UploadedItem,
} from "@snaproulette/shared";
import { OWNER_BONUS } from "@snaproulette/shared";
import type { Server, Socket } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MediaStore } from "../src/media/store.js";
import { RoomError, RoomManager } from "../src/room/room.js";

type GameServer = Server<ClientToServerEvents, ServerToClientEvents>;
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

interface EmittedEvent {
  target: string;
  event: string;
  payload: unknown;
}

/**
 * Doble de test mínimo: `RoomManager` solo usa `io.to(...).emit(...)`.
 * El cast es la frontera entre el mock y la interfaz completa de socket.io.
 */
function createIo(): { io: GameServer; events: EmittedEvent[] } {
  const events: EmittedEvent[] = [];
  const io = {
    to: (target: string) => ({
      emit: (event: string, payload: unknown) => {
        events.push({ target, event, payload });
      },
    }),
  } as unknown as GameServer;
  return { io, events };
}

let socketSeq = 0;
/** Lo emitido directamente a un socket (no a la sala). */
let sent: EmittedEvent[] = [];

/** Doble de test mínimo de un socket: id + join/emit sin red. */
function createSocket(): GameSocket {
  socketSeq += 1;
  const id = `socket-${socketSeq}`;
  return {
    id,
    join: () => undefined,
    leave: () => undefined,
    emit: (event: string, payload: unknown) => {
      sent.push({ target: id, event, payload });
    },
  } as unknown as GameSocket;
}

/** JPEG mínimo válido: solo importan los magic bytes para `detectMediaType`. */
const JPEG_DATA_URL = `data:image/jpeg;base64,${Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
]).toString("base64")}`;

function photoItem(): UploadedItem {
  return { kind: "photo", data: JPEG_DATA_URL };
}

function photoItems(count: number): UploadedItem[] {
  return Array.from({ length: count }, photoItem);
}

/** Simula lo que hace el cliente: un `upload_item` por archivo y luego `finish_pool`. */
function uploadPool(manager: RoomManager, socket: GameSocket, items: UploadedItem[]): void {
  items.forEach((item, index) => manager.addPoolItem(socket, { index, item }));
  manager.finishPool(socket);
}

interface Harness {
  manager: RoomManager;
  store: MediaStore;
  events: EmittedEvent[];
  host: GameSocket;
  guest: GameSocket;
  code: string;
}

function isRoomStateEvent(
  event: EmittedEvent,
): event is EmittedEvent & { event: "room_state"; payload: RoomState } {
  return event.event === "room_state";
}

function lastRoomState(events: EmittedEvent[]): RoomState {
  const last = events.filter(isRoomStateEvent).at(-1);
  if (last === undefined) throw new Error("No se emitió room_state");
  return last.payload;
}

function createHarness(rounds = 3): Harness {
  const { io, events } = createIo();
  const store = new MediaStore();
  const manager = new RoomManager(io, store);
  const host = createSocket();
  const guest = createSocket();
  manager.createRoom(host, {
    name: "Host",
    avatar: "🦊",
    config: { mode: "photos", rounds, roundDurationMs: 3_000 },
  });
  const code = lastRoomState(events).code;
  manager.joinRoom(guest, { code, name: "Guest", avatar: "🐼" });
  return { manager, store, events, host, guest, code };
}

/** El revelado con dos jugadores. */
const REVEAL_MS = 3_900;
/** 3 rondas de 3 s con su revelado, más margen. */
const FULL_GAME_MS = 25_000;
/** Más que cualquier margen de reconexión del servidor. */
const GRACE_OVER_MS = 200_000;

/** Lobby → pools → partida terminada. */
async function playFullGame(harness: Harness): Promise<void> {
  const { manager, host, guest } = harness;
  manager.startPools(host);
  const room = lastRoomState(harness.events);
  const required = Math.max(3, Math.ceil(3 / room.players.length) + 2);
  uploadPool(manager, host, photoItems(required));
  uploadPool(manager, guest, photoItems(required));
  manager.acceptPool(host);
  manager.acceptPool(guest);
  expect(lastRoomState(harness.events).phase).toBe("playing");
  vi.advanceTimersByTime(FULL_GAME_MS);
  expect(lastRoomState(harness.events).phase).toBe("results");
}

describe("RoomManager", () => {
  beforeEach(() => {
    sent = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("libera los medios de la partida anterior al jugar de nuevo", async () => {
    const harness = createHarness();
    await playFullGame(harness);
    expect(harness.store.count).toBeGreaterThan(0);

    await harness.manager.playAgain(harness.host);

    expect(lastRoomState(harness.events).phase).toBe("lobby");
    expect(harness.store.count).toBe(0);
    expect(harness.store.bytes).toBe(0);
  });

  it("destruye la sala cuando todos se desconectan durante la partida", async () => {
    const harness = createHarness();
    await playFullGame(harness);
    expect(harness.store.count).toBeGreaterThan(0);

    harness.manager.leave(harness.host.id);
    harness.manager.leave(harness.guest.id);
    vi.advanceTimersByTime(GRACE_OVER_MS);

    expect(harness.manager.roomCount).toBe(0);
    expect(harness.store.count).toBe(0);
  });

  it("no permite que un socket esté en dos salas a la vez", () => {
    const harness = createHarness();

    expect(() =>
      harness.manager.createRoom(harness.host, {
        name: "Host",
        avatar: "🦊",
        config: { mode: "photos", rounds: 3, roundDurationMs: 3_000 },
      }),
    ).toThrow(RoomError);
    expect(harness.manager.roomCount).toBe(1);

    expect(() =>
      harness.manager.joinRoom(harness.host, {
        code: harness.code,
        name: "Host",
        avatar: "🦊",
      }),
    ).toThrow(/Ya estás en una sala/);
    expect(harness.manager.roomCount).toBe(1);
  });

  it("reasigna el host si se desconecta en partida y le deja reiniciar", async () => {
    const harness = createHarness();
    harness.manager.startPools(harness.host);
    const required = Math.max(3, Math.ceil(3 / 2) + 2);
    uploadPool(harness.manager, harness.host, photoItems(required));
    uploadPool(harness.manager, harness.guest, photoItems(required));
    harness.manager.acceptPool(harness.host);
    harness.manager.acceptPool(harness.guest);

    harness.manager.leave(harness.host.id);

    const state = lastRoomState(harness.events);
    const hosts = state.players.filter((player) => player.isHost);
    const connected = state.players.filter((player) => player.connected);
    expect(hosts).toHaveLength(1);
    expect(connected).toHaveLength(1);
    expect(state.hostId).toBe(connected[0]?.id);
    expect(hosts[0]?.id).toBe(connected[0]?.id);

    vi.advanceTimersByTime(FULL_GAME_MS);
    expect(lastRoomState(harness.events).phase).toBe("results");

    await expect(harness.manager.playAgain(harness.guest)).resolves.toBeUndefined();
    expect(lastRoomState(harness.events).phase).toBe("lobby");
  });

  it("saca de la revancha a quien se desconectó y no deja salas vivas", async () => {
    const harness = createHarness();
    harness.manager.startPools(harness.host);
    const required = Math.max(3, Math.ceil(3 / 2) + 2);
    uploadPool(harness.manager, harness.host, photoItems(required));
    uploadPool(harness.manager, harness.guest, photoItems(required));
    harness.manager.acceptPool(harness.host);
    harness.manager.acceptPool(harness.guest);

    harness.manager.leave(harness.guest.id);
    vi.advanceTimersByTime(GRACE_OVER_MS);
    await harness.manager.playAgain(harness.host);

    const state = lastRoomState(harness.events);
    expect(state.players.map((player) => player.name)).toEqual(["Host"]);
    expect(harness.store.count).toBe(0);
    // Solo queda uno: vuelve al lobby para que pueda entrar más gente.
    expect(state.phase).toBe("lobby");

    harness.manager.leave(harness.host.id);
    vi.advanceTimersByTime(GRACE_OVER_MS);
    expect(harness.manager.roomCount).toBe(0);
  });

  it("no guarda el archivo inválido y libera el borrador al desconectarse", () => {
    const harness = createHarness();
    harness.manager.startPools(harness.host);
    harness.manager.addPoolItem(harness.host, { index: 0, item: photoItem() });
    expect(harness.store.count).toBe(1);

    const broken = {
      kind: "photo" as const,
      data: "data:image/jpeg;base64,bm8tZXMtdW5hLWltYWdlbg==",
    };
    expect(() => harness.manager.addPoolItem(harness.host, { index: 1, item: broken })).toThrow(
      RoomError,
    );
    expect(harness.store.count).toBe(1);

    // El borrador aguanta un corte breve (la subida continúa al volver)…
    harness.manager.leave(harness.host.id);
    expect(harness.store.count).toBe(1);
    // …y se libera si no vuelve.
    vi.advanceTimersByTime(GRACE_OVER_MS);
    expect(harness.store.count).toBe(0);
    expect(harness.store.bytes).toBe(0);
  });

  it("reemplaza el archivo de una posición sin duplicar medios", () => {
    const harness = createHarness();
    harness.manager.startPools(harness.host);
    const item = photoItem();

    harness.manager.addPoolItem(harness.host, { index: 0, item });
    harness.manager.addPoolItem(harness.host, { index: 0, item });

    expect(harness.store.count).toBe(1);
  });

  it("no cierra el pool si falta algún archivo", () => {
    const harness = createHarness();
    harness.manager.startPools(harness.host);
    harness.manager.addPoolItem(harness.host, { index: 0, item: photoItem() });

    expect(() => harness.manager.finishPool(harness.host)).toThrow(/Faltan archivos/);
    expect(lastRoomState(harness.events).players.find((p) => p.name === "Host")?.poolReady).toBe(
      false,
    );
  });

  it("permite a un jugador desconectado reconectarse durante la partida", async () => {
    const harness = createHarness();
    const { manager, host, guest, code, events } = harness;
    manager.startPools(host);
    const room = lastRoomState(events);
    const required = Math.max(3, Math.ceil(3 / room.players.length) + 2);
    uploadPool(manager, host, photoItems(required));
    uploadPool(manager, guest, photoItems(required));
    manager.acceptPool(host);
    manager.acceptPool(guest);
    expect(lastRoomState(events).phase).toBe("playing");

    // El invitado pierde conexión
    manager.leave(guest.id);
    expect(lastRoomState(events).players.find((p) => p.name === "Guest")?.connected).toBe(false);

    // Con el mismo nombre no basta: heredaría sus puntos y sus fotos.
    expect(() => manager.joinRoom(createSocket(), { code, name: "Guest", avatar: "🐼" })).toThrow(
      /ya ha empezado/,
    );

    // El invitado se reconecta con un socket nuevo y su token
    const newGuestSocket = createSocket();
    manager.joinRoom(newGuestSocket, {
      code,
      name: "Guest",
      avatar: "🐼",
      ...credentialsOf(guest),
    });
    const reconPlayer = lastRoomState(events).players.find((p) => p.name === "Guest");
    expect(reconPlayer?.connected).toBe(true);
  });

  /** Lleva la sala hasta la primera ronda. */
  function startPlaying(harness: Harness): void {
    harness.manager.startPools(harness.host);
    const required = lastRoomState(harness.events).poolSize ?? 0;
    for (const socket of [harness.host, harness.guest]) {
      uploadPool(harness.manager, socket, photoItems(required));
      harness.manager.acceptPool(socket);
    }
    expect(lastRoomState(harness.events).phase).toBe("playing");
  }

  function credentialsOf(socket: GameSocket): { playerId: string; token: string } {
    const event = sent.find((e) => e.target === socket.id && e.event === "your_id");
    return event?.payload as { playerId: string; token: string };
  }

  it("conserva la sala si el host cambia de app para compartir el código", () => {
    const { io, events } = createIo();
    const manager = new RoomManager(io, new MediaStore());
    const host = createSocket();
    manager.createRoom(host, {
      name: "Host",
      avatar: "🦊",
      config: { mode: "photos", rounds: 3, roundDurationMs: 3_000 },
    });
    const code = lastRoomState(events).code;

    manager.leave(host.id);
    vi.advanceTimersByTime(60_000);
    manager.joinRoom(createSocket(), { code, name: "Guest", avatar: "🐼" });
    manager.joinRoom(createSocket(), { code, name: "Host", avatar: "🦊", ...credentialsOf(host) });

    const state = lastRoomState(events);
    expect(state.players).toHaveLength(2);
    expect(state.players.find((p) => p.name === "Host")?.isHost).toBe(true);
    expect(state.players.filter((p) => p.isHost)).toHaveLength(1);
  });

  it("no revela el dueño a los demás al empezar la ronda", () => {
    const harness = createHarness();
    startPlaying(harness);
    const start = harness.events.find((e) => e.event === "round_start");
    expect(start?.payload).toMatchObject({ index: 0, remainingMs: 3_000 });
    expect(start?.payload).not.toHaveProperty("ownerId");
  });

  it("no deja suplantar a otro jugador con su id, que es público", () => {
    const harness = createHarness();
    const { playerId, token } = credentialsOf(harness.host);
    const { code, manager } = harness;
    expect(lastRoomState(harness.events)).not.toHaveProperty("players.0.token");

    startPlaying(harness);
    const attempt = { code, name: "Intruso", avatar: "👾", playerId };
    expect(() => manager.joinRoom(createSocket(), attempt)).toThrow(/ya ha empezado/);
    expect(() => manager.joinRoom(createSocket(), { ...attempt, token })).not.toThrow();
  });

  it("revela también la última ronda antes de los resultados", () => {
    const harness = createHarness();
    startPlaying(harness);
    // Tres rondas agotando el tiempo, con dos pausas en medio.
    vi.advanceTimersByTime(3 * 3_250 + 2 * REVEAL_MS);
    expect(harness.events.filter((e) => e.event === "round_reveal")).toHaveLength(3);
    expect(lastRoomState(harness.events).phase).toBe("playing");
    vi.advanceTimersByTime(REVEAL_MS);
    expect(lastRoomState(harness.events).phase).toBe("results");
  });

  it("cuenta los aciertos de cada uno sobre las fotos ajenas, y empieza de cero en la revancha", () => {
    const harness = createHarness();
    const { manager, host, guest, events } = harness;
    startPlaying(harness);
    const ids = [host, guest].map((s) => credentialsOf(s).playerId);
    const owned = new Map<string, number>();
    for (let round = 0; round < 3; round += 1) {
      const owner = events.filter((e) => e.event === "you_are_owner").at(-1)?.target;
      const ownerIndex = owner === host.id ? 0 : 1;
      const ownerId = ids[ownerIndex] ?? "";
      owned.set(ownerId, (owned.get(ownerId) ?? 0) + 1);
      for (const socket of [host, guest]) {
        manager.guess(socket, { roundIndex: round, guessedPlayerId: ownerId });
      }
      vi.advanceTimersByTime(REVEAL_MS + 500);
    }
    const result = events.find((e) => e.event === "game_result")?.payload as GameResultPayload;
    for (const p of result.standings) {
      const others = 3 - (owned.get(p.playerId) ?? 0);
      expect(p).toMatchObject({ hits: others, turns: others });
    }

    manager.playAgain(host);
    startPlaying(harness);
    vi.advanceTimersByTime(FULL_GAME_MS);
    const rematch = events.filter((e) => e.event === "game_result").at(-1)
      ?.payload as GameResultPayload;
    expect(rematch.standings.map((p) => p.hits)).toEqual([0, 0]);
    expect(rematch.standings.reduce((sum, p) => sum + p.turns, 0)).toBe(3);
  });

  it("al salir en pools libera el sitio en el acto y devuelve al lobby", () => {
    const harness = createHarness();
    harness.manager.startPools(harness.host);
    harness.manager.exit(harness.guest);
    const state = lastRoomState(harness.events);
    expect(state.players.map((p) => p.name)).toEqual(["Host"]);
    expect(state.phase).toBe("lobby");
  });

  it("no espera a un jugador caído que ya había aceptado su pool", () => {
    const harness = createHarness();
    const { manager, host, guest, code, events } = harness;
    const third = createSocket();
    manager.joinRoom(third, { code, name: "Third", avatar: "🐸" });
    manager.startPools(host);
    const required = lastRoomState(events).poolSize ?? 0;
    for (const socket of [third, host, guest]) {
      uploadPool(manager, socket, photoItems(required));
    }
    manager.acceptPool(third);
    manager.leave(third.id);
    manager.acceptPool(host);
    expect(lastRoomState(events).phase).toBe("pools");
    manager.acceptPool(guest);
    expect(lastRoomState(events).phase).toBe("playing");
  });

  it("cierra la ronda si se va el único que faltaba por votar", () => {
    const harness = createHarness();
    startPlaying(harness);
    const guessedPlayerId = credentialsOf(harness.host).playerId;
    harness.manager.guess(harness.host, { roundIndex: 0, guessedPlayerId });
    harness.manager.leave(harness.guest.id);
    vi.advanceTimersByTime(500);
    expect(harness.events.some((e) => e.event === "round_reveal")).toBe(true);
  });

  it("reenvía la clasificación a quien vuelve en los resultados", async () => {
    const harness = createHarness();
    await playFullGame(harness);
    harness.manager.leave(harness.guest.id);
    const back = createSocket();
    harness.manager.joinRoom(back, { code: harness.code, name: "Guest", avatar: "🐼" });
    expect(sent.some((e) => e.target === back.id && e.event === "game_result")).toBe(true);
  });

  /** Tres jugadores en pools: host e invitado listos, el tercero parado. */
  function withIdlePlayer(): Harness & { idle: GameSocket; idleId: string } {
    const harness = createHarness();
    const idle = createSocket();
    harness.manager.joinRoom(idle, { code: harness.code, name: "Idle", avatar: "🐸" });
    harness.manager.startPools(harness.host);
    const required = lastRoomState(harness.events).poolSize ?? 0;
    for (const socket of [harness.host, harness.guest]) {
      uploadPool(harness.manager, socket, photoItems(required));
      harness.manager.acceptPool(socket);
    }
    expect(lastRoomState(harness.events).phase).toBe("pools");
    return { ...harness, idle, idleId: credentialsOf(idle).playerId };
  }

  it("al expulsar al que falta, la partida arranca y su socket queda libre", () => {
    const { manager, host, events, idle, idleId } = withIdlePlayer();
    manager.kick(host, { playerId: idleId });

    expect(events.some((e) => e.target === idle.id && e.event === "kicked")).toBe(true);
    const state = lastRoomState(events);
    expect(state.phase).toBe("playing");
    expect(state.players.map((p) => p.name)).toEqual(["Host", "Guest"]);
    expect(() =>
      manager.createRoom(idle, {
        name: "Idle",
        avatar: "🐸",
        config: { mode: "photos", rounds: 3, roundDurationMs: 3_000 },
      }),
    ).not.toThrow();
  });

  it("solo el host expulsa, y no a sí mismo", () => {
    const { manager, host, guest, events, idleId } = withIdlePlayer();
    expect(() => manager.kick(guest, { playerId: idleId })).toThrow(/Solo el anfitrión/);
    expect(() => manager.kick(host, { playerId: credentialsOf(host).playerId })).toThrow(RoomError);
    expect(() => manager.kick(host, { playerId: "nadie" })).toThrow(RoomError);
    expect(lastRoomState(events).players).toHaveLength(3);
  });

  it("empieza sin el que falta: no salen sus fotos, pero puede votar", () => {
    const { manager, store, host, events, idle, idleId } = withIdlePlayer();
    const ready = store.count;
    manager.addPoolItem(idle, { index: 0, item: photoItem() });
    manager.startWithoutPending(host);

    expect(lastRoomState(events).phase).toBe("playing");
    expect(lastRoomState(events).players).toHaveLength(3);
    expect(store.count).toBe(ready);
    expect(() =>
      manager.guess(idle, { roundIndex: 0, guessedPlayerId: credentialsOf(host).playerId }),
    ).not.toThrow();
    vi.advanceTimersByTime(FULL_GAME_MS);
    const owners = events
      .filter((e) => e.event === "round_reveal")
      .map((e) => (e.payload as { ownerId: string }).ownerId);
    expect(owners).toHaveLength(3);
    expect(owners).not.toContain(idleId);
  });

  it("si el parado es el host, a los 90 segundos puede empezar otro", () => {
    const harness = createHarness();
    const { manager, guest, events, code } = harness;
    const third = createSocket();
    manager.joinRoom(third, { code, name: "Third", avatar: "🐸" });
    manager.startPools(harness.host);
    const required = lastRoomState(events).poolSize ?? 0;
    for (const socket of [guest, third]) {
      uploadPool(manager, socket, photoItems(required));
      manager.acceptPool(socket);
    }
    expect(() => manager.startWithoutPending(guest)).toThrow(/Solo el anfitrión/);
    vi.advanceTimersByTime(90_000);
    expect(lastRoomState(events).anyoneCanStart).toBe(true);
    manager.startWithoutPending(guest);
    expect(lastRoomState(events).phase).toBe("playing");
  });

  it("no empieza sin al menos dos pools aceptados", () => {
    const harness = createHarness();
    const { manager, host, events } = harness;
    manager.startPools(host);
    expect(() => manager.startWithoutPending(host)).toThrow(/Confirma antes/);
    uploadPool(manager, host, photoItems(lastRoomState(events).poolSize ?? 0));
    manager.acceptPool(host);
    expect(() => manager.startWithoutPending(host)).toThrow(/al menos 2/);
  });

  it("quien llega tarde entra en los resultados y juega la revancha con otros ajustes", async () => {
    const harness = createHarness();
    const { manager, host, guest, events, code } = harness;
    const late = createSocket();
    const join = () => manager.joinRoom(late, { code, name: "Late", avatar: "🐸" });
    startPlaying(harness);
    expect(join).toThrow(/ya ha empezado/);
    vi.advanceTimersByTime(FULL_GAME_MS);
    join();
    expect(sent.some((e) => e.target === late.id && e.event === "game_result")).toBe(true);

    await manager.playAgain(host);
    const config = { mode: "mixed" as const, rounds: 6, roundDurationMs: 8_000 };
    expect(() => manager.setConfig(guest, config)).toThrow(/Solo el anfitrión/);
    manager.setConfig(host, config);
    manager.startPools(host);
    const state = lastRoomState(events);
    expect(state.phase).toBe("pools");
    expect(state.config).toEqual(config);
    expect(state.players.map((p) => p.name)).toEqual(["Host", "Guest", "Late"]);
    expect(() => manager.setConfig(host, config)).toThrow(/ya ha empezado/);
  });

  it("no repite nombres y retira el sitio vacío de quien vuelve desde otro navegador", () => {
    const { manager, guest, code, events } = createHarness();
    const names = () => lastRoomState(events).players.map((p) => p.name);
    manager.joinRoom(createSocket(), { code, name: "guest ", avatar: "🐼" });
    expect(names()).toEqual(["Host", "Guest", "guest 2"]);
    manager.leave(guest.id);
    manager.joinRoom(createSocket(), { code, name: "Guest", avatar: "🐼" });
    expect(names()).toEqual(["Host", "guest 2", "Guest"]);
  });

  it("no quita el sitio a otra pestaña del mismo navegador que sigue conectada", () => {
    const { manager, guest, code, events } = createHarness();
    const seat = { ...credentialsOf(guest), onlyIfAway: true };
    manager.joinRoom(createSocket(), { code, name: "Guest", avatar: "🐼", ...seat });
    expect(lastRoomState(events).players).toHaveLength(3);
    manager.leave(guest.id);
    manager.joinRoom(createSocket(), { code, name: "Guest", avatar: "🐼", ...seat });
    expect(lastRoomState(events).players).toHaveLength(3);
    expect(lastRoomState(events).players.every((p) => p.connected)).toBe(true);
  });

  it("el dueño no suma por votarse: solo su premio", () => {
    const harness = createHarness();
    const { manager, host, guest, events } = harness;
    startPlaying(harness);
    const ownerSocketId = events.filter((e) => e.event === "you_are_owner").at(-1)?.target;
    const owner = ownerSocketId === host.id ? host : guest;
    const ownerId = credentialsOf(owner).playerId;
    manager.guess(owner, { roundIndex: 0, guessedPlayerId: ownerId });
    vi.advanceTimersByTime(3_500);
    const score = lastRoomState(events).players.find((p) => p.id === ownerId)?.score;
    expect(score).toBe(OWNER_BONUS);
  });

  it("una sala no puede llenar el almacén de todas", () => {
    const { manager, host, events } = createHarness(20);
    manager.setConfig(host, { mode: "photos", rounds: 20, roundDurationMs: 3_000 });
    manager.startPools(host);
    expect(lastRoomState(events).poolSize).toBeGreaterThan(6);
    const heavy = Buffer.alloc(19_000_000);
    Buffer.from([0xff, 0xd8, 0xff]).copy(heavy);
    const item: UploadedItem = {
      kind: "photo",
      data: `data:image/jpeg;base64,${heavy.toString("base64")}`,
    };
    for (let index = 0; index < 6; index += 1) manager.addPoolItem(host, { index, item });
    expect(() => manager.addPoolItem(host, { index: 6, item })).toThrow(/habéis llenado la sala/);
    // Reemplazar un archivo pequeño sigue siendo posible.
    manager.addPoolItem(host, { index: 6, item: photoItem() });
  });

  it("la revancha guarda el sitio a quien se ha caído hace un momento", async () => {
    const harness = createHarness();
    const { manager, host, guest, code, events } = harness;
    await playFullGame(harness);
    const { playerId, token } = credentialsOf(guest);
    manager.leave(guest.id);
    await manager.playAgain(host);
    expect(lastRoomState(events).players).toHaveLength(2);
    manager.joinRoom(createSocket(), { code, name: "Guest", avatar: "🐼", playerId, token });
    const state = lastRoomState(events);
    expect(state.players.map((p) => [p.id, p.connected])).toContainEqual([playerId, true]);
    expect(state.players).toHaveLength(2);
  });
});
