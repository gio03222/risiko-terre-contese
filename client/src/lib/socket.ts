import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SessionCredentials,
} from '@risiko/shared';

export type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const socket: TypedClientSocket = io({
  autoConnect: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 3000,
});

const SESSION_KEY = 'risiko_session_v1';
const PLAYER_NAME_KEY = 'risiko_player_name_v1';

export function loadSavedSession(): SessionCredentials | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionCredentials;
    if (parsed?.roomCode && parsed?.seatId && parsed?.sessionToken) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(creds: SessionCredentials): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(creds));
  } catch {
    // ignore storage errors
  }
}

export function clearSavedSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

export function loadSavedPlayerName(): string {
  try {
    return localStorage.getItem(PLAYER_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function savePlayerName(name: string): void {
  try {
    localStorage.setItem(PLAYER_NAME_KEY, name);
  } catch {
    // ignore
  }
}
