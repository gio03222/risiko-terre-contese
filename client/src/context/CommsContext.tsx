import React, { createContext, useContext } from 'react';
import { useRoomChat, type ChatSocketLike } from '../hooks/useRoomChat';
import { useVoiceChat, type RemoteAudioStreamEntry, type VoiceSocketLike } from '../hooks/useVoiceChat';

export interface CommsParticipant {
  seatId: string;
  name: string;
  color: string;
  isBot: boolean;
  connected: boolean;
}

export interface CommsContextValue {
  roomCode: string | null;
  mySeatId: string | null;
  participants: CommsParticipant[];
  chat: ReturnType<typeof useRoomChat>;
  voice: ReturnType<typeof useVoiceChat>;
}

const CommsContext = createContext<CommsContextValue | null>(null);

const RemoteAudioNode: React.FC<{
  entry: RemoteAudioStreamEntry;
  bindElement: (seatId: string, el: HTMLAudioElement | null, stream: MediaStream) => void;
}> = ({ entry, bindElement }) => {
  return (
    <audio
      ref={(el) => bindElement(entry.seatId, el, entry.stream)}
      autoPlay
      playsInline
      className="hidden"
    />
  );
};

interface CommsProviderProps {
  socket: ChatSocketLike & VoiceSocketLike;
  roomCode: string | null;
  mySeatId: string | null;
  participants: CommsParticipant[];
  children: React.ReactNode;
}

/**
 * Provider montato sopra LobbyView e GameTable:
 * mantiene intatte sia la chiamata WebRTC (inclusi i tag <audio playsInline> nel DOM)
 * sia la cronologia/notifiche della chat durante il passaggio tra Lobby e Partita.
 */
export const CommsProvider: React.FC<CommsProviderProps> = ({
  socket,
  roomCode,
  mySeatId,
  participants,
  children,
}) => {
  const chat = useRoomChat({ socket, roomCode, mySeatId });
  const voice = useVoiceChat({ socket, roomCode, mySeatId });

  return (
    <CommsContext.Provider
      value={{
        roomCode,
        mySeatId,
        participants,
        chat,
        voice,
      }}
    >
      {/* Elementi <audio autoPlay playsInline /> persistenti nel DOM per compatibilità iOS Safari / PWA */}
      <div aria-hidden="true" className="hidden">
        {voice.remoteStreams.map((entry) => (
          <RemoteAudioNode
            key={entry.seatId}
            entry={entry}
            bindElement={voice.bindRemoteAudioElement}
          />
        ))}
      </div>
      {children}
    </CommsContext.Provider>
  );
};

export function useComms(): CommsContextValue {
  const ctx = useContext(CommsContext);
  if (!ctx) {
    throw new Error('useComms deve essere usato dentro <CommsProvider>.');
  }
  return ctx;
}
