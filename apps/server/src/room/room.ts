import { randomUUID } from "node:crypto";

import {
  type CreateRoomPayload,
  type GameResultPayload,
  type GuessPayload,
  type JoinRoomPayload,
  type KickPlayerPayload,
  MAX_ROOM_MEDIA_BYTES,
  MAX_UPLOAD_BYTES,
  type MediaItem,
  OWNER_BONUS,
  type Player,
  type RoomConfig,
  type RoomPhase,
  type RoomState,
  type RoundRevealPayload,
  type RoundStartPayload,
  type UploadItemPayload,
  type UploadedItem,
  poolSizeFor,
  stripVideoMetadata,
} from "@snaproulette/shared";
import type { ClientToServerEvents, ServerToClientEvents } from "@snaproulette/shared";
import type { Socket } from "socket.io";
import type { Server } from "socket.io";

import { type RoundItem, buildRounds, championsOf, scoreFor } from "../game/logic.js";
import { detectMediaType, getMimeType } from "../media/sniff.js";
import { type MediaStore, MediaStoreFullError, type StoredMediaRef } from "../media/store.js";
import { randomInt } from "../util/random.js";

export class RoomError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoomError";
  }
}

type GameServer = Server<ClientToServerEvents, ServerToClientEvents>;
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

interface ServerPlayer extends Player {
  /** Secreto para reconectar; nunca sale en `room_state`. */
  token: string;
  socketId: string;
  socket: GameSocket;
  /** Margen tras una desconexión; `null` si está conectado o ya ha vencido. */
  expiryTimer: NodeJS.Timeout | null;
  pool: MediaItem[] | null;
  /** Pool en construcción: una posición por archivo, con huecos hasta completarlo. */
  poolDraft: (MediaItem | null)[];
  /** Rondas acertadas y rondas con foto ajena en esta partida. */
  hits: number;
  turns: number;
}

interface GuessEntry {
  guessedId: string;
  points: number;
}

interface Room {
  code: string;
  hostId: string;
  /** Quien creó la sala: recupera el puesto de host si vuelve. */
  creatorId: string;
  config: RoomConfig;
  phase: RoomPhase;
  players: Map<string, ServerPlayer>;
  rounds: RoundItem[];
  roundIndex: number;
  roundTargetTs: number;
  /** La ronda actual ya se ha revelado y estamos en la pausa. */
  roundRevealed: boolean;
  poolSize: number;
  result: GameResultPayload | null;
  roundGuesses: Map<string, GuessEntry>;
  roundTimer: NodeJS.Timeout | null;
  gapTimer: NodeJS.Timeout | null;
  /** En pools: al vencer, cualquiera que esté listo puede empezar. */
  patienceTimer: NodeJS.Timeout | null;
  anyoneCanStart: boolean;
}

const MAX_PLAYERS = 10;
const MAX_ROOMS = 100;
/** Pausa del revelado: con más jugadores hay más votos que leer. */
const REVEAL_MS = 3_500;
const REVEAL_PER_PLAYER_MS = 200;
/** En el lobby no se bloquea a nadie; en pools los demás están esperando. */
const LOBBY_GRACE_MS = 180_000;
const GRACE_MS = 60_000;
/** Si quien está parado es el host, nadie más podría desbloquear la sala. */
const PATIENCE_MS = 90_000;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 5;

function toPublicPlayer(player: ServerPlayer): Player {
  return {
    id: player.id,
    name: player.name,
    avatar: player.avatar,
    isHost: player.isHost,
    connected: player.connected,
    poolReady: player.poolReady,
    score: player.score,
  };
}

function resetScore(player: ServerPlayer): void {
  player.score = 0;
  player.hits = 0;
  player.turns = 0;
}

function sameName(a: string, b: string): boolean {
  const clean = (name: string) => name.trim().toLocaleLowerCase("es");
  return clean(a) === clean(b);
}

/** Conectado o aún dentro de su margen para volver. */
function isPresent(player: ServerPlayer): boolean {
  return player.connected || player.expiryTimer !== null;
}

