import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  ChevronRight,
  FastForward,
  Flag,
  Globe,
  Layers,
  LogOut,
  Mic,
  MicOff,
  Minus,
  ScrollText,
  Settings,
  Shield,
  SkipForward,
  Smartphone,
  Sparkles,
  Swords,
  Target,
  Trophy,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  ADJACENCY,
  PLAYER_COLOR_META,
  TERRITORY_BY_ID,
  calculateBlitzOdds,
  getSingleRollOdds,
  hasValidTris,
  maxAttackerDice,
  maxDefenderDice,
  type BotSpeed,
  type GameAction,
  type PlayerColor,
  type PlayerGameView,
  type PlayerSkin,
  type RoomPublicState,
  type TerritoryId,
} from '@risiko/shared';
import { useComms } from '../context/CommsContext';
import {
  getContrastTextHex,
  useMapFeedback,
  type GameEventsPacket,
} from '../hooks/useMapFeedback';
import {
  loadTablePreferences,
  saveTablePreferences,
  type TablePreferences,
} from '../lib/tablePrefs';
import { useShakeToRoll } from '../lib/useShake';
import { ChatToggleButton } from './ChatPanel';
import { DebugPanel } from './DebugPanel';
import { DefenseChoiceModal } from './DefenseChoiceModal';
import { DiceOverlay, type CombatRollBatch } from './DiceOverlay';
import { Die3D } from './Die3D';
import { MapBoard, type MarkerOverride } from './MapBoard';
import {
  CardsModal,
  ContinentsModal,
  GameOverModal,
  LogModal,
  ObjectiveModal,
  SkipTrisConfirmModal,
  TableSettingsModal,
} from './OverlayPanels';
import { VoiceControls } from './VoiceControls';

interface GameTableProps {
  room: RoomPublicState;
  roomSkins: Record<string, PlayerSkin>;
  game: PlayerGameView;
  combatBatch: CombatRollBatch | null;
  eventsPacket: GameEventsPacket | null;
  onConsumeCombatBatch: (batchId: number) => void;
  debugEnabledInUrl: boolean;
  errorToast: string | null;
  onAction: (action: GameAction) => void;
  onBotTakeover: (seatId: string) => void;
  onFastForwardBot: () => void;
  onSetBotSpeed: (speed: BotSpeed) => void;
  onBackToLobby: () => void;
  onLeaveRoom: () => void;
}

const TURN_STAGES = [
  { key: 'reinforce', labelFull: 'Rinforzo', labelShort: '1 Rinf' },
  { key: 'attack', labelFull: 'Attacco', labelShort: '2 Att' },
  { key: 'fortify', labelFull: 'Spostamento', labelShort: '3 Spost' },
] as const;

