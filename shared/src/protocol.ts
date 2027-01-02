import type {
  BotDifficulty,
  GameAction,
  GameEvent,
  GameMode,
  GameSettings,
  PlayerColor,
  PlayerSkin,
  PresetSkinId,
} from './types.js';
import type { PlayerGameView } from './view.js';

export type SeatSkinSummary = 'classic' | PresetSkinId | 'custom';

export interface LobbySeat {
  seatId: string;
  name: string;
  color: PlayerColor;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  skinSummary?: SeatSkinSummary;
  isHost: boolean;
  connected: boolean;
  disconnectedAt?: number;
  autoMaxDefense: boolean;
}

export interface RoomPublicState {
  roomCode: string;
  status: 'LOBBY' | 'IN_GAME';
  hostSeatId: string;
  isPublic: boolean;
  seats: LobbySeat[];
  settings: GameSettings;
}

export interface PublicRoomSummary {
  code: string;
  hostName: string;
  status: 'lobby' | 'playing';
  gameMode: GameMode;
  playerCount: number;
  humanCount: number;
  botCount: number;
  maxPlayers: number;
  isOfficialPreset: boolean;
  joinable: boolean;
  createdAt: number;
}

export interface SessionCredentials {
  roomCode: string;
  seatId: string;
  sessionToken: string;
}

export type AckResult<T = true> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

export interface ClientToServerEvents {
  'room:create': (
    payload: { name: string },
    ack: (res: AckResult<SessionCredentials & { room: RoomPublicState }>) => void
  ) => void;
  'room:join': (
    payload: { roomCode: string; name: string },
    ack: (res: AckResult<SessionCredentials & { room: RoomPublicState }>) => void
  ) => void;
  'session:resume': (
    payload: { roomCode: string; sessionToken: string },
    ack: (
      res: AckResult<
        SessionCredentials & { room: RoomPublicState; game: PlayerGameView | null }
      >
    ) => void
  ) => void;
  'room:leave': (ack?: (res: AckResult<true>) => void) => void;
  'lobby:setColor': (
    payload: { color: PlayerColor },
    ack: (res: AckResult<true>) => void
  ) => void;
  'lobby:setSkin': (
    payload: { skin: PlayerSkin; targetSeatId?: string },
    ack: (res: AckResult<true>) => void
  ) => void;
  'lobby:setName': (
    payload: { name: string },
    ack: (res: AckResult<true>) => void
  ) => void;
  'lobby:setAutoMaxDefense': (
    payload: { autoMaxDefense: boolean },
    ack: (res: AckResult<true>) => void
  ) => void;
  'lobby:addBot': (ack: (res: AckResult<true>) => void) => void;
  'lobby:setBotDifficulty': (
    payload: { seatId: string; difficulty: BotDifficulty },
    ack: (res: AckResult<true>) => void
  ) => void;
  'lobby:removeSeat': (
    payload: { seatId: string },
    ack: (res: AckResult<true>) => void
  ) => void;
  'lobby:updateSettings': (
    payload: Partial<GameSettings>,
    ack: (res: AckResult<true>) => void
  ) => void;
  'lobby:setPublic': (
    payload: { isPublic: boolean },
    ack: (res: AckResult<true>) => void
  ) => void;
  'rooms:subscribe': () => void;
  'rooms:unsubscribe': () => void;
  'lobby:start': (ack: (res: AckResult<true>) => void) => void;
  'lobby:backToLobby': (ack: (res: AckResult<true>) => void) => void;
  'game:action': (action: GameAction, ack: (res: AckResult<true>) => void) => void;
  'game:fastForwardBot': (ack?: (res: AckResult<true>) => void) => void;
  'host:botTakeover': (
    payload: { seatId: string },
    ack: (res: AckResult<true>) => void
  ) => void;
}

export interface ServerToClientEvents {
  'room:state': (room: RoomPublicState) => void;
  'room:skins': (skins: Record<string, PlayerSkin>) => void;
  'room:skinUpdated': (payload: { seatId: string; skin: PlayerSkin }) => void;
  'rooms:list': (rooms: PublicRoomSummary[]) => void;
  'game:state': (view: PlayerGameView) => void;
  'game:events': (events: GameEvent[]) => void;
  'room:kicked': (reason: string) => void;
}