/**
 * Gestor de salas y máquina de estados del juego:
 * lobby → pools → playing → results. Autoridad total en el servidor;
 * el cliente solo muestra y envía intenciones.
 */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  /** socket.id → código de sala. Impide que un socket ocupe varias salas. */
  private readonly socketRoom = new Map<string, string>();

  constructor(
    private readonly io: GameServer,
    private readonly store: MediaStore,
  ) {}

  /** Salas vivas (para métricas y tests). */
  get roomCount(): number {
    return this.rooms.size;
  }

  createRoom(socket: GameSocket, input: CreateRoomPayload): void {
    if (this.socketRoom.has(socket.id)) {
      throw new RoomError("Ya estás en una sala");
    }
    if (this.rooms.size >= MAX_ROOMS) {
      throw new RoomError("Demasiadas salas activas, inténtalo de nuevo más tarde");
    }
    const code = this.pickCode();
    const player = this.makePlayer(socket, input.name, input.avatar, true);
    const room: Room = {
      code,
      hostId: player.id,
      creatorId: player.id,
      config: input.config,
      phase: "lobby",
      players: new Map([[player.id, player]]),
      rounds: [],
      roundIndex: 0,
      roundTargetTs: 0,
      roundRevealed: false,
      poolSize: 0,
      result: null,
      roundGuesses: new Map(),
      roundTimer: null,
      gapTimer: null,
      patienceTimer: null,
      anyoneCanStart: false,
    };
    this.rooms.set(code, room);
    this.socketRoom.set(socket.id, code);
    socket.join(code);
    socket.emit("your_id", { playerId: player.id, token: player.token });
    this.broadcastState(room);
  }

  joinRoom(socket: GameSocket, input: JoinRoomPayload): void {
    if (this.socketRoom.has(socket.id)) {
      throw new RoomError("Ya estás en una sala");
    }
    const room = this.rooms.get(input.code);
    if (room === undefined) throw new RoomError("Sala no encontrada");

    // Reconexión: con el token se recupera el sitio aunque el servidor aún no haya
    // visto caer el socket anterior. El nombre no basta: lo ve toda la sala, y con
    // él cualquiera heredaría los puntos y las fotos sin enviar de otro.
    const existing = [...room.players.values()].find(
      (p) => p.id === input.playerId && p.token === input.token,
    );
    if (existing !== undefined && !(input.onlyIfAway === true && existing.connected)) {
      this.reconnect(room, existing, socket);
      return;
    }

    // En los resultados ya se puede entrar: así se llega a la revancha.
    if (room.phase !== "lobby" && room.phase !== "results") {
      throw new RoomError("La partida ya ha empezado. Podrás entrar cuando termine");
    }

    // Quien vuelve desde otro navegador no tiene su token: en el lobby no hay nada
    // que heredar, así que se retira su sitio vacío en vez de dejarlo repetido.
    if (room.phase === "lobby") {
      for (const p of [...room.players.values()]) {
        if (!p.connected && sameName(p.name, input.name)) this.removePlayer(room, p);
      }
    }

    if ([...room.players.values()].filter(isPresent).length >= MAX_PLAYERS)
      throw new RoomError("La sala está llena (máximo 10)");
    const name = this.freeName(room, input.name);
    const player = this.makePlayer(socket, name, input.avatar, false);
    room.players.set(player.id, player);
    this.socketRoom.set(socket.id, room.code);
    socket.join(room.code);
    socket.emit("your_id", { playerId: player.id, token: player.token });
    this.promoteHost(room);
    this.broadcastState(room);
    if (room.phase === "results" && room.result !== null) socket.emit("game_result", room.result);
  }

  /**
   * El socket se ha caído. El jugador conserva su sitio durante un margen: en el
   * móvil basta con cambiar de app (p. ej. para mandar el código por WhatsApp)
   * para que el navegador corte la conexión.
   */
  leave(socketId: string): void {
    const found = this.detach(socketId);
    if (found === null) return;
    const { room, player } = found;
    this.scheduleExpiry(room, player);
    this.afterDeparture(room);
  }

  /** El jugador pulsa "Salir": se libera su sitio sin esperar ningún margen. */
  exit(socket: GameSocket): void {
    const found = this.detach(socket.id);
    if (found === null) return;
    const { room, player } = found;
    socket.leave(room.code);
    // En partida sigue en el mapa: sus fotos y puntos forman parte de las rondas.
    if (room.phase === "lobby" || room.phase === "pools") this.removePlayer(room, player);
    this.afterDeparture(room);
  }

  /** Host: lobby → pools. Cada jugador sube sus propios archivos. */
  startPools(socket: GameSocket): void {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (player.id !== room.hostId) throw new RoomError("Solo el anfitrión puede empezar");
    if (room.phase !== "lobby") throw new RoomError("La partida ya ha empezado");
    if (this.connectedPlayers(room).length < 2) {
      throw new RoomError("Se necesitan al menos 2 jugadores");
    }
    this.enterPools(room);
    this.broadcastState(room);
  }

  /** Host: saca a un jugador. En partida no hace falta: el tiempo corre sin él. */
  kick(socket: GameSocket, payload: KickPlayerPayload): void {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (player.id !== room.hostId)
      throw new RoomError("Solo el anfitrión puede expulsar jugadores");
    if (room.phase === "playing") throw new RoomError("Espera a que termine la partida");
    const target = room.players.get(payload.playerId);
    if (target === undefined) throw new RoomError("Ese jugador ya no está en la sala");
    if (target === player) throw new RoomError("No puedes expulsarte. Usa «Salir de la sala»");
    if (target.connected) {
      this.io.to(target.socketId).emit("kicked");
      target.socket.leave(room.code);
    }
    this.removePlayer(room, target);
    this.afterDeparture(room);
  }

  /** Empieza con quienes ya han aceptado su pool; el resto juega sin fotos propias. */
  startWithoutPending(socket: GameSocket): void {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (room.phase !== "pools") throw new RoomError("La partida ya ha empezado");
    if (player.id !== room.hostId && !room.anyoneCanStart) {
      throw new RoomError("Solo el anfitrión puede empezar todavía");
    }
    if (!player.poolReady) throw new RoomError("Confirma antes tu selección");
    const players = [...room.players.values()];
    if (players.filter((p) => p.poolReady).length < 2) {
      throw new RoomError("Se necesitan al menos 2 jugadores con su selección enviada");
    }
    for (const p of players) {
      if (p.poolReady) continue;
      // Lo que no ha aceptado no se enseña a nadie.
      this.releasePool(p);
      if (p.connected) {
        this.io.to(p.socketId).emit("error", {
          message: "La partida ha empezado sin tus fotos. Puedes votar igualmente",
        });
      }
    }
    this.beginGame(room);
  }

  /** Host, en lobby: cambia el modo, las rondas o su duración. */
  setConfig(socket: GameSocket, config: RoomConfig): void {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (player.id !== room.hostId)
      throw new RoomError("Solo el anfitrión puede cambiar los ajustes");
    if (room.phase !== "lobby") throw new RoomError("La partida ya ha empezado");
    room.config = config;
    this.broadcastState(room);
  }

  /**
   * Sube (o reemplaza) el archivo de la posición `index` del pool en construcción.
   * Un mensaje por archivo evita el buffer gigante de subir 12 a la vez.
   */
  addPoolItem(
    socket: GameSocket,
    payload: UploadItemPayload,
  ): { received: number; required: number } {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (room.phase !== "pools") throw new RoomError("Ahora no se pueden enviar archivos");
    if (player.pool !== null && player.poolReady) {
      throw new RoomError("Tu selección ya está confirmada");
    }
    const required = room.poolSize;
    if (payload.index >= required) throw new RoomError("Ese archivo no cabe en tu selección");

    const item = this.storeUploadedItem(room, payload.item);
    const previous = player.poolDraft[payload.index];
    player.poolDraft[payload.index] = item;
    if (previous !== undefined && previous !== null) this.store.removeMany([previous.id]);

    const received = player.poolDraft
      .slice(0, required)
      .filter((draftItem) => draftItem !== undefined && draftItem !== null).length;
    return { received, required };
  }

  /** Cierra el pool: exige las `poolSizeFor` posiciones antes de emitir `your_pool`. */
  finishPool(socket: GameSocket): void {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (room.phase !== "pools") throw new RoomError("Ahora no se pueden enviar archivos");
    if (player.pool !== null && player.poolReady) {
      throw new RoomError("Tu selección ya está confirmada");
    }
    const required = room.poolSize;
    const items: MediaItem[] = [];
    for (let index = 0; index < required; index += 1) {
      const item = player.poolDraft[index];
      if (item === undefined || item === null) {
        throw new RoomError(`Faltan archivos: elige exactamente ${required}`);
      }
      items.push(item);
    }

    if (player.pool !== null) this.store.removeMany(player.pool.map((item) => item.id));
    player.pool = items;
    player.poolDraft = [];
    player.poolReady = false;
    this.io.to(player.socketId).emit("your_pool", { items });
  }

  acceptPool(socket: GameSocket): void {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (room.phase !== "pools") throw new RoomError("Ahora no se puede confirmar la selección");
    if (player.pool === null) throw new RoomError("Tu selección aún no está completa");
    player.poolReady = true;
    this.broadcastState(room);
    this.tryStartGame(room);
  }

  guess(socket: GameSocket, payload: GuessPayload): void {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (room.phase !== "playing" || room.roundRevealed) {
      throw new RoomError("Ahora no se puede votar");
    }
    if (payload.roundIndex !== room.roundIndex) throw new RoomError("Esa ronda ya ha pasado");
    const round = room.rounds[room.roundIndex];
    if (round === undefined) throw new RoomError("La partida está acabando");
    if (!room.players.has(payload.guessedPlayerId)) throw new RoomError("Jugador no encontrado");
    if (room.roundGuesses.has(player.id)) throw new RoomError("Ya has votado en esta ronda");
    const now = Date.now();
    if (now > room.roundTargetTs) throw new RoomError("Tiempo agotado");
    // El dueño sabe la respuesta: acertarla no le da más que su premio fijo.
    const points =
      player.id === round.ownerId
        ? 0
        : scoreFor(
            payload.guessedPlayerId === round.ownerId,
            room.roundTargetTs - now,
            room.config.roundDurationMs,
          );
    room.roundGuesses.set(player.id, { guessedId: payload.guessedPlayerId, points });

    this.closeRoundIfAllVoted(room);
  }

  /** Host, en results: todos al lobby, donde pueden entrar otros y cambiar los ajustes. */
  async playAgain(socket: GameSocket): Promise<void> {
    const found = this.resolve(socket.id);
    if (found === null) throw new RoomError("No estás en una sala");
    const { room, player } = found;
    if (player.id !== room.hostId) throw new RoomError("Solo el anfitrión puede empezar de nuevo");
    if (room.phase !== "results") throw new RoomError("La partida no ha terminado");
    room.rounds = [];
    room.result = null;
    room.roundIndex = 0;
    room.roundGuesses.clear();
    // Los medios de la partida anterior ya no se usan: liberarlos antes de
    // soltar las referencias, o el store se llena tras varias revanchas.
    for (const p of room.players.values()) this.releasePool(p);
    // Quien se fue durante la partida no vuelve a la revancha: si se quedara en
    // el mapa, la sala no podría destruirse cuando el resto se desconecte.
    for (const p of [...room.players.values()]) {
      if (!isPresent(p)) this.removePlayer(room, p);
    }
    for (const p of room.players.values()) {
      resetScore(p);
      p.poolReady = false;
    }
    room.phase = "lobby";
    this.broadcastState(room);
  }

  // ── conexión y salida ──────────────────────────────────────────────────────

  private reconnect(room: Room, player: ServerPlayer, socket: GameSocket): void {
    if (player.socketId !== socket.id) {
      this.socketRoom.delete(player.socketId);
      player.socket.leave(room.code);
    }
    this.clearExpiry(player);
    player.connected = true;
    player.socketId = socket.id;
    player.socket = socket;
    this.socketRoom.set(socket.id, room.code);
    if (player.id === room.creatorId) this.setHost(room, player);
    this.promoteHost(room);
    socket.join(room.code);
    socket.emit("your_id", { playerId: player.id, token: player.token });
    this.broadcastState(room);

    if (room.phase === "pools" && player.pool !== null) {
      socket.emit("your_pool", { items: player.pool });
    }
    if (room.phase === "playing" && !room.roundRevealed) {
      const round = room.rounds[room.roundIndex];
      if (round === undefined) return;
      socket.emit("round_start", this.roundStartPayload(room, round));
      if (round.ownerId === player.id) {
        socket.emit("you_are_owner", { index: room.roundIndex });
      }
    }
    if (room.phase === "results" && room.result !== null) {
      socket.emit("game_result", room.result);
    }
  }

  /** Desvincula un socket de su jugador, sin sacar al jugador de la sala. */
  private detach(socketId: string): { room: Room; player: ServerPlayer } | null {
    const found = this.socketRoom.has(socketId) ? this.resolve(socketId) : null;
    this.socketRoom.delete(socketId);
    if (found !== null) found.player.connected = false;
    return found;
  }

  private scheduleExpiry(room: Room, player: ServerPlayer): void {
    this.clearExpiry(player);
    player.expiryTimer = setTimeout(
      () => {
        player.expiryTimer = null;
        if (room.phase === "lobby" || room.phase === "pools") this.removePlayer(room, player);
        this.afterDeparture(room);
      },
      room.phase === "lobby" ? LOBBY_GRACE_MS : GRACE_MS,
    );
  }

  private clearExpiry(player: ServerPlayer): void {
    if (player.expiryTimer !== null) clearTimeout(player.expiryTimer);
    player.expiryTimer = null;
  }

  private removePlayer(room: Room, player: ServerPlayer): void {
    this.clearExpiry(player);
    this.releasePool(player);
    room.players.delete(player.id);
    if (this.socketRoom.get(player.socketId) === room.code) {
      this.socketRoom.delete(player.socketId);
    }
  }

  /** Recoloca la sala cuando alguien se va: host, votos, arranque o cierre. */
  private afterDeparture(room: Room): void {
    const alive = [...room.players.values()].some(isPresent);
    if (!alive) {
      this.destroy(room);
      return;
    }
    this.promoteHost(room);
    if (room.phase === "pools" && room.players.size < 2) {
      for (const p of room.players.values()) {
        this.releasePool(p);
        p.poolReady = false;
      }
      this.clearPatience(room);
      room.phase = "lobby";
      this.io
        .to(room.code)
        .emit("error", { message: "Los demás jugadores han salido. La partida se ha cancelado" });
    }
    this.broadcastState(room);
    this.tryStartGame(room);
    this.closeRoundIfAllVoted(room);
  }

  private enterPools(room: Room): void {
    room.phase = "pools";
    // Congelado: si alguien se va a mitad, a los demás no les cambia la cuenta.
    room.poolSize = poolSizeFor(room.config.rounds, room.players.size);
    for (const p of room.players.values()) {
      if (!p.connected) this.scheduleExpiry(room, p);
    }
    this.clearPatience(room);
    room.patienceTimer = setTimeout(() => {
      room.patienceTimer = null;
      room.anyoneCanStart = true;
      this.broadcastState(room);
    }, PATIENCE_MS);
  }

  private clearPatience(room: Room): void {
    if (room.patienceTimer !== null) clearTimeout(room.patienceTimer);
    room.patienceTimer = null;
    room.anyoneCanStart = false;
  }

  private connectedPlayers(room: Room): ServerPlayer[] {
    return [...room.players.values()].filter((p) => p.connected);
  }

  /** Si ya han votado todos los conectados, cierra la ronda sin agotar el tiempo. */
  private closeRoundIfAllVoted(room: Room): void {
    if (room.phase !== "playing" || room.roundRevealed || room.roundTimer === null) return;
    const voters = this.connectedPlayers(room);
    if (voters.length === 0 || !voters.every((p) => room.roundGuesses.has(p.id))) return;
    clearTimeout(room.roundTimer);
    room.roundTimer = setTimeout(() => this.endRound(room), 400);
  }

  private roundStartPayload(room: Room, round: RoundItem): RoundStartPayload {
    return {
      index: room.roundIndex,
      totalRounds: room.rounds.length,
      item: round.item,
      remainingMs: Math.max(0, room.roundTargetTs - Date.now()),
    };
  }

  // ── privado ────────────────────────────────────────────────────────────────

  private makePlayer(
    socket: GameSocket,
    name: string,
    avatar: string,
    isHost: boolean,
  ): ServerPlayer {
    return {
      id: randomUUID(),
      name,
      avatar,
      isHost,
      connected: true,
      poolReady: false,
      score: 0,
      token: randomUUID(),
      socketId: socket.id,
      socket,
      expiryTimer: null,
      hits: 0,
      turns: 0,
      pool: null,
      poolDraft: [],
    };
  }

  /** En una ronda se vota por nombre: dos iguales no se podrían distinguir. */
  private freeName(room: Room, wanted: string): string {
    const taken = [...room.players.values()].map((p) => p.name);
    let name = wanted.trim() || "Jugador";
    for (let n = 2; taken.some((other) => sameName(other, name)); n += 1) {
      const suffix = ` ${n}`;
      name = `${wanted.trim().slice(0, 20 - suffix.length)}${suffix}`;
    }
    return name;
  }

  /** Lo que ocupan ahora mismo las fotos y los vídeos de una sala. */
  private roomBytes(room: Room): number {
    return this.store.bytesOf(
      [...room.players.values()].flatMap((p) =>
        [...(p.pool ?? []), ...p.poolDraft].flatMap((item) => (item == null ? [] : [item.id])),
      ),
    );
  }

  /** Valida el archivo (modo, magic bytes, tamaño) y lo guarda en el store. */
  private storeUploadedItem(room: Room, uploaded: UploadedItem): MediaItem {
    if (room.config.mode === "photos" && uploaded.kind !== "photo") {
      throw new RoomError("En modo fotos solo se admiten fotos");
    }
    if (room.config.mode === "videos" && uploaded.kind !== "video") {
      throw new RoomError("En modo vídeos solo se admiten vídeos");
    }

    const { buffer } = decodeDataUrl(uploaded.data);

    const realMediaType = detectMediaType(buffer);
    if (realMediaType === null) {
      throw new RoomError("Tipo de archivo no permitido: se esperaba un tipo válido.");
    }

    const isImage = ["jpeg", "png", "gif", "webp", "avif"].includes(realMediaType);
    const isVideo = ["mp4", "webm", "mov"].includes(realMediaType);

    if (uploaded.kind === "photo" && !isImage) {
      throw new RoomError("Tipo de archivo no permitido: se esperaba una imagen.");
    }
    if (uploaded.kind === "video" && !isVideo) {
      throw new RoomError("Tipo de archivo no permitido: se esperaba un vídeo.");
    }

    const realContentType = getMimeType(realMediaType);

    if (buffer.length > MAX_UPLOAD_BYTES) {
      throw new RoomError(`El archivo supera el límite de ${MAX_UPLOAD_BYTES} bytes`);
    }

    if (isVideo) stripVideoMetadata(buffer);

    let thumb: Buffer | undefined;
    if (uploaded.thumbData !== undefined) {
      const decoded = decodeDataUrl(uploaded.thumbData).buffer;
      if (detectMediaType(decoded) === "jpeg") thumb = decoded;
    }
    if (this.roomBytes(room) + buffer.length + (thumb?.length ?? 0) > MAX_ROOM_MEDIA_BYTES) {
      throw new RoomError("Entre todos habéis llenado la sala. Prueba con vídeos más cortos");
    }
    let stored: StoredMediaRef;
    try {
      stored = this.store.add(buffer, realContentType, thumb);
    } catch (error) {
      if (!(error instanceof MediaStoreFullError)) throw error;
      throw new RoomError(
        "El servidor está completo en este momento. Prueba con archivos más ligeros",
      );
    }
    return {
      id: stored.id,
      kind: uploaded.kind,
      url: stored.url,
      ...(stored.thumbUrl !== undefined ? { thumbUrl: stored.thumbUrl } : {}),
    };
  }

  /** Libera pool aceptado y borrador (incluidos huecos) de un jugador. */
  private releasePool(player: ServerPlayer): void {
    const ids = [
      ...(player.pool?.map((item) => item.id) ?? []),
      ...player.poolDraft.flatMap((item) => (item === null || item === undefined ? [] : [item.id])),
    ];
    if (ids.length > 0) this.store.removeMany(ids);
    player.pool = null;
    player.poolDraft = [];
  }

  private pickCode(): string {
    let code = "";
    do {
      code = Array.from(
        { length: CODE_LENGTH },
        () => CODE_ALPHABET.at(randomInt(0, CODE_ALPHABET.length - 1)) ?? "A",
      ).join("");
    } while (this.rooms.has(code));
    return code;
  }

  private tryStartGame(room: Room): void {
    if (room.phase !== "pools") return;
    if (this.connectedPlayers(room).length < 2) return;
    // Quien ya aceptó y se ha caído no bloquea: sus fotos están en el servidor.
    const all = [...room.players.values()];
    const allReady = all.every((p) => p.pool !== null && p.poolReady);
    if (!allReady) return;
    this.beginGame(room);
  }

  private beginGame(room: Room): void {
    const all = [...room.players.values()];
    const pools = new Map(all.map((p) => [p.id, p.pool ?? []]));
    room.rounds = buildRounds(pools, room.config.rounds);
    if (room.rounds.length === 0) {
      // Sin esto los jugadores quedarían con poolReady=true y no podrían volver
      // a subir nada: sala bloqueada en `pools` para siempre.
      for (const p of all) p.poolReady = false;
      this.broadcastState(room);
      this.io.to(room.code).emit("error", { message: "No hay suficientes archivos para jugar" });
      return;
    }
    this.clearPatience(room);
    for (const p of room.players.values()) resetScore(p);
    room.roundIndex = 0;
    room.phase = "playing";
    this.broadcastState(room);
    this.startRound(room);
  }

  private startRound(room: Room): void {
    const round = room.rounds[room.roundIndex];
    if (round === undefined) {
      this.finishGame(room);
      return;
    }
    room.roundTargetTs = Date.now() + room.config.roundDurationMs;
    room.roundRevealed = false;
    room.roundGuesses = new Map();
    this.io.to(room.code).emit("round_start", this.roundStartPayload(room, round));
    const owner = room.players.get(round.ownerId);
    if (owner !== undefined) {
      this.io.to(owner.socketId).emit("you_are_owner", { index: room.roundIndex });
    }
    room.roundTimer = setTimeout(() => this.endRound(room), room.config.roundDurationMs + 250);
  }

  private endRound(room: Room): void {
    if (room.phase !== "playing") return;
    const round = room.rounds[room.roundIndex];
    if (round === undefined) {
      this.finishGame(room);
      return;
    }
    room.roundRevealed = true;
    room.roundTimer = null;
    const nextItem = room.rounds[room.roundIndex + 1]?.item;
    const owner = room.players.get(round.ownerId);
    const guesses: RoundRevealPayload["guesses"] = [];
    for (const [playerId, guess] of room.roundGuesses) {
      const player = room.players.get(playerId);
      if (player === undefined) continue;
      guesses.push({
        playerId,
        playerName: player.name,
        avatar: player.avatar,
        guessedPlayerId: guess.guessedId,
        correct: guess.guessedId === round.ownerId,
        points: guess.points,
      });
    }
    for (const [playerId, guess] of room.roundGuesses) {
      const player = room.players.get(playerId);
      if (player === undefined) continue;
      player.score += guess.points;
      // Decir que la propia es tuya no tiene mérito: no cuenta como acierto.
      if (playerId !== round.ownerId && guess.guessedId === round.ownerId) player.hits += 1;
    }
    for (const player of room.players.values()) {
      if (player.id !== round.ownerId) player.turns += 1;
    }
    if (owner?.connected) owner.score += OWNER_BONUS;
    const scores = [...room.players.values()].map((p) => ({ playerId: p.id, score: p.score }));
    this.io.to(room.code).emit("round_reveal", {
      index: room.roundIndex,
      ownerId: round.ownerId,
      ownerName: owner?.name ?? "Alguien",
      ownerAvatar: owner?.avatar ?? "❓",
      guesses,
      scores,
      ...(nextItem !== undefined ? { nextItem } : {}),
    });
    this.broadcastState(room);
    // También tras la última: si no, nadie llega a ver de quién era.
    room.gapTimer = setTimeout(
      () => {
        room.roundIndex += 1;
        this.startRound(room);
      },
      REVEAL_MS + REVEAL_PER_PLAYER_MS * room.players.size,
    );
  }

  private finishGame(room: Room): void {
    room.phase = "results";
    const standings: GameResultPayload["standings"] = [...room.players.values()]
      .map(({ id, name, avatar, score, hits, turns }) => ({
        playerId: id,
        name,
        avatar,
        score,
        hits,
        turns,
      }))
      // A igualdad de puntos comparten puesto: aquí solo se decide el orden en la lista.
      .sort((a, b) => b.score - a.score || b.hits - a.hits || a.name.localeCompare(b.name, "es"));
    room.result = { standings, championIds: championsOf(standings) };
    this.io.to(room.code).emit("game_result", room.result);
    this.broadcastState(room);
  }

  /**
   * El host solo se reasigna si el actual ya no está o está desconectado: durante
   * la partida el host sigue en el mapa con `connected = false`, así que mirar
   * únicamente si existe dejaba la sala sin host y bloqueaba "jugar de nuevo".
   */
  private promoteHost(room: Room): void {
    const current = room.players.get(room.hostId);
    if (current?.connected === true) return;
    const next = this.connectedPlayers(room)[0];
    // Sin nadie conectado el puesto queda reservado hasta que alguien vuelva.
    if (next !== undefined) this.setHost(room, next);
  }

  private setHost(room: Room, host: ServerPlayer): void {
    for (const p of room.players.values()) p.isHost = p === host;
    room.hostId = host.id;
  }

  private destroy(room: Room): void {
    if (room.roundTimer !== null) clearTimeout(room.roundTimer);
    if (room.gapTimer !== null) clearTimeout(room.gapTimer);
    this.clearPatience(room);
    for (const player of [...room.players.values()]) this.removePlayer(room, player);
    this.rooms.delete(room.code);
  }

  private resolve(socketId: string): { room: Room; player: ServerPlayer } | null {
    for (const room of this.rooms.values()) {
      for (const player of room.players.values()) {
        if (player.socketId === socketId) return { room, player };
      }
    }
    return null;
  }

  private broadcastState(room: Room): void {
    this.io.to(room.code).emit("room_state", this.snapshot(room));
  }

  private snapshot(room: Room): RoomState {
    return {
      code: room.code,
      hostId: room.hostId,
      config: room.config,
      phase: room.phase,
      players: [...room.players.values()].map(toPublicPlayer),
      ...(room.phase === "pools"
        ? { poolSize: room.poolSize, anyoneCanStart: room.anyoneCanStart }
        : {}),
      ...(room.rounds.length > 0
        ? { currentRound: room.roundIndex, totalRounds: room.rounds.length }
        : {}),
    };
  }
}

function decodeDataUrl(dataUrl: string): { buffer: Buffer; contentType: string } {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (match === null) throw new RoomError("Formato de archivo inválido");
  const contentType = match[1] ?? "application/octet-stream";
  const buffer = Buffer.from(match[2] ?? "", "base64");
  if (buffer.length === 0) throw new RoomError("Archivo vacío");
  return { buffer, contentType };
}