export const GameTable: React.FC<GameTableProps> = ({
  room,
  roomSkins,
  game,
  combatBatch,
  eventsPacket,
  onConsumeCombatBatch,
  debugEnabledInUrl,
  errorToast,
  onAction,
  onBotTakeover,
  onFastForwardBot,
  onSetBotSpeed,
  onBackToLobby,
  onLeaveRoom,
}) => {
  const [selectedFrom, setSelectedFrom] = useState<TerritoryId | null>(null);
  const [selectedTo, setSelectedTo] = useState<TerritoryId | null>(null);
  const [attackDice, setAttackDice] = useState<1 | 2 | 3>(3);
  const [blitzStopAt, setBlitzStopAt] = useState<number>(1);
  const [sliderCount, setSliderCount] = useState<number>(1);
  const [quickTapPlace, setQuickTapPlace] = useState<boolean>(false);
  const [isDiceRolling, setIsDiceRolling] = useState<boolean>(false);

  const [openModal, setOpenModal] = useState<
    'objective' | 'cards' | 'continents' | 'log' | 'settings' | null
  >(null);
  const [confirmSkipTrisOpen, setConfirmSkipTrisOpen] = useState(false);
  const [hideGameOverModal, setHideGameOverModal] = useState(false);

  const [tablePrefs, setTablePrefs] = useState<TablePreferences>(() => loadTablePreferences());
  const [mutedBannerForMatch, setMutedBannerForMatch] = useState(false);

  const updateTablePrefs = useCallback((patch: Partial<TablePreferences>) => {
    setTablePrefs((prev) => {
      const next = { ...prev, ...patch };
      saveTablePreferences(next);
      return next;
    });
  }, []);

  // Reset del silenziamento per-partita quando cambia stanza o inizia una nuova partita
  useEffect(() => {
    setMutedBannerForMatch(false);
  }, [room.roomCode]);

  useEffect(() => {
    if (game.phase === 'INITIAL_PLACEMENT' && game.turnNumber === 0) {
      setMutedBannerForMatch(false);
    }
  }, [game.phase, game.turnNumber]);

  const [debugOpen, setDebugOpen] = useState(debugEnabledInUrl);
  const [markerOverrides, setMarkerOverrides] = useState<
    Partial<Record<TerritoryId, MarkerOverride>>
  >({});

  const { voice } = useComms();
  const voicePeerBySeat = useMemo(
    () => new Map(voice.voicePeers.map((vp) => [vp.seatId, vp])),
    [voice.voicePeers]
  );

  const myPlayer = game.players.find((p) => p.id === game.myPlayerId);
  const activePlayer = game.players.find((p) => p.id === game.currentTurnPlayerId);
  const isMyTurn = Boolean(game.myPlayerId && game.myPlayerId === game.currentTurnPlayerId);
  const isHost = room.hostSeatId === game.myPlayerId;

  const isSimultaneousSetup =
    game.phase === 'INITIAL_PLACEMENT' && game.settings.initialPlacementMode === 'simultaneous';
  const canActInInitialSetup = isSimultaneousSetup
    ? Boolean(myPlayer && !myPlayer.eliminated)
    : isMyTurn;

  const readyPlayersCount = useMemo(
    () => game.players.filter((p) => p.initialPlacementDone).length,
    [game.players]
  );

  const playerColorById = useMemo(() => {
    const map: Record<string, PlayerColor> = {};
    for (const p of game.players) {
      map[p.id] = p.color;
    }
    return map;
  }, [game.players]);

  const effectiveSkinsByPlayerId = useMemo(() => {
    const out: Record<string, PlayerSkin> = {};
    for (const [pid, skin] of Object.entries(roomSkins)) {
      if (!skin || skin.kind === 'classic') continue;
      if (pid === game.myPlayerId || tablePrefs.showOpponentSkins) {
        out[pid] = skin;
      }
    }
    return out;
  }, [roomSkins, game.myPlayerId, tablePrefs.showOpponentSkins]);

  const {
    bubbles: mapDeltaBubbles,
    pulses: mapPulses,
    activeArrows: mapActiveArrows,
    activeMoveArrows: mapActiveMoveArrows,
  } = useMapFeedback({
    territories: game.territories,
    playerColorById,
    currentTurnPlayerId: game.currentTurnPlayerId,
    phase: game.phase,
    fortifyUsedThisTurn: game.fortifyUsedThisTurn,
    pendingConquest: game.pendingConquest,
    eventsPacket,
  });

  const previewAttackArrow = useMemo(() => {
    if (!isMyTurn || game.phase !== 'ATTACK' || !selectedFrom || !selectedTo || !myPlayer) {
      return null;
    }
    return {
      from: selectedFrom,
      to: selectedTo,
      colorHex: PLAYER_COLOR_META[myPlayer.color].hex,
    };
  }, [isMyTurn, game.phase, selectedFrom, selectedTo, myPlayer]);

  const previewMoveArrow = useMemo(() => {
    // 1. Anteprima spostamento post-conquista (mentre scelgo o mentre un altro giocatore sceglie quante armate far entrare)
    if (game.phase === 'CONQUEST_MOVE' && game.pendingConquest) {
      const pc = game.pendingConquest;
      const moverId = game.territories[pc.from]?.ownerId ?? game.currentTurnPlayerId;
      const moverColor = playerColorById[moverId];
      const colorHex = moverColor ? PLAYER_COLOR_META[moverColor].hex : '#f59e0b';
      const clamped = Math.max(pc.minArmies, Math.min(pc.maxArmies, sliderCount));
      return {
        from: pc.from,
        to: pc.to,
        colorHex,
        textHex: getContrastTextHex(colorHex),
        count: isMyTurn ? clamped : undefined,
      };
    }

    // 2. Anteprima spostamento strategico (Fase 3 FORTIFY)
    if (
      isMyTurn &&
      game.phase === 'FORTIFY' &&
      !game.fortifyUsedThisTurn &&
      selectedFrom &&
      selectedTo &&
      myPlayer
    ) {
      const colorHex = PLAYER_COLOR_META[myPlayer.color].hex;
      const maxMovable = Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1);
      const clamped = Math.max(1, Math.min(maxMovable, sliderCount));
      return {
        from: selectedFrom,
        to: selectedTo,
        colorHex,
        textHex: getContrastTextHex(colorHex),
        count: clamped,
      };
    }

    return null;
  }, [
    game.phase,
    game.pendingConquest,
    game.territories,
    game.currentTurnPlayerId,
    game.fortifyUsedThisTurn,
    playerColorById,
    isMyTurn,
    selectedFrom,
    selectedTo,
    myPlayer,
    sliderCount,
  ]);

  // Reset selezione quando cambia fase o giocatore di turno
  useEffect(() => {
    if (!isSimultaneousSetup) {
      setSelectedFrom(null);
      setSelectedTo(null);
    }
  }, [game.phase, game.currentTurnPlayerId, isSimultaneousSetup]);

  // Aggiorna lo slider per CONQUEST_MOVE su ogni nuova conquista senza residui da azioni precedenti
  useEffect(() => {
    if (game.phase === 'CONQUEST_MOVE' && game.pendingConquest) {
      setSliderCount(game.pendingConquest.maxArmies);
    }
  }, [
    game.phase,
    game.pendingConquest?.from,
    game.pendingConquest?.to,
    game.pendingConquest?.minArmies,
    game.pendingConquest?.maxArmies,
  ]);

  // Se il giocatore ha >= 5 carte all'inizio della propria fase REINFORCE, apri subito il pannello Carte
  useEffect(() => {
    if (isMyTurn && game.phase === 'REINFORCE' && game.myHand.length >= 5) {
      setOpenModal('cards');
    }
  }, [isMyTurn, game.phase, game.myHand.length]);

  useEffect(() => {
    if (game.phase === 'GAME_OVER') {
      setHideGameOverModal(false);
    }
  }, [game.phase]);

  // Bersagli evidenziati sulla mappa
  const highlightedTargets = useMemo(() => {
    const s = new Set<TerritoryId>();
    if (!isMyTurn || !selectedFrom) return s;

    if (game.phase === 'ATTACK') {
      for (const n of ADJACENCY[selectedFrom]) {
        if (game.territories[n]?.ownerId !== game.myPlayerId) {
          s.add(n);
        }
      }
    } else if (game.phase === 'FORTIFY' && !game.fortifyUsedThisTurn) {
      for (const n of ADJACENCY[selectedFrom]) {
        if (game.territories[n]?.ownerId === game.myPlayerId) {
          s.add(n);
        }
      }
    }
    return s;
  }, [
    isMyTurn,
    selectedFrom,
    game.phase,
    game.territories,
    game.myPlayerId,
    game.fortifyUsedThisTurn,
  ]);

  const handleTerritoryClick = (id: TerritoryId) => {
    if (debugOpen) {
      setSelectedFrom(id);
      return;
    }

    const terr = game.territories[id];
    if (!terr) return;

    if (game.phase === 'INITIAL_PLACEMENT') {
      if (!canActInInitialSetup || myPlayer?.initialPlacementDone) return;
      if (terr.ownerId !== game.myPlayerId) return;
      if (quickTapPlace && (myPlayer?.reserveArmies ?? 0) > 0) {
        onAction({ type: 'PLACE_INITIAL', territory: id, count: 1 });
      } else {
        setSelectedFrom(id);
        setSliderCount(Math.max(1, Math.min(3, myPlayer?.reserveArmies ?? 1)));
      }
      return;
    }

    if (!isMyTurn) return;

    if (game.phase === 'REINFORCE') {
      if (terr.ownerId !== game.myPlayerId) return;
      if (game.myHand.length >= 5) {
        setOpenModal('cards');
        return;
      }
      if (quickTapPlace && (myPlayer?.reserveArmies ?? 0) > 0) {
        onAction({ type: 'PLACE_REINFORCEMENT', territory: id, count: 1 });
      } else {
        setSelectedFrom(id);
        setSliderCount(Math.max(1, myPlayer?.reserveArmies ?? 1));
      }
      return;
    }

    if (game.phase === 'ATTACK') {
      if (terr.ownerId === game.myPlayerId) {
        if (terr.armies >= 2) {
          setSelectedFrom(id);
          setSelectedTo(null);
          setAttackDice(maxAttackerDice(terr.armies) as 1 | 2 | 3);
          setBlitzStopAt(1);
        } else {
          setSelectedFrom(null);
          setSelectedTo(null);
        }
      } else if (selectedFrom && highlightedTargets.has(id)) {
        setSelectedTo(id);
        const maxD = maxAttackerDice(game.territories[selectedFrom].armies) as 1 | 2 | 3;
        // Preserva eventuale scelta manuale (es. 1 o 2 dadi), limitandola solo al massimo consentito dalle armate
        setAttackDice((prev) => Math.min(prev, maxD) as 1 | 2 | 3);
      }
      return;
    }

    if (game.phase === 'FORTIFY' && !game.fortifyUsedThisTurn) {
      if (terr.ownerId !== game.myPlayerId) return;
      if (!selectedFrom) {
        if (terr.armies >= 2) {
          setSelectedFrom(id);
          setSelectedTo(null);
        }
      } else if (id === selectedFrom) {
        setSelectedFrom(null);
        setSelectedTo(null);
      } else if (highlightedTargets.has(id)) {
        setSelectedTo(id);
        setSliderCount(Math.max(1, game.territories[selectedFrom].armies - 1));
      } else if (terr.armies >= 2) {
        setSelectedFrom(id);
        setSelectedTo(null);
      }
    }
  };

  // Mantieni attackDice valido se le armate su selectedFrom calano dopo un lancio
  useEffect(() => {
    if (game.phase === 'ATTACK' && selectedFrom) {
      const fromTerr = game.territories[selectedFrom];
      if (!fromTerr || fromTerr.ownerId !== game.myPlayerId || fromTerr.armies < 2) {
        setSelectedFrom(null);
        setSelectedTo(null);
      } else {
        const maxD = maxAttackerDice(fromTerr.armies) as 1 | 2 | 3;
        if (attackDice > maxD) setAttackDice(maxD);
        const maxStop = Math.max(1, fromTerr.armies - 1);
        if (blitzStopAt > maxStop) setBlitzStopAt(maxStop);
        if (selectedTo && game.territories[selectedTo]?.ownerId === game.myPlayerId) {
          if (game.territories[selectedTo].armies >= 2) {
            setSelectedFrom(selectedTo);
            setAttackDice(maxAttackerDice(game.territories[selectedTo].armies) as 1 | 2 | 3);
            setBlitzStopAt(1);
          }
          setSelectedTo(null);
        }
      }
    }
  }, [
    game.territories,
    game.phase,
    selectedFrom,
    selectedTo,
    attackDice,
    blitzStopAt,
    game.myPlayerId,
  ]);

  const canRollAttackNow = Boolean(
    isMyTurn && game.phase === 'ATTACK' && selectedFrom && selectedTo && !isDiceRolling
  );

  const launchSingleAttack = useCallback(() => {
    if (!canRollAttackNow || !selectedFrom || !selectedTo) return;
    onAction({
      type: 'ATTACK',
      from: selectedFrom,
      to: selectedTo,
      dice: attackDice,
      blitz: false,
    });
  }, [canRollAttackNow, selectedFrom, selectedTo, attackDice, onAction]);

  // Supporto Shake su mobile durante la preparazione del lancio d'attacco
  const { shakeSupported, shakePermission, requestShakePermission } = useShakeToRoll({
    enabled: canRollAttackNow,
    onShake: launchSingleAttack,
  });

  const myHandHasTris = useMemo(
    () => hasValidTris(game.myHand.map((c) => c.id)),
    [game.myHand]
  );

  const hasUnplayedTrisReady = Boolean(
    isMyTurn &&
      game.phase === 'REINFORCE' &&
      (myPlayer?.reserveArmies ?? 0) === 0 &&
      game.myHand.length < 5 &&
      myHandHasTris
  );

  // Al termine dell'ultimo piazzamento (reserve > 0 -> 0) con tris disponibile, apri subito la conferma compatta
  const prevReserveRef = useRef<number>(myPlayer?.reserveArmies ?? 0);
  useEffect(() => {
    const curReserve = myPlayer?.reserveArmies ?? 0;
    const prevReserve = prevReserveRef.current;
    prevReserveRef.current = curReserve;

    if (
      prevReserve > 0 &&
      curReserve === 0 &&
      isMyTurn &&
      game.phase === 'REINFORCE' &&
      game.myHand.length < 5 &&
      myHandHasTris &&
      openModal !== 'cards'
    ) {
      setConfirmSkipTrisOpen(true);
    }
  }, [myPlayer?.reserveArmies, isMyTurn, game.phase, game.myHand.length, myHandHasTris, openModal]);

  // Chiudi la conferma salto tris se si esce dalla fase REINFORCE o non c'è più un tris
  useEffect(() => {
    if (!hasUnplayedTrisReady) {
      setConfirmSkipTrisOpen(false);
    }
  }, [hasUnplayedTrisReady]);

  const requestEndReinforce = useCallback(() => {
    if (hasUnplayedTrisReady) {
      setConfirmSkipTrisOpen(true);
      return;
    }
    onAction({ type: 'END_REINFORCE' });
  }, [hasUnplayedTrisReady, onAction]);

  const activeStageIndex =
    game.phase === 'REINFORCE'
      ? 0
      : game.phase === 'ATTACK' ||
          game.phase === 'DEFENSE_CHOICE' ||
          game.phase === 'CONQUEST_MOVE'
        ? 1
        : game.phase === 'FORTIFY'
          ? 2
          : -1;

  const currentBotSpeed: BotSpeed = game.settings.botSpeed ?? room.settings.botSpeed ?? 'normal';

  // Controllo Blitz disabilitato se il difensore selezionato ha scelta manuale attiva (>=2 armate, umano, connesso)
  const targetDefenderManualChoice = useMemo(() => {
    if (!selectedTo) return false;
    const toTerr = game.territories[selectedTo];
    if (!toTerr || toTerr.armies < 2) return false;
    const defPlayer = game.players.find((p) => p.id === toTerr.ownerId);
    if (!defPlayer) return false;
    return !defPlayer.autoMaxDefense && !defPlayer.isBot && defPlayer.connected;
  }, [selectedTo, game.territories, game.players]);

  // Statistiche esatte singolo lancio + Blitz (regole italiane: difesa fino a 3 dadi, pareggio al difensore)
  const liveCombatOdds = useMemo(() => {
    if (
      !tablePrefs.showAttackOdds ||
      game.phase !== 'ATTACK' ||
      !selectedFrom ||
      !selectedTo
    ) {
      return null;
    }
    const fromArmies = game.territories[selectedFrom]?.armies ?? 0;
    const toArmies = game.territories[selectedTo]?.armies ?? 0;
    if (fromArmies < 2 || toArmies < 1) return null;

    const effAttD = Math.min(attackDice, maxAttackerDice(fromArmies)) as 1 | 2 | 3;
    const effDefD = maxDefenderDice(toArmies) as 1 | 2 | 3;
    const effStop = Math.max(1, Math.min(fromArmies - 1, blitzStopAt));

    const single = getSingleRollOdds(effAttD, effDefD);
    const blitz = calculateBlitzOdds(fromArmies, toArmies, {
      maxAttackerDiceChosen: effAttD,
      stopAtArmies: effStop,
    });

    return { single, blitz, effAttD, effDefD, effStop };
  }, [
    tablePrefs.showAttackOdds,
    game.phase,
    game.territories,
    selectedFrom,
    selectedTo,
    attackDice,
    blitzStopAt,
  ]);

  const remainingInitialSlice = Math.min(
    3 - game.initialPlacedThisSlice,
    myPlayer?.reserveArmies ?? 0
  );

  return (
    <div className="w-full h-full flex flex-col bg-[#3b6e78] overflow-hidden">
      {/* BARRA SUPERIORE COMPATTA (1 riga fissa su telefono in orizzontale, safe-area interna) */}
      <header className="safe-header landscape-header shrink-0 bg-slate-900/95 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 z-20">
        {/* Lista pill giocatori in ordine di turno (scroll orizzontale nascosto se > 3) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-1 min-w-0 py-0.5">
          <span className="hidden md:inline-block whitespace-nowrap shrink-0 font-mono text-xs font-bold text-amber-400 mr-0.5">
            {room.roomCode}
          </span>
          {game.settings.gameMode === 'duel' && (
            <span className="px-1.5 py-0.5 rounded-md bg-purple-500/20 border border-purple-400/40 text-[10px] font-extrabold text-purple-200 shrink-0 whitespace-nowrap">
              1v1
            </span>
          )}
          {game.players.map((p) => {
            const meta = PLAYER_COLOR_META[p.color];
            const isCurrent =
              !isSimultaneousSetup &&
              p.id === game.currentTurnPlayerId &&
              game.phase !== 'GAME_OVER';
            const isReadyInSimSetup = isSimultaneousSetup && p.initialPlacementDone;
            const isMe = p.id === game.myPlayerId;
            const isSpeaking = !p.isBot && voice.speakingSeatIds.has(p.id);
            const voicePeer = !p.isBot ? voicePeerBySeat.get(p.id) : undefined;

            return (
              <div
                key={p.id}
                className={`px-2.5 py-1 rounded-xl border text-xs flex items-center gap-1.5 shrink-0 transition ${
                  p.eliminated
                    ? 'opacity-35 line-through border-slate-800 bg-slate-950'
                    : isSpeaking
                      ? 'bg-slate-800 border-emerald-400 ring-1 ring-emerald-400/80 shadow-[0_0_10px_rgba(52,211,153,0.35)]'
                      : isCurrent
                        ? 'bg-slate-800 border-amber-400 ring-1 ring-amber-400/60 shadow'
                        : isReadyInSimSetup
                          ? 'bg-emerald-950/50 border-emerald-500/50'
                          : 'bg-slate-950/70 border-slate-800'
                }`}
              >
                <span
                  className={`w-3 h-3 rounded-full border border-white/60 shrink-0 transition ${
                    isSpeaking
                      ? 'ring-2 ring-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.95)] scale-110'
                      : ''
                  }`}
                  style={{ backgroundColor: meta.hex }}
                />
                <span className="font-bold text-white max-w-[6.5rem] truncate">
                  {p.name}
                  {isMe ? ' (Tu)' : ''}
                </span>
                {voicePeer &&
                  (voicePeer.muted ? (
                    <MicOff
                      className="w-3 h-3 text-rose-400 shrink-0"
                      aria-label="Microfono mutato"
                    />
                  ) : (
                    <Mic
                      className={`w-3 h-3 shrink-0 ${
                        isSpeaking ? 'text-emerald-400' : 'text-emerald-500/80'
                      }`}
                      aria-label="In vocale"
                    />
                  ))}
                {isReadyInSimSetup && (
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-label="Pronto" />
                )}
                {p.isBot && <Bot className="w-3 h-3 text-sky-400 shrink-0" />}
                {!p.connected && !p.isBot && (
                  <WifiOff className="w-3 h-3 text-rose-400 shrink-0" />
                )}
                <span className="text-[11px] text-slate-400 font-mono">
                  {p.territoryCount}T·{p.totalArmies}A·{p.cardCount}C
                </span>
                {isHost && !p.connected && !p.isBot && !p.eliminated && (
                  <button
                    type="button"
                    onClick={() => onBotTakeover(p.id)}
                    title="Affida giocatore disconnesso al Bot IA"
                    className="ml-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 text-[10px] font-bold"
                  >
                    →Bot
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Mini-stepper 3 fasi + Vocale + Difesa Auto + Impostazioni + Debug/Esci */}
        <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          {game.phase === 'INITIAL_PLACEMENT' ? (
            <div className="h-6 sm:h-7 px-2.5 rounded-xl bg-slate-800 border border-slate-700 text-[11px] font-bold text-slate-100 flex items-center gap-1.5">
              <span className={isSimultaneousSetup ? 'text-emerald-400' : 'text-amber-400'}>
                Piazzamento
              </span>
              {isSimultaneousSetup && (
                <span className="text-slate-300 font-mono text-[10px]">
                  {readyPlayersCount}/{game.players.length}
                </span>
              )}
            </div>
          ) : game.phase === 'GAME_OVER' ? (
            <div className="h-6 sm:h-7 px-2.5 rounded-xl bg-amber-500/20 border border-amber-400/60 text-[11px] font-extrabold text-amber-300 flex items-center gap-1">
              <Trophy className="w-3.5 h-3.5" /> Fine Partita
            </div>
          ) : (
            <div
              aria-label="Fasi del turno"
              className="h-6 sm:h-7 px-1 rounded-xl bg-slate-950/90 border border-slate-700/80 flex items-center gap-0.5"
            >
              {TURN_STAGES.map((st, idx) => {
                const isActive = idx === activeStageIndex;
                const isDone = activeStageIndex > idx;
                return (
                  <React.Fragment key={st.key}>
                    {idx > 0 && (
                      <ChevronRight className="w-3 h-3 text-slate-600 shrink-0" />
                    )}
                    <span
                      className={`h-5 px-1.5 sm:px-2 rounded-lg text-[10px] sm:text-[11px] leading-none inline-flex items-center gap-1 transition ${
                        isActive
                          ? isMyTurn
                            ? 'bg-amber-500 text-slate-950 font-extrabold shadow-sm'
                            : 'bg-sky-500/25 border border-sky-400/60 text-sky-200 font-bold'
                          : isDone
                            ? 'text-emerald-400/75 font-semibold'
                            : 'text-slate-500 font-medium'
                      }`}
                    >
                      {isDone && <Check className="w-2.5 h-2.5 shrink-0" />}
                      <span className="hidden lg:inline">{st.labelFull}</span>
                      <span className="lg:hidden">{st.labelShort}</span>
                    </span>
                  </React.Fragment>
                );
              })}
            </div>
          )}

          <VoiceControls variant="header" />

          {myPlayer && !myPlayer.eliminated && (
            <button
              type="button"
              onClick={() =>
                onAction({
                  type: 'SET_AUTO_MAX_DEFENSE',
                  autoMaxDefense: !myPlayer.autoMaxDefense,
                })
              }
              title="Impostazione personale: difesa automatica col massimo dei dadi oppure scelta manuale (15s)"
              className={`px-2 sm:px-2.5 py-1 rounded-xl border text-xs font-bold flex items-center gap-1 transition ${
                myPlayer.autoMaxDefense
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">
                {myPlayer.autoMaxDefense ? 'Difesa Auto' : 'Difesa Manuale'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setOpenModal('settings')}
            title="Impostazioni banner battaglia e preferenze tavolo"
            className={`p-1.5 rounded-xl border text-xs transition ${
              openModal === 'settings'
                ? 'bg-amber-500 border-amber-300 text-slate-950'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>

          {debugEnabledInUrl && (
            <button
              type="button"
              onClick={() => setDebugOpen((v) => !v)}
              title="Pannello Debug Mappa"
              className={`p-1.5 rounded-xl border text-xs transition ${
                debugOpen
                  ? 'bg-amber-500 border-amber-300 text-slate-950'
                  : 'bg-slate-800 border-slate-700 text-slate-300'
              }`}
            >
              <Wrench className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onLeaveRoom}
            title="Abbandona tavolo"
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 border border-slate-700 text-slate-300 hover:text-rose-300 transition"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* AREA MAPPA CENTRALE A TUTTO SCHERMO */}
      <main className="relative flex-1 min-h-0 flex flex-col bg-[#3b6e78]">
        <MapBoard
          territories={game.territories}
          playerColorById={playerColorById}
          playerSkinsById={effectiveSkinsByPlayerId}
          selectedTerritory={
            game.phase === 'CONQUEST_MOVE' && game.pendingConquest
              ? game.pendingConquest.from
              : selectedFrom
          }
          secondaryTerritory={
            game.phase === 'CONQUEST_MOVE' && game.pendingConquest
              ? game.pendingConquest.to
              : selectedTo
          }
          highlightedTargets={highlightedTargets}
          deltaBubbles={mapDeltaBubbles}
          territoryPulses={mapPulses}
          activeAttackArrows={mapActiveArrows}
          previewAttackArrow={previewAttackArrow}
          activeMoveArrows={mapActiveMoveArrows}
          previewMoveArrow={previewMoveArrow}
          onTerritoryClick={handleTerritoryClick}
          debugMode={debugOpen}
          markerOverrides={markerOverrides}
          onDebugMarkerMove={(id, x, y) =>
            setMarkerOverrides((prev) => ({ ...prev, [id]: { x, y } }))
          }
        />

        {/* Toast errore eventuale */}
        {errorToast && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold shadow-xl">
            {errorToast}
          </div>
        )}

        {/* Controllo discreto "Avanti veloce" e velocità Bot (1x / 2x / ⚡) durante il turno di un Bot */}
        {activePlayer?.isBot &&
          !isSimultaneousSetup &&
          game.phase !== 'GAME_OVER' &&
          game.phase !== 'DEFENSE_CHOICE' && (
            <div className="safe-right-dock absolute top-2 z-20 flex items-center gap-1 bg-slate-900/92 border border-sky-500/45 rounded-2xl p-1 shadow-xl backdrop-blur">
              <button
                type="button"
                onClick={onFastForwardBot}
                title="Completa subito il turno del Bot corrente (si ferma sempre su difesa manuale)"
                className="px-2.5 py-1 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-extrabold flex items-center gap-1 transition"
              >
                <FastForward className="w-3.5 h-3.5" />
                <span>Veloce</span>
              </button>

              <div
                className="flex items-center rounded-xl bg-slate-950/80 border border-slate-800 p-0.5"
                title={
                  isHost
                    ? 'Velocità turni Bot (1x Normale · 2x Veloce · ⚡ Istantanea)'
                    : 'Velocità turni Bot configurata dall’host'
                }
              >
                {(
                  [
                    { value: 'normal', label: '1x' },
                    { value: 'fast', label: '2x' },
                    { value: 'instant', label: '⚡' },
                  ] as const
                ).map((opt) => {
                  const active = currentBotSpeed === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onSetBotSpeed(opt.value)}
                      className={`px-1.5 py-0.5 rounded-lg text-[10px] font-extrabold transition ${
                        active
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      } ${!isHost ? 'cursor-default' : ''}`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

        {/* Banner / Arena Dadi (compatto non invasivo di default, opzionale nelle impostazioni) */}
        <DiceOverlay
          batch={combatBatch}
          players={game.players}
          myPlayerId={game.myPlayerId}
          enabled={tablePrefs.diceBannerEnabled && !mutedBannerForMatch}
          style={tablePrefs.diceBannerStyle}
          showOpponentCombat={tablePrefs.showOpponentCombatBanner}
          onMuteForMatch={() => setMutedBannerForMatch(true)}
          onRollingChange={setIsDiceRolling}
          onConsume={onConsumeCombatBatch}
        />

        {/* Pannello Debug (?debug=1) */}
        {debugOpen && (
          <DebugPanel
            overrides={markerOverrides}
            selectedTerritory={selectedFrom}
            onSelectTerritory={(id) => setSelectedFrom(id)}
            onUpdateCoord={(id, x, y) =>
              setMarkerOverrides((prev) => ({ ...prev, [id]: { x, y } }))
            }
            onReset={() => setMarkerOverrides({})}
            onClose={() => setDebugOpen(false)}
          />
        )}

        {/* Popup / Banner Scelta Dadi Difesa (15s) */}
        {game.phase === 'DEFENSE_CHOICE' && game.pendingDefense && (
          <DefenseChoiceModal
            pending={game.pendingDefense}
            myPlayerId={game.myPlayerId}
            players={game.players}
            territories={game.territories}
            onChooseDefenseDice={(dice, enableAutoMax) =>
              onAction({ type: 'DEFEND_DICE', dice, enableAutoMax })
            }
          />
        )}

        {/* DOCK VERTICALE SINISTRA (visibile solo su telefono in orizzontale al posto del footer) */}
        <div className="landscape-left-dock absolute top-1/2 -translate-y-1/2 z-20 flex-col gap-1">
          <button
            type="button"
            onClick={() => setOpenModal('objective')}
            title="Obiettivo Segreto"
            className="w-8 h-8 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-amber-400 flex items-center justify-center shadow-lg backdrop-blur"
          >
            <Target className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setOpenModal('cards')}
            title={`Carte (${game.myHand.length})`}
            className={`relative w-8 h-8 rounded-xl border flex items-center justify-center shadow-lg backdrop-blur ${
              myHandHasTris && isMyTurn && game.phase === 'REINFORCE'
                ? 'bg-amber-500/25 border-amber-400 text-amber-300'
                : 'bg-slate-900/90 hover:bg-slate-800 border-slate-700/80 text-amber-400'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold flex items-center justify-center">
              {game.myHand.length}
            </span>
            {hasUnplayedTrisReady && (
              <span
                title="Hai un Tris disponibile!"
                className="absolute -bottom-1 -left-1 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-amber-300 animate-ping"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setOpenModal('continents')}
            title="Bonus Continenti"
            className="w-8 h-8 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-sky-400 flex items-center justify-center shadow-lg backdrop-blur"
          >
            <Globe className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setOpenModal('log')}
            title="Registro Azioni"
            className="w-8 h-8 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-emerald-400 flex items-center justify-center shadow-lg backdrop-blur"
          >
            <ScrollText className="w-4 h-4" />
          </button>

          <ChatToggleButton variant="dock" />

          {game.phase === 'GAME_OVER' && hideGameOverModal && (
            <button
              type="button"
              onClick={() => setHideGameOverModal(false)}
              title="Riepilogo Vittoria"
              className="w-8 h-8 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg"
            >
              <Trophy className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* BOTTONI FASE COMPATTI IN BASSO A DESTRA (visibili solo su telefono in orizzontale) */}
        {isMyTurn && (
          <div className="landscape-phase-actions absolute z-20 items-center gap-1.5">
            {game.phase === 'REINFORCE' &&
              (myPlayer?.reserveArmies ?? 0) === 0 &&
              game.myHand.length < 5 && (
                <button
                  type="button"
                  onClick={requestEndReinforce}
                  className="px-2.5 py-1.5 rounded-full bg-amber-500 text-slate-950 font-extrabold text-[11px] flex items-center gap-1 shadow-lg"
                >
                  <Swords className="w-3.5 h-3.5" /> Attacca
                </button>
              )}

            {game.phase === 'ATTACK' && (
              <button
                type="button"
                onClick={() => onAction({ type: 'END_ATTACK' })}
                className="px-2.5 py-1.5 rounded-full bg-sky-500 text-slate-950 font-extrabold text-[11px] flex items-center gap-1 shadow-lg"
              >
                <SkipForward className="w-3.5 h-3.5" /> Fine Attacco
              </button>
            )}

            {game.phase === 'FORTIFY' && !game.fortifyUsedThisTurn && (
              <button
                type="button"
                onClick={() => onAction({ type: 'SKIP_FORTIFY' })}
                className="px-2.5 py-1.5 rounded-full bg-slate-900/90 border border-slate-600 text-slate-100 font-bold text-[11px] flex items-center gap-1 shadow-lg"
              >
                <SkipForward className="w-3.5 h-3.5" /> Salta
              </button>
            )}

            {(game.phase === 'FORTIFY' || game.phase === 'ATTACK') && (
              <button
                type="button"
                onClick={() => onAction({ type: 'END_TURN' })}
                className="px-2.5 py-1.5 rounded-full bg-amber-500 text-slate-950 font-extrabold text-[11px] flex items-center gap-1 shadow-lg"
              >
                <Flag className="w-3.5 h-3.5" /> Fine
              </button>
            )}
          </div>
        )}

        {/* WIDGET PIAZZAMENTO INIZIALE SIMULTANEO (attivo per tutti i giocatori contemporaneamente) */}
        {isSimultaneousSetup && canActInInitialSetup && !debugOpen && myPlayer && (
          <div className="landscape-banner-wrap safe-bottom-float absolute left-1/2 -translate-x-1/2 z-20 w-[min(95vw,36rem)] pointer-events-none">
            <div className="landscape-banner-pill pointer-events-auto bg-slate-900/95 border border-emerald-400/60 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur space-y-2">
              {myPlayer.initialPlacementDone ? (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-emerald-300 font-bold flex items-center gap-1.5">
                    <Check className="w-4 h-4" /> Schieramento confermato! In attesa degli altri
                    generali...
                  </span>
                  <span className="font-mono font-bold text-slate-300">
                    {readyPlayersCount}/{game.players.length} pronti
                  </span>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-emerald-300">
                        Riserva da schierare: {myPlayer.reserveArmies} armate
                      </span>
                      <span className="text-slate-400 ml-2">
                        {selectedFrom
                          ? `· ${TERRITORY_BY_ID[selectedFrom].name} (${game.territories[selectedFrom]?.armies})`
                          : '· Tocca i tuoi territori'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setQuickTapPlace((v) => !v)}
                        className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold ${
                          quickTapPlace
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        1-Tap +1: {quickTapPlace ? 'ON' : 'OFF'}
                      </button>

                      {myPlayer.reserveArmies === 0 && (
                        <button
                          type="button"
                          onClick={() => onAction({ type: 'CONFIRM_INITIAL_PLACEMENT' })}
                          className="px-3.5 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs flex items-center gap-1 shadow-lg shadow-emerald-500/20"
                        >
                          <Check className="w-3.5 h-3.5" /> Conferma Schieramento
                        </button>
                      )}
                    </div>
                  </div>

                  {selectedFrom &&
                    game.territories[selectedFrom]?.ownerId === game.myPlayerId && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {(game.territories[selectedFrom]?.armies ?? 1) > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              onAction({ type: 'UNDO_INITIAL', territory: selectedFrom, count: 1 })
                            }
                            title="Rimuovi 1 armata da questo territorio"
                            className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-rose-300 font-bold text-xs flex items-center gap-0.5"
                          >
                            <Minus className="w-3 h-3" /> 1
                          </button>
                        )}

                        {myPlayer.reserveArmies > 0 && (
                          <>
                            {[1, 3, 5]
                              .filter((n) => n <= myPlayer.reserveArmies)
                              .map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={() =>
                                    onAction({
                                      type: 'PLACE_INITIAL',
                                      territory: selectedFrom,
                                      count: n,
                                    })
                                  }
                                  className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
                                >
                                  +{n}
                                </button>
                              ))}
                            {myPlayer.reserveArmies > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  onAction({
                                    type: 'PLACE_INITIAL',
                                    territory: selectedFrom,
                                    count: myPlayer.reserveArmies,
                                  })
                                }
                                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 font-bold text-xs"
                              >
                                Tutte (+{myPlayer.reserveArmies})
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                </>
              )}
            </div>
          </div>
        )}

        {/* WIDGET CONTESTUALE D'AZIONE FLOTTANTE PER IL GIOCATORE DI TURNO */}
        {!isSimultaneousSetup && isMyTurn && !debugOpen && (
          <div className="landscape-banner-wrap safe-bottom-float absolute left-1/2 -translate-x-1/2 z-20 w-[min(95vw,34rem)] pointer-events-none">
            {/* 1. PIAZZAMENTO INIZIALE A TURNI (3 per giro) */}
            {game.phase === 'INITIAL_PLACEMENT' && (
              <div className="landscape-banner-pill pointer-events-auto bg-slate-900/95 border border-amber-400/50 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs whitespace-nowrap">
                  <div className="font-bold text-amber-300">
                    Piazza {remainingInitialSlice}{' '}
                    {remainingInitialSlice === 1 ? 'armata' : 'armate'}{' '}
                    <span className="text-slate-300 font-normal">
                      (riserva: {myPlayer?.reserveArmies})
                    </span>
                  </div>
                  <div className="landscape-banner-sub text-slate-400">
                    {selectedFrom
                      ? `Selezionato: ${TERRITORY_BY_ID[selectedFrom].name}`
                      : 'Tocca un tuo territorio sulla mappa'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setQuickTapPlace((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold ${
                      quickTapPlace
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-slate-800 border-slate-700 text-slate-300'
                    }`}
                  >
                    1-Tap: {quickTapPlace ? 'ON' : 'OFF'}
                  </button>
                  {selectedFrom &&
                    [1, 2, 3]
                      .filter((n) => n <= remainingInitialSlice)
                      .map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() =>
                            onAction({ type: 'PLACE_INITIAL', territory: selectedFrom, count: n })
                          }
                          className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
                        >
                          +{n}
                        </button>
                      ))}
                </div>
              </div>
            )}

            {/* 2. FASE RINFORZO */}
            {game.phase === 'REINFORCE' && (
              <div className="pointer-events-auto bg-slate-900/95 border border-amber-400/50 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur space-y-2">
                {(myPlayer?.reserveArmies ?? 0) === 0 &&
                game.myHand.length < 5 &&
                myHandHasTris ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-amber-300">
                      🃏 Hai un Tris disponibile! Vuoi scambiarlo prima di attaccare?
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setOpenModal('cards')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
                      >
                        <Sparkles className="w-3.5 h-3.5" /> Scambia Tris
                      </button>
                      <button
                        type="button"
                        onClick={requestEndReinforce}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs"
                      >
                        <Swords className="w-3.5 h-3.5" /> Salta Tris → Attacca
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-bold text-amber-300">
                        Armate da piazzare: {myPlayer?.reserveArmies ?? 0}
                      </span>
                      <span className="text-slate-400 ml-2">
                        {selectedFrom
                          ? `su ${TERRITORY_BY_ID[selectedFrom].name}`
                          : '· Tocca un tuo territorio'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {myHandHasTris && (
                        <button
                          type="button"
                          onClick={() => setOpenModal('cards')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-300 text-xs font-bold animate-pulse"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Scambia Tris
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setQuickTapPlace((v) => !v)}
                        className={`px-2.5 py-1 rounded-xl border text-[11px] font-bold ${
                          quickTapPlace
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                            : 'bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        1-Tap +1: {quickTapPlace ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>
                )}

                {selectedFrom && (myPlayer?.reserveArmies ?? 0) > 0 && game.myHand.length < 5 && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="range"
                      min={1}
                      max={myPlayer?.reserveArmies ?? 1}
                      value={Math.min(sliderCount, myPlayer?.reserveArmies ?? 1)}
                      onChange={(e) => setSliderCount(Number(e.target.value))}
                      className="flex-1 accent-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onAction({
                          type: 'PLACE_REINFORCEMENT',
                          territory: selectedFrom,
                          count: 1,
                        })
                      }
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs"
                    >
                      +1
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onAction({
                          type: 'PLACE_REINFORCEMENT',
                          territory: selectedFrom,
                          count: Math.min(sliderCount, myPlayer?.reserveArmies ?? 1),
                        })
                      }
                      className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
                    >
                      Piazza +{Math.min(sliderCount, myPlayer?.reserveArmies ?? 1)}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 3. FASE ATTACCO CON DADI ROSSI 3D CLICCABILI + SHAKE */}
            {game.phase === 'ATTACK' && selectedFrom && !isDiceRolling && (
              <div className="pointer-events-auto bg-slate-900/95 border border-rose-500/50 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur">
                {!selectedTo ? (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200">
                      Attacco da <b>{TERRITORY_BY_ID[selectedFrom].name}</b> (
                      {game.territories[selectedFrom]?.armies} armate) →{' '}
                      <span className="text-amber-300">tocca un territorio nemico illuminato</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedFrom(null)}
                      className="text-slate-400 hover:text-white ml-2"
                    >
                      Annulla
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-white flex items-center gap-1.5">
                        <span>
                          {TERRITORY_BY_ID[selectedFrom].name} (
                          {game.territories[selectedFrom]?.armies})
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-rose-400" />
                        <span>
                          {TERRITORY_BY_ID[selectedTo].name} ({game.territories[selectedTo]?.armies})
                        </span>
                      </span>
                      <div className="flex items-center gap-2">
                        {shakeSupported && shakePermission === 'prompt' && (
                          <button
                            type="button"
                            onClick={() => void requestShakePermission()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-semibold text-amber-300"
                          >
                            <Smartphone className="w-3 h-3" /> Attiva Shake
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedTo(null)}
                          className="text-slate-400 hover:text-white"
                        >
                          Cambia
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {/* Scelta numero dadi (1..3) */}
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-slate-400 mr-0.5">Dadi:</span>
                        {([1, 2, 3] as const)
                          .filter(
                            (d) => d <= maxAttackerDice(game.territories[selectedFrom]?.armies ?? 1)
                          )
                          .map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setAttackDice(d)}
                              className={`w-7 h-7 rounded-xl font-extrabold text-xs border transition ${
                                attackDice === d
                                  ? 'bg-rose-500 border-rose-300 text-white'
                                  : 'bg-slate-800 border-slate-700 text-slate-300'
                              }`}
                            >
                              {d}
                            </button>
                          ))}
                      </div>

                      {/* Area Dadi Rossi 3D: clicca/tocca direttamente sui dadi per lanciare */}
                      <button
                        type="button"
                        onClick={launchSingleAttack}
                        title="Tocca i dadi rossi (o scuoti lo smartphone) per lanciare l'attacco"
                        className="flex-1 min-w-[9rem] py-1.5 px-2.5 rounded-xl bg-gradient-to-r from-rose-950/80 via-slate-950 to-rose-950/80 border border-rose-500/60 hover:border-rose-300 active:scale-[0.98] transition flex items-center justify-center gap-2 cursor-pointer group"
                      >
                        <div className="flex items-center gap-1.5 group-hover:scale-105 transition-transform">
                          {Array.from({ length: attackDice }).map((_, i) => (
                            <Die3D
                              key={i}
                              role="attack"
                              value={6 - i}
                              state="idle"
                              index={i}
                              sizePx={26}
                            />
                          ))}
                        </div>
                        <span className="text-xs font-extrabold text-rose-200">
                          Lancia!
                        </span>
                      </button>

                      {/* Soglia sicurezza Blitz ("Ferma se resto con <= X", default 1) + tasto Blitz */}
                      <div className="flex items-center gap-1.5">
                        <div
                          title="Ferma automaticamente il Blitz se sul tuo territorio restano ≤ X armate (default 1)"
                          className="inline-flex items-center gap-1 px-1.5 py-1 rounded-xl bg-slate-950/80 border border-slate-700 text-[11px] text-slate-300"
                        >
                          <span className="text-slate-400">Stop ≤</span>
                          <button
                            type="button"
                            disabled={blitzStopAt <= 1}
                            onClick={() => setBlitzStopAt((v) => Math.max(1, v - 1))}
                            className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-35 font-bold text-slate-200 flex items-center justify-center"
                          >
                            -
                          </button>
                          <span className="min-w-[1.2rem] text-center font-mono font-extrabold text-amber-300">
                            {blitzStopAt}
                          </span>
                          <button
                            type="button"
                            disabled={
                              blitzStopAt >=
                              Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1)
                            }
                            onClick={() =>
                              setBlitzStopAt((v) =>
                                Math.min(
                                  Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1),
                                  v + 1
                                )
                              )
                            }
                            className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-35 font-bold text-slate-200 flex items-center justify-center"
                          >
                            +
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={
                            targetDefenderManualChoice ||
                            (game.territories[selectedFrom]?.armies ?? 0) <= blitzStopAt
                          }
                          title={
                            targetDefenderManualChoice
                              ? 'Blitz disabilitato perché il difensore sceglie manualmente i dadi'
                              : `Ripeti il lancio (max ${attackDice} ${attackDice === 1 ? 'dado' : 'dadi'}) finché conquisti o resti con ≤ ${blitzStopAt} armate`
                          }
                          onClick={() =>
                            onAction({
                              type: 'ATTACK',
                              from: selectedFrom,
                              to: selectedTo,
                              dice: attackDice,
                              blitz: true,
                              blitzStopAtArmies: blitzStopAt,
                            })
                          }
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-35 disabled:cursor-not-allowed text-slate-950 font-extrabold text-xs"
                        >
                          <Zap className="w-3.5 h-3.5" /> Blitz
                        </button>
                      </div>
                    </div>

                    {/* Riquadro compatto Probabilità Esatte (Singolo lancio + Blitz, Regole IT) */}
                    {liveCombatOdds && (
                      <div className="px-2.5 py-1.5 rounded-xl bg-slate-950/80 border border-slate-800 text-[11px] text-slate-300 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                          <span>
                            <b className="text-rose-300">
                              Singolo ({liveCombatOdds.effAttD}v{liveCombatOdds.effDefD}):
                            </b>{' '}
                            media Att{' '}
                            <b>-{liveCombatOdds.single.expectedAttackerLosses.toFixed(2)}</b> · Dif{' '}
                            <b>-{liveCombatOdds.single.expectedDefenderLosses.toFixed(2)}</b> ·
                            P(Dif -1+){' '}
                            <b>
                              {(liveCombatOdds.single.probAtLeastOneDefenderLoss * 100).toFixed(1)}%
                            </b>{' '}
                            <span className="text-slate-400">
                              (più prob. -{liveCombatOdds.single.mostLikelyOutcome.attackerLosses}/-
                              {liveCombatOdds.single.mostLikelyOutcome.defenderLosses})
                            </span>
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                          <span>
                            <b className="text-amber-300">
                              Blitz (≤{liveCombatOdds.effStop}):
                            </b>{' '}
                            conquista{' '}
                            <b className="text-emerald-300">
                              {(liveCombatOdds.blitz.winProbability * 100).toFixed(1).replace('.', ',')}%
                            </b>
                            {liveCombatOdds.blitz.winProbability > 0 && (
                              <>
                                {' '}
                                · superstiti medi se vinci:{' '}
                                <b>
                                  {liveCombatOdds.blitz.expectedSurvivingAttArmies
                                    .toFixed(1)
                                    .replace('.', ',')}
                                </b>
                              </>
                            )}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            Regole IT (dif. max 3 dadi, pareggio dif.)
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 4. SPOSTAMENTO POST-CONQUISTA (attende che l'animazione 3D dei dadi termini!) */}
            {game.phase === 'CONQUEST_MOVE' &&
              game.pendingConquest &&
              !isDiceRolling &&
              (() => {
                const pc = game.pendingConquest;
                const clampedMove = Math.max(pc.minArmies, Math.min(pc.maxArmies, sliderCount));
                return (
                  <div className="pointer-events-auto bg-slate-900/95 border-2 border-amber-400 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur space-y-2.5">
                    <div className="text-xs font-bold text-amber-300">
                      🎉 Hai conquistato {TERRITORY_BY_ID[pc.to].name}! Quante armate vuoi far
                      avanzare da {TERRITORY_BY_ID[pc.from].name}?
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSliderCount(pc.minArmies)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
                      >
                        Min ({pc.minArmies})
                      </button>
                      <input
                        type="range"
                        min={pc.minArmies}
                        max={pc.maxArmies}
                        value={clampedMove}
                        onChange={(e) => setSliderCount(Number(e.target.value))}
                        className="flex-1 accent-amber-400"
                      />
                      <button
                        type="button"
                        onClick={() => setSliderCount(pc.maxArmies)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
                      >
                        Max ({pc.maxArmies})
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onAction({
                            type: 'MOVE_AFTER_CONQUEST',
                            count: clampedMove,
                          })
                        }
                        className="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs"
                      >
                        Avanza ({clampedMove})
                      </button>
                    </div>
                  </div>
                );
              })()}

            {/* 5. SPOSTAMENTO STRATEGICO (FORTIFY) */}
            {game.phase === 'FORTIFY' && !game.fortifyUsedThisTurn && selectedFrom && (
              <div className="pointer-events-auto bg-slate-900/95 border border-sky-400/50 rounded-2xl px-4 py-3 shadow-2xl backdrop-blur space-y-2">
                {!selectedTo ? (
                  <div className="flex items-center justify-between text-xs">
                    <span>
                      Spostamento da <b>{TERRITORY_BY_ID[selectedFrom].name}</b> →{' '}
                      <span className="text-sky-300">
                        tocca un tuo territorio confinante illuminato
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedFrom(null)}
                      className="text-slate-400 hover:text-white ml-2"
                    >
                      Annulla
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between text-xs font-bold text-white">
                      <span>
                        {TERRITORY_BY_ID[selectedFrom].name} → {TERRITORY_BY_ID[selectedTo].name}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedTo(null)}
                        className="text-slate-400 hover:text-white font-normal"
                      >
                        Annulla
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSliderCount(1)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-bold"
                      >
                        Min (1)
                      </button>
                      <input
                        type="range"
                        min={1}
                        max={Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1)}
                        value={Math.min(
                          sliderCount,
                          Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1)
                        )}
                        onChange={(e) => setSliderCount(Number(e.target.value))}
                        className="flex-1 accent-sky-400"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setSliderCount(
                            Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1)
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-bold"
                      >
                        Max ({Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1)})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAction({
                            type: 'FORTIFY',
                            from: selectedFrom,
                            to: selectedTo,
                            count: Math.min(
                              sliderCount,
                              Math.max(1, (game.territories[selectedFrom]?.armies ?? 2) - 1)
                            ),
                          });
                          setSelectedFrom(null);
                          setSelectedTo(null);
                        }}
                        className="px-4 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs"
                      >
                        Sposta ({sliderCount})
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* BARRA INFERIORE: OVERLAY E BOTTONI AZIONE CHIARI (nascosta in landscape telefono: spostata su dock laterale) */}
      <footer className="safe-footer landscape-footer shrink-0 bg-slate-900/95 border-t border-slate-800 flex items-center justify-between gap-2 z-20">
        {/* Pulsanti Pannelli Overlay */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setOpenModal('objective')}
            className="px-2.5 sm:px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 flex items-center gap-1.5"
          >
            <Target className="w-4 h-4 text-amber-400" />
            <span className="hidden sm:inline">Obiettivo</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenModal('cards')}
            className={`relative px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${
              myHandHasTris && isMyTurn && game.phase === 'REINFORCE'
                ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
            }`}
          >
            <Layers className="w-4 h-4 text-amber-400" />
            <span className="hidden sm:inline">Carte</span>
            <span className="px-1.5 py-0.2 rounded-full bg-slate-950 text-[11px] font-bold">
              {game.myHand.length}
            </span>
            {hasUnplayedTrisReady && (
              <span
                title="Hai un Tris disponibile!"
                className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-amber-300 animate-ping"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setOpenModal('continents')}
            className="px-2.5 sm:px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 flex items-center gap-1.5"
          >
            <Globe className="w-4 h-4 text-sky-400" />
            <span className="hidden sm:inline">Continenti</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenModal('log')}
            className="px-2.5 sm:px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 flex items-center gap-1.5"
          >
            <ScrollText className="w-4 h-4 text-emerald-400" />
            <span className="hidden sm:inline">Log</span>
          </button>

          <ChatToggleButton variant="footer" />

          {game.phase === 'GAME_OVER' && hideGameOverModal && (
            <button
              type="button"
              onClick={() => setHideGameOverModal(false)}
              className="px-3 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-extrabold flex items-center gap-1"
            >
              <Trophy className="w-4 h-4" /> Riepilogo Vittoria
            </button>
          )}
        </div>

        {/* Bottoni Azione Fase Turno */}
        <div className="flex items-center gap-2">
          {isMyTurn &&
            game.phase === 'REINFORCE' &&
            (myPlayer?.reserveArmies ?? 0) === 0 &&
            game.myHand.length < 5 && (
              <button
                type="button"
                onClick={requestEndReinforce}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5"
              >
                <Swords className="w-4 h-4" /> Passa ad Attacco
              </button>
            )}

          {isMyTurn && game.phase === 'ATTACK' && (
            <button
              type="button"
              onClick={() => onAction({ type: 'END_ATTACK' })}
              className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shadow-lg shadow-sky-500/20"
            >
              <SkipForward className="w-4 h-4" /> Termina Attacco
            </button>
          )}

          {isMyTurn && game.phase === 'FORTIFY' && !game.fortifyUsedThisTurn && (
            <button
              type="button"
              onClick={() => onAction({ type: 'SKIP_FORTIFY' })}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 font-bold text-xs flex items-center gap-1.5"
            >
              <SkipForward className="w-4 h-4" /> Salta Spostamento
            </button>
          )}

          {isMyTurn && (game.phase === 'FORTIFY' || game.phase === 'ATTACK') && (
            <button
              type="button"
              onClick={() => onAction({ type: 'END_TURN' })}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shadow-lg shadow-amber-500/20"
            >
              <Flag className="w-4 h-4" /> Fine Turno
            </button>
          )}
        </div>
      </footer>

      {/* OVERLAY MODALS */}
      {openModal === 'objective' && (
        <ObjectiveModal game={game} onClose={() => setOpenModal(null)} />
      )}
      {openModal === 'cards' && (
        <CardsModal
          game={game}
          onTradeTris={(cardIds) => {
            onAction({ type: 'TRADE_CARDS', cardIds });
          }}
          onDiscardCard={(cardId) => {
            onAction({ type: 'DISCARD_CARD', cardId });
          }}
          onSkipTris={() => {
            setOpenModal(null);
            onAction({ type: 'END_REINFORCE' });
          }}
          onClose={() => setOpenModal(null)}
        />
      )}
      {openModal === 'continents' && (
        <ContinentsModal game={game} onClose={() => setOpenModal(null)} />
      )}
      {openModal === 'log' && <LogModal game={game} onClose={() => setOpenModal(null)} />}
      {openModal === 'settings' && (
        <TableSettingsModal
          prefs={tablePrefs}
          mutedForThisMatch={mutedBannerForMatch}
          onUpdatePrefs={updateTablePrefs}
          onResetMatchMute={() => setMutedBannerForMatch(false)}
          onClose={() => setOpenModal(null)}
        />
      )}

      {confirmSkipTrisOpen && hasUnplayedTrisReady && (
        <SkipTrisConfirmModal
          onOpenCards={() => {
            setConfirmSkipTrisOpen(false);
            setOpenModal('cards');
          }}
          onConfirmAttack={() => {
            setConfirmSkipTrisOpen(false);
            onAction({ type: 'END_REINFORCE' });
          }}
          onClose={() => setConfirmSkipTrisOpen(false)}
        />
      )}

      {game.phase === 'GAME_OVER' && !hideGameOverModal && !isDiceRolling && (
        <GameOverModal
          game={game}
          isHost={isHost}
          onBackToLobby={onBackToLobby}
          onInspectMap={() => setHideGameOverModal(true)}
        />
      )}
    </div>
  );
};
