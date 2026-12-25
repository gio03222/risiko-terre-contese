import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type {
  GameAction,
  GameEvent,
  InitialPlacementMode,
  PlayerColor,
  PlayerGameView,
  RoomPublicState,
  TerritoryId,
} from '@risiko/shared';
import { ChatPanel } from './components/ChatPanel';
import { DebugPanel } from './components/DebugPanel';
import type { CombatRollBatch } from './components/DiceOverlay';
import { GameTable } from './components/GameTable';
import { LobbyView } from './components/LobbyView';
import { MapBoard, type MarkerOverride } from './components/MapBoard';
import { CommsProvider, type CommsParticipant } from './context/CommsContext';
import type { ChatSocketLike } from './hooks/useRoomChat';
import type { VoiceSocketLike } from './hooks/useVoiceChat';
import {
  clearSavedSession,
  loadSavedPlayerName,
  loadSavedSession,
  savePlayerName,
  saveSession,
  socket,
} from './lib/socket';

export const App: React.FC = () => {
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const urlRoomCode = urlParams.get('room') ?? '';
  const urlDebug = urlParams.get('debug') === '1';

  const [connected, setConnected] = useState(socket.connected);
  const [room, setRoom] = useState<RoomPublicState | null>(null);
  const [game, setGame] = useState<PlayerGameView | null>(null);
  const [mySeatId, setMySeatId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [standaloneDebug, setStandaloneDebug] = useState<boolean>(urlDebug && !urlRoomCode);

  // Stato univoco dell'ultimo lancio dadi / conquista: consumato una sola volta per batchId
  const [combatBatch, setCombatBatch] = useState<CombatRollBatch | null>(null);
  const lastSeenRollIdRef = useRef<number>(0);

  const [debugSelected, setDebugSelected] = useState<TerritoryId | null>(null);
  const [debugOverrides, setDebugOverrides] = useState<
    Partial<Record<TerritoryId, MarkerOverride>>
  >({});

  const commsParticipants = useMemo<CommsParticipant[]>(
    () =>
      room
        ? room.seats.map((s) => ({
            seatId: s.seatId,
            name: s.name,
            color: s.color,
            isBot: s.isBot,
            connected: s.connected,
          }))
        : [],
    [room]
  );

  const showTransientError = (msg: string) => {
    setErrorMsg(msg);
    setTimeout(() => {
      setErrorMsg((cur) => (cur === msg ? null : cur));
    }, 4200);
  };

  const handleConsumeCombatBatch = useCallback((batchId: number) => {
    if (batchId > lastSeenRollIdRef.current) {
      lastSeenRollIdRef.current = batchId;
    }
    setCombatBatch((cur) => (cur && cur.batchId === batchId ? null : cur));
  }, []);

  useEffect(() => {
    const attemptResume = () => {
      const saved = loadSavedSession();
      if (!saved) return;
      if (
        urlRoomCode &&
        saved.roomCode.toUpperCase() !== urlRoomCode.trim().toUpperCase() &&
        `RISK-${urlRoomCode.trim().toUpperCase()}` !== saved.roomCode.toUpperCase()
      ) {
        return;
      }
      socket.emit(
        'session:resume',
        { roomCode: saved.roomCode, sessionToken: saved.sessionToken },
        (res) => {
          if (res.ok) {
            // Segna eventuale lancio storico come già visto così non si riapre al reload!
            if (res.data.game?.lastDiceRoll?.id) {
              lastSeenRollIdRef.current = Math.max(
                lastSeenRollIdRef.current,
                res.data.game.lastDiceRoll.id
              );
            }
            setMySeatId(res.data.seatId);
            setRoom(res.data.room);
            setGame(res.data.game);
            setStandaloneDebug(false);
          } else {
            clearSavedSession();
          }
        }
      );
    };

    const onConnect = () => {
      setConnected(true);
      attemptResume();
    };
    const onDisconnect = () => {
      setConnected(false);
    };
    const onRoomState = (nextRoom: RoomPublicState) => {
      setRoom(nextRoom);
      if (nextRoom.status === 'LOBBY') {
        setGame(null);
        setCombatBatch(null);
        lastSeenRollIdRef.current = 0;
      }
    };
    const onGameState = (nextView: PlayerGameView) => {
      if (nextView.phase === 'INITIAL_PLACEMENT' && nextView.turnNumber === 0) {
        lastSeenRollIdRef.current = 0;
        setCombatBatch(null);
      }
      setGame(nextView);
    };
    const onGameEvents = (events: GameEvent[]) => {
      const newRolls = events
        .filter((ev): ev is Extract<GameEvent, { type: 'DICE_ROLLED' }> => ev.type === 'DICE_ROLLED')
        .map((ev) => ev.roll)
        .filter((roll) => roll.id > lastSeenRollIdRef.current);

      if (newRolls.length > 0) {
        const finalRoll = newRolls[newRolls.length - 1];
        lastSeenRollIdRef.current = finalRoll.id;
        const totalAttackerLosses = newRolls.reduce((s, r) => s + r.attackerLosses, 0);
        const totalDefenderLosses = newRolls.reduce((s, r) => s + r.defenderLosses, 0);
        setCombatBatch({
          batchId: finalRoll.id,
          finalRoll,
          rollCount: newRolls.length,
          totalAttackerLosses,
          totalDefenderLosses,
        });
      }
    };
    const onKicked = (reason: string) => {
      clearSavedSession();
      setRoom(null);
      setGame(null);
      setCombatBatch(null);
      setMySeatId(null);
      showTransientError(reason);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', onRoomState);
    socket.on('game:state', onGameState);
    socket.on('game:events', onGameEvents);
    socket.on('room:kicked', onKicked);

    if (socket.connected) {
      attemptResume();
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room:state', onRoomState);
      socket.off('game:state', onGameState);
      socket.off('game:events', onGameEvents);
      socket.off('room:kicked', onKicked);
    };
  }, [urlRoomCode]);

  const handleCreateRoom = (name: string) => {
    savePlayerName(name);
    socket.emit('room:create', { name }, (res) => {
      if (!res.ok) {
        showTransientError(res.error);
        return;
      }
      saveSession({
        roomCode: res.data.roomCode,
        seatId: res.data.seatId,
        sessionToken: res.data.sessionToken,
      });
      setMySeatId(res.data.seatId);
      setRoom(res.data.room);
      setErrorMsg(null);
    });
  };

  const handleJoinRoom = (roomCode: string, name: string) => {
    savePlayerName(name);
    socket.emit('room:join', { roomCode, name }, (res) => {
      if (!res.ok) {
        showTransientError(res.error);
        return;
      }
      saveSession({
        roomCode: res.data.roomCode,
        seatId: res.data.seatId,
        sessionToken: res.data.sessionToken,
      });
      setMySeatId(res.data.seatId);
      setRoom(res.data.room);
      setErrorMsg(null);
    });
  };

  const handleLeaveRoom = () => {
    socket.emit('room:leave', () => {
      clearSavedSession();
      setRoom(null);
      setGame(null);
      setCombatBatch(null);
      setMySeatId(null);
    });
  };

  const handleAction = (action: GameAction) => {
    // Se il giocatore compie uno spostamento o termina la fase/turno, chiudi e consuma subito l'eventuale popup dadi/conquista
    if (
      action.type === 'MOVE_AFTER_CONQUEST' ||
      action.type === 'END_ATTACK' ||
      action.type === 'FORTIFY' ||
      action.type === 'SKIP_FORTIFY' ||
      action.type === 'END_TURN'
    ) {
      setCombatBatch(null);
    }

    socket.emit('game:action', action, (res) => {
      if (!res.ok) {
        showTransientError(res.error);
      }
    });
  };

  // Modalità Debug Mappa standalone (?debug=1 senza stanza attiva)
  if (standaloneDebug && !room) {
    return (
      <div className="w-full h-full flex flex-col bg-slate-950 overflow-hidden">
        <header className="shrink-0 bg-slate-900 border-b border-slate-800 px-4 py-2.5 flex items-center justify-between z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStandaloneDebug(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Torna alla Lobby
            </button>
            <span className="font-display text-lg text-amber-400">
              Terre Contese — Modalità Debug Mappa
            </span>
          </div>
          <span className="text-xs text-slate-400 hidden sm:inline">
            Verifica 42 territori, 83 confini (terra/mare/wrap) e coordinate marker (x, y)
          </span>
        </header>
        <div className="relative flex-1 min-h-0">
          <MapBoard
            selectedTerritory={debugSelected}
            highlightedTargets={new Set()}
            onTerritoryClick={(id) => setDebugSelected(id)}
            debugMode={true}
            markerOverrides={debugOverrides}
            onDebugMarkerMove={(id, x, y) =>
              setDebugOverrides((prev) => ({ ...prev, [id]: { x, y } }))
            }
          />
          <DebugPanel
            overrides={debugOverrides}
            selectedTerritory={debugSelected}
            onSelectTerritory={(id) => setDebugSelected(id)}
            onUpdateCoord={(id, x, y) =>
              setDebugOverrides((prev) => ({ ...prev, [id]: { x, y } }))
            }
            onReset={() => setDebugOverrides({})}
          />
        </div>
      </div>
    );
  }

  return (
    <CommsProvider
      socket={socket as unknown as ChatSocketLike & VoiceSocketLike}
      roomCode={room?.roomCode ?? null}
      mySeatId={mySeatId}
      participants={commsParticipants}
    >
      {room && room.status === 'IN_GAME' && game ? (
        <GameTable
          room={room}
          game={game}
          combatBatch={combatBatch}
          onConsumeCombatBatch={handleConsumeCombatBatch}
          debugEnabledInUrl={urlDebug}
          errorToast={errorMsg}
          onAction={handleAction}
          onBotTakeover={(seatId) => {
            socket.emit('host:botTakeover', { seatId }, (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onBackToLobby={() => {
            socket.emit('lobby:backToLobby', (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onLeaveRoom={handleLeaveRoom}
        />
      ) : (
        <LobbyView
          connected={connected}
          room={room}
          mySeatId={mySeatId}
          initialJoinCode={urlRoomCode}
          savedName={loadSavedPlayerName()}
          errorMsg={errorMsg}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onLeaveRoom={handleLeaveRoom}
          onSetColor={(color: PlayerColor) => {
            socket.emit('lobby:setColor', { color }, (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onSetAutoMaxDefense={(autoMaxDefense: boolean) => {
            socket.emit('lobby:setAutoMaxDefense', { autoMaxDefense }, (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onAddBot={() => {
            socket.emit('lobby:addBot', (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onRemoveSeat={(seatId: string) => {
            socket.emit('lobby:removeSeat', { seatId }, (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onToggleMinThree={(minThreeReinforcement: boolean) => {
            socket.emit('lobby:updateSettings', { minThreeReinforcement }, (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onSetInitialPlacementMode={(initialPlacementMode: InitialPlacementMode) => {
            socket.emit('lobby:updateSettings', { initialPlacementMode }, (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onStartGame={() => {
            socket.emit('lobby:start', (res) => {
              if (!res.ok) showTransientError(res.error);
            });
          }}
          onOpenStandaloneDebug={() => setStandaloneDebug(true)}
        />
      )}
      <ChatPanel />
    </CommsProvider>
  );
};
