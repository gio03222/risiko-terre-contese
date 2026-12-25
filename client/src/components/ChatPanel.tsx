import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import { useComms } from '../context/CommsContext';
import { MAX_CHAT_MESSAGE_LENGTH } from '../hooks/useRoomChat';

const ARMY_COLOR_HEX: Record<string, string> = {
  red: '#dc2626',
  black: '#1e293b',
  blue: '#2563eb',
  yellow: '#eab308',
  green: '#16a34a',
  purple: '#9333ea',
};

function getColorHex(color: string): string {
  return ARMY_COLOR_HEX[color] ?? '#94a3b8';
}

function formatHHMM(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

interface ChatToggleButtonProps {
  variant?: 'footer' | 'dock' | 'lobby';
}

export const ChatToggleButton: React.FC<ChatToggleButtonProps> = ({ variant = 'footer' }) => {
  const { chat } = useComms();
  const badgeText = chat.unreadCount > 99 ? '99+' : String(chat.unreadCount);

  if (variant === 'dock') {
    return (
      <button
        type="button"
        onClick={chat.toggleChat}
        title="Chat Stanza"
        className={`relative w-8 h-8 rounded-xl border flex items-center justify-center shadow-lg backdrop-blur transition ${
          chat.isChatOpen
            ? 'bg-sky-500/25 border-sky-400 text-sky-300'
            : 'bg-slate-900/90 hover:bg-slate-800 border-slate-700/80 text-sky-400'
        }`}
      >
        <MessageSquare className="w-4 h-4" />
        {chat.unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold flex items-center justify-center shadow">
            {badgeText}
          </span>
        )}
      </button>
    );
  }

  if (variant === 'lobby') {
    return (
      <button
        type="button"
        onClick={chat.toggleChat}
        title="Apri Chat Stanza"
        className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
          chat.isChatOpen
            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
            : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
        }`}
      >
        <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
        <span>Chat</span>
        {chat.unreadCount > 0 && (
          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold flex items-center justify-center">
            {badgeText}
          </span>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={chat.toggleChat}
      className={`relative px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition ${
        chat.isChatOpen
          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
          : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
      }`}
    >
      <MessageSquare className="w-4 h-4 text-sky-400" />
      <span className="hidden sm:inline">Chat</span>
      {chat.unreadCount > 0 && (
        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold flex items-center justify-center">
          {badgeText}
        </span>
      )}
    </button>
  );
};

interface ViewportBox {
  top: number;
  height: number;
}

/**
 * Overlay Chat + Mini-toast non invasivo.
 * Montato nel contenitore di stanza sopra Lobby e GameTable per preservare stato e cronologia.
 * Usa visualViewport su mobile per non nascondere il campo di testo sotto la tastiera virtuale.
 */
export const ChatPanel: React.FC = () => {
  const { roomCode, mySeatId, chat } = useComms();
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [vpBox, setVpBox] = useState<ViewportBox | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Adatta altezza e offset del drawer quando si apre la tastiera virtuale su iOS/Android
  useEffect(() => {
    if (!chat.isChatOpen) {
      setVpBox(null);
      return;
    }

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (vv) {
        setVpBox({
          top: Math.max(0, vv.offsetTop),
          height: vv.height,
        });
      } else {
        setVpBox({
          top: 0,
          height: window.innerHeight,
        });
      }
    };

    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);

    return () => {
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, [chat.isChatOpen]);

  // Chiudi anche con tasto Escape
  useEffect(() => {
    if (!chat.isChatOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        chat.closeChat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chat.isChatOpen, chat.closeChat]);

  // Auto-scroll all'ultimo messaggio
  useEffect(() => {
    if (!chat.isChatOpen) return;
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.messages.length, chat.isChatOpen]);

  if (!roomCode) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || isSending) return;
    const toSend = draft;
    setIsSending(true);
    const ok = await chat.sendMessage(toSend);
    setIsSending(false);
    if (ok) {
      setDraft('');
      inputRef.current?.focus();
    }
  };

  // Adatta il backdrop alla visualViewport quando si apre la tastiera virtuale su smartphone
  const backdropStyle: React.CSSProperties | undefined = vpBox
    ? {
        top: `${vpBox.top}px`,
        height: `${vpBox.height}px`,
        bottom: 'auto',
      }
    : undefined;

  return (
    <>
      {/* Mini-toast non invasivo (~3s) quando arriva un messaggio a pannello chiuso */}
      {!chat.isChatOpen && chat.toastMessage && (
        <div
          style={{
            top: 'max(3rem, calc(var(--safe-top, env(safe-area-inset-top, 0px)) + 2.75rem))',
          }}
          className="fixed left-1/2 -translate-x-1/2 z-40 max-w-[min(92vw,22rem)] flex items-center gap-2 px-3 py-2 rounded-2xl bg-slate-900/95 border border-sky-400/50 shadow-2xl backdrop-blur"
        >
          <button
            type="button"
            onClick={chat.openChat}
            className="flex items-center gap-2 min-w-0 flex-1 text-left"
          >
            <span
              className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
              style={{ backgroundColor: getColorHex(chat.toastMessage.color) }}
            />
            <span className="text-xs font-bold text-sky-300 shrink-0 max-w-[6.5rem] truncate">
              {chat.toastMessage.name}:
            </span>
            <span className="text-xs text-slate-100 truncate">{chat.toastMessage.text}</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              chat.dismissToast();
            }}
            aria-label="Chiudi notifica chat"
            className="p-0.5 rounded-lg text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Drawer / Overlay compatto della Chat con chiusura sicura su backdrop, X (>=36x36) ed Escape */}
      {chat.isChatOpen && (
        <div
          style={backdropStyle}
          onClick={chat.closeChat}
          className="modal-backdrop z-50 bg-slate-950/55 backdrop-blur-[2px] sm:justify-end"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Chat della stanza"
            className="modal-card w-[min(94vw,22rem)] h-[min(26rem,100%)] bg-slate-900/98 border border-slate-700/90 rounded-2xl shadow-2xl backdrop-blur"
          >
            {/* Intestazione compatta */}
            <div className="modal-header px-3.5 py-2 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="text-xs font-extrabold uppercase tracking-wider text-white truncate">
                  Chat Stanza
                </span>
                <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">
                  ({roomCode})
                </span>
              </div>
              <button
                type="button"
                onClick={chat.closeChat}
                aria-label="Chiudi chat"
                className="modal-close-btn rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Elenco messaggi (plain text puro React, zero HTML raw) */}
            <div className="modal-body thin-scroll px-3 py-2.5 space-y-2">
            {chat.messages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center px-4">
                <p className="text-xs text-slate-500">
                  Nessun messaggio ancora. Scrivi in chat per negoziare o bluffare con gli altri
                  generali!
                </p>
              </div>
            ) : (
              chat.messages.map((msg) => {
                const isMine = msg.seatId === mySeatId;
                return (
                  <div
                    key={msg.id}
                    className={`rounded-xl px-2.5 py-1.5 border text-xs ${
                      isMine
                        ? 'bg-sky-950/45 border-sky-500/30 ml-4'
                        : 'bg-slate-950/70 border-slate-800 mr-4'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
                          style={{ backgroundColor: getColorHex(msg.color) }}
                        />
                        <span className="font-bold text-slate-100 truncate">
                          {msg.name}
                          {isMine ? ' (Tu)' : ''}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-500 shrink-0">
                        {formatHHMM(msg.timestamp)}
                      </span>
                    </div>
                    <p className="text-slate-200 whitespace-pre-wrap break-words leading-snug">
                      {msg.text}
                    </p>
                  </div>
                );
              })
            )}
            <div ref={listEndRef} />
          </div>

          {/* Eventuale errore di validazione / rate limit */}
          {chat.sendError && (
            <div className="shrink-0 px-3 py-1.5 bg-rose-500/15 border-t border-rose-500/30 text-[11px] text-rose-200">
              {chat.sendError}
            </div>
          )}

          {/* Barra di invio comoda per il pollice (text-base su mobile evita auto-zoom iOS Safari) */}
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="shrink-0 p-2 bg-slate-950/85 border-t border-slate-800 flex items-center gap-1.5"
          >
            <div className="relative flex-1 min-w-0">
              <input
                ref={inputRef}
                type="text"
                value={draft}
                maxLength={MAX_CHAT_MESSAGE_LENGTH}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Scrivi un messaggio..."
                className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-3 pr-9 py-2 text-base sm:text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
              />
              {draft.length >= 240 && (
                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-400">
                  {MAX_CHAT_MESSAGE_LENGTH - draft.length}
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={!draft.trim() || isSending}
              aria-label="Invia messaggio"
              className="w-10 h-10 shrink-0 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 flex items-center justify-center shadow transition"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
          </aside>
        </div>
      )}
    </>
  );
};
