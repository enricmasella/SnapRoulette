import { z } from "zod";
import { mediaItemSchema, roomConfigSchema, uploadedItemSchema } from "./schema";

/** Nombres de eventos socket (cliente ↔ servidor). */
export const EV = {
  // client → server
  createRoom: "create_room",
  joinRoom: "join_room",
  leaveRoom: "leave_room",
  startGame: "start_game",
  setConfig: "set_config",
  kickPlayer: "kick_player",
  startWithoutPending: "start_without_pending",
  uploadItem: "upload_item",
  finishPool: "finish_pool",
  acceptPool: "accept_pool",
  guess: "guess",
  playAgain: "play_again",
  // server → client
  yourId: "your_id",
  roomState: "room_state",
  yourPool: "your_pool",
  roundStart: "round_start",
  youAreOwner: "you_are_owner",
  roundReveal: "round_reveal",
  gameResult: "game_result",
  kicked: "kicked",
  error: "error",
} as const;

export const createRoomPayloadSchema = z.object({
  name: z.string().min(1).max(20),
  avatar: z.string().min(1).max(32),
  config: roomConfigSchema,
});
export type CreateRoomPayload = z.infer<typeof createRoomPayloadSchema>;

export const joinRoomPayloadSchema = z.object({
  code: z
    .string()
    .min(4)
    .max(8)
    .transform((value) => value.trim().toUpperCase()),
  name: z.string().min(1).max(20),
  avatar: z.string().min(1).max(32),
  playerId: z.string().max(64).optional(),
  /** Secreto recibido en `your_id`: el id es público y no basta para reconectar. */
  token: z.string().max(64).optional(),
  /** Recupera el sitio solo si está libre: otra pestaña puede estar jugando con él. */
  onlyIfAway: z.boolean().optional(),
});
export type JoinRoomPayload = z.infer<typeof joinRoomPayloadSchema>;

/** Respuesta a `join_room`: permite saber si una reconexión ha fallado. */
export type JoinRoomAck = { ok: true } | { ok: false; message: string };

export const kickPlayerPayloadSchema = z.object({ playerId: z.string().min(1).max(64) });
export type KickPlayerPayload = z.infer<typeof kickPlayerPayloadSchema>;

export const guessPayloadSchema = z.object({
  roundIndex: z.number().int().nonnegative(),
  guessedPlayerId: z.string().min(1),
});
export type GuessPayload = z.infer<typeof guessPayloadSchema>;

export const yourIdPayloadSchema = z.object({
  playerId: z.string().min(1),
  token: z.string().min(1),
});
export type YourIdPayload = z.infer<typeof yourIdPayloadSchema>;

export const yourPoolPayloadSchema = z.object({
  items: z.array(mediaItemSchema),
});
export type YourPoolPayload = z.infer<typeof yourPoolPayloadSchema>;

export const uploadItemPayloadSchema = z.object({
  index: z.number().int().min(0).max(11),
  item: uploadedItemSchema,
});
export type UploadItemPayload = z.infer<typeof uploadItemPayloadSchema>;

/** Respuesta al subir un archivo: progreso para el cliente. */
export type UploadItemAck =
  | { ok: true; received: number; required: number }
  | { ok: false; message: string };

/** Respuesta al cerrar el pool; el servidor emite `your_pool` después. */
export type FinishPoolAck = { ok: true } | { ok: false; message: string };

export const roundStartPayloadSchema = z.object({
  index: z.number().int().nonnegative(),
  totalRounds: z.number().int().positive(),
  item: mediaItemSchema,
  /**
   * Tiempo que queda, no una hora absoluta: el reloj de un móvil puede ir varios
   * segundos desfasado y las rondas duran 5. El dueño no viaja aquí (sería
   * hacer trampas con las herramientas del navegador), solo en `you_are_owner`.
   */
  remainingMs: z.number().int().nonnegative(),
});
export type RoundStartPayload = z.infer<typeof roundStartPayloadSchema>;

export const youAreOwnerPayloadSchema = z.object({
  index: z.number().int().nonnegative(),
});
export type YouAreOwnerPayload = z.infer<typeof youAreOwnerPayloadSchema>;

export const guessResultSchema = z.object({
  playerId: z.string(),
  playerName: z.string(),
  avatar: z.string(),
  guessedPlayerId: z.string(),
  correct: z.boolean(),
  points: z.number().int(),
});
export type GuessResult = z.infer<typeof guessResultSchema>;

export const roundRevealPayloadSchema = z.object({
  index: z.number().int().nonnegative(),
  ownerId: z.string(),
  ownerName: z.string(),
  ownerAvatar: z.string(),
  guesses: z.array(guessResultSchema),
  scores: z.array(
    z.object({
      playerId: z.string(),
      score: z.number().int(),
    }),
  ),
  /** Siguiente medio, para precargarlo durante la pausa entre rondas. */
  nextItem: mediaItemSchema.optional(),
});
export type RoundRevealPayload = z.infer<typeof roundRevealPayloadSchema>;

export const gameResultPayloadSchema = z.object({
  standings: z.array(
    z.object({
      playerId: z.string(),
      name: z.string(),
      avatar: z.string(),
      score: z.number().int(),
      /** Aciertos, de las rondas en las que la foto era de otra persona. */
      hits: z.number().int().nonnegative(),
      turns: z.number().int().nonnegative(),
    }),
  ),
  /** Todos los que comparten la puntuación más alta; vacío si nadie ha puntuado. */
  championIds: z.array(z.string()),
});
export type GameResultPayload = z.infer<typeof gameResultPayloadSchema>;

export const errorPayloadSchema = z.object({ message: z.string() });
export type ErrorPayload = z.infer<typeof errorPayloadSchema>;

/** Payloads emitidos por el cliente (usados por el server para validar con zod). */
export const clientEventSchemas = {
  [EV.createRoom]: createRoomPayloadSchema,
  [EV.joinRoom]: joinRoomPayloadSchema,
  [EV.leaveRoom]: z.object({}),
  [EV.startGame]: z.object({}),
  [EV.setConfig]: roomConfigSchema,
  [EV.kickPlayer]: kickPlayerPayloadSchema,
  [EV.startWithoutPending]: z.object({}),
  [EV.uploadItem]: uploadItemPayloadSchema,
  [EV.finishPool]: z.object({}),
  [EV.acceptPool]: z.object({}),
  [EV.guess]: guessPayloadSchema,
  [EV.playAgain]: z.object({}),
} as const;
