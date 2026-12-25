import { useCallback, useEffect, useRef, useState } from 'react';

export const MAX_CHAT_MESSAGE_LENGTH = 300;

export interface ChatMessage {
  id: string;
  seatId: string;
  name: string;
  color: string;
  text: string;
  timestamp: number;
}

export interface ChatSocketLike {
  on: (event: string, listener: (...args: any[]) => void) => any;
  off: (event: string, listener: (...args: any[]) => void) => any;
  emit: (event: string, ...args: any[]) => any;
}

interface UseRoomChatOptions {
  socket: ChatSocketLike;
  roomCode: string | null;
  mySeatId: string | null;
}

export function useRoomChat({ socket, roomCode, mySeatId }: UseRoomChatOptions) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toastMessage, setToastMessage] = useState<ChatMessage | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const mySeatIdRef = useRef(mySeatId);
  mySeatIdRef.current = mySeatId;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset quando cambia o si chiude la stanza
  useEffect(() => {
    setMessages([]);
    setUnreadCount(0);
    setToastMessage(null);
    setSendError(null);
    setIsOpen(false);
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [roomCode]);

  useEffect(() => {
    if (!roomCode) return;

    const onHistory = (history: ChatMessage[]) => {
      if (!Array.isArray(history)) return;
      setMessages(history.slice(-100));
    };

    const onMessage = (msg: ChatMessage) => {
      if (!msg || typeof msg.id !== 'string') return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        const next = [...prev, msg];
        return next.length > 100 ? next.slice(next.length - 100) : next;
      });

      if (!isOpenRef.current && msg.seatId !== mySeatIdRef.current) {
        setUnreadCount((c) => c + 1);
        setToastMessage(msg);
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => {
          setToastMessage((cur) => (cur?.id === msg.id ? null : cur));
        }, 3200);
      }
    };

    socket.on('chat:history', onHistory);
    socket.on('chat:message', onMessage);

    return () => {
      socket.off('chat:history', onHistory);
      socket.off('chat:message', onMessage);
    };
  }, [socket, roomCode]);

  const openChat = useCallback(() => {
    setIsOpen(true);
    setUnreadCount(0);
    setToastMessage(null);
  }, []);

  const closeChat = useCallback(() => {
    setIsOpen(false);
  }, []);

  const toggleChat = useCallback(() => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        setUnreadCount(0);
        setToastMessage(null);
      }
      return next;
    });
  }, []);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  const sendMessage = useCallback(
    (rawText: string): Promise<boolean> => {
      return new Promise((resolve) => {
        if (!roomCode) {
          resolve(false);
          return;
        }
        const trimmed = rawText.trim();
        if (!trimmed) {
          resolve(false);
          return;
        }
        if (trimmed.length > MAX_CHAT_MESSAGE_LENGTH) {
          setSendError(`Massimo ${MAX_CHAT_MESSAGE_LENGTH} caratteri consentiti.`);
          resolve(false);
          return;
        }

        setSendError(null);
        socket.emit('chat:send', { text: trimmed }, (res?: { ok: boolean; error?: string }) => {
          if (res && !res.ok) {
            setSendError(res.error ?? 'Impossibile inviare il messaggio.');
            setTimeout(() => setSendError(null), 3500);
            resolve(false);
            return;
          }
          resolve(true);
        });
      });
    },
    [socket, roomCode]
  );

  return {
    messages,
    isChatOpen: isOpen,
    unreadCount,
    toastMessage,
    sendError,
    openChat,
    closeChat,
    toggleChat,
    dismissToast,
    sendMessage,
  };
}
