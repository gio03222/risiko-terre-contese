import { describe, expect, it } from 'vitest';
import {
  ADJACENCY,
  ALL_CARDS,
  ALL_TERRITORY_IDS,
  OFFICIAL_RISIKO_RULES_PATCH,
  TERRITORIES,
  applyAction,
  chooseBotAction,
  createInitialGameState,
  createPlayerView,
  type BotDifficulty,
  type GameSettings,
  type GameState,
  type PlayerColor,
} from '../src/index.js';

function makeRng(seed: number) {
  let s = seed >>> 0;
  return (min: number, max: number) => {
    if (min >= max) return min;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return min + Math.floor(u * (max - min + 1));
  };
}

function runHeadlessMatch(
  playersSpec: Array<{
    id: string;
    name: string;
    color: PlayerColor;
    isBot: boolean;
    botDifficulty?: BotDifficulty;
    autoMaxDefense?: boolean;
  }>,
  seed: number,
  settings: Partial<GameSettings> = {},
  maxSteps = 4500
): { state: GameState; steps: number; defenseChoicesTriggered: number } {
  const rng = makeRng(seed);
  let state = createInitialGameState(playersSpec, rng, {
    shuffleTurnOrder: true,
    settings,
  });

  let steps = 0;
  let defenseChoicesTriggered = 0;

  while (state.phase !== 'GAME_OVER' && steps < maxSteps) {
    steps++;

    if (state.phase === 'DEFENSE_CHOICE' && state.pendingDefense) {
      defenseChoicesTriggered++;
      const defId = state.pendingDefense.defenderId;
      const defPlayer = state.players[defId];
      const action = defPlayer.isBot
        ? chooseBotAction(state, defId, rng)
        : { type: 'DEFEND_DICE' as const, dice: state.pendingDefense.maxDefenderDice };
      expect(action).not.toBeNull();
      const res = applyAction(state, defId, action!, rng);
      expect(res.ok).toBe(true);
      if (res.ok) state = res.state;
      continue;
    }

    if (
      state.phase === 'INITIAL_PLACEMENT' &&
      state.settings.initialPlacementMode === 'simultaneous'
    ) {
      let acted = false;
      for (const pid of state.turnOrder) {
        const p = state.players[pid];
        if (p.initialPlacementDone) continue;
        const action = chooseBotAction(state, pid, rng);
        expect(action).not.toBeNull();
        const res = applyAction(state, pid, action!, rng);
        expect(res.ok).toBe(true);
        if (res.ok) state = res.state;
        acted = true;
        break;
      }
      expect(acted).toBe(true);
      continue;
    }

    const activeId = state.currentTurnPlayerId;
    const action = chooseBotAction(state, activeId, rng);
    expect(action).not.toBeNull();
    const res = applyAction(state, activeId, action!, rng);
    expect(res.ok).toBe(true);
    if (res.ok) state = res.state;
  }

  return { state, steps, defenseChoicesTriggered };
}

describe('Bot Livello 4: Estremo (expert) — Strategia odds.ts, Zero Trucchi e Torneo Headless', () => {
  it('non bara mai: le decisioni di expert dipendono esclusivamente da createPlayerView (ignora carte/obiettivi segreti altrui e ordine mazzo)', () => {
    const rng = makeRng(777);
    const stateA = createInitialGameState(
      [
        { id: 'exp', name: 'Bot Estremo', color: 'purple', isBot: true, botDifficulty: 'expert' },
        { id: 'opp1', name: 'Avv 1', color: 'red', isBot: true, botDifficulty: 'medium' },
        { id: 'opp2', name: 'Avv 2', color: 'blue', isBot: true, botDifficulty: 'easy' },
      ],
      rng,
      { shuffleTurnOrder: false }
    );

    stateA.phase = 'REINFORCE';
    stateA.turnNumber = 3;
    stateA.currentTurnPlayerId = 'exp';
    stateA.players.exp.reserveArmies = 6;

    // Dai a opp1 3 carte segrete specifiche
    const secretCardsA = stateA.deck.slice(0, 3);
    const secretCardsB = stateA.deck.slice(5, 8);
    stateA.players.opp1.hand = [...secretCardsA];

    // Clona lo stato e altera SOLO informazioni segrete agli occhi di 'exp':
    // - quali carte specifiche ha opp1 (mantenendo cardCount = 3)
    // - l'obiettivo segreto di opp1 e opp2
    // - l'ordine delle carte nel mazzo coperto
    const stateB = structuredClone(stateA);
    stateB.players.opp1.hand = [...secretCardsB];
    stateB.players.opp1.objectiveId = 'obj_24_territories';
    stateB.players.opp2.objectiveId = 'obj_18_min2';
    stateB.deck.reverse();

    // Verifica che le PlayerGameView di 'exp' siano identiche e che chooseBotAction produca la stessa identica mossa
    expect(createPlayerView(stateA, 'exp')).toEqual(createPlayerView(stateB, 'exp'));
    expect(chooseBotAction(stateA, 'exp', makeRng(1))).toEqual(
      chooseBotAction(stateB, 'exp', makeRng(1))
    );
  });

  it('applica le scelte tattiche di Estremo: zero rinforzi interni, conservazione Jolly / attesa Tris <5 carte, disciplina post-carta basata su odds.ts, caccia carte e Fortify riserva interna', () => {
    const rng = makeRng(888);
    const base = createInitialGameState(
      [
        { id: 'exp', name: 'Estremo', color: 'purple', isBot: true, botDifficulty: 'expert' },
        { id: 'e1', name: 'Nemico 1', color: 'red', isBot: true, botDifficulty: 'medium' },
        { id: 'e2', name: 'Nemico 2', color: 'blue', isBot: true, botDifficulty: 'easy' },
      ],
      rng,
      { shuffleTurnOrder: false }
    );

    // Prepara la mappa:
    // - 'exp' possiede Australia Orientale (INTERNA, circondata solo da territori propri: Nuova Guinea + Australia Occidentale)
    //   e Nuova Guinea / Australia Occidentale / Indonesia (Indonesia è il choke-point di confine verso Siam!)
    // - 'e1' possiede tutto il Sud America (continente avversario da rompere!), e 'exp' ha Africa del Nord sul confine con Brasile!
    const oceaniaIds = TERRITORIES.filter((t) => t.continent === 'oceania').map((t) => t.id);
    const southAmericaIds = TERRITORIES.filter((t) => t.continent === 'south_america').map(
      (t) => t.id
    );
    for (const tid of ALL_TERRITORY_IDS) {
      base.territories[tid] = { ownerId: 'e2', armies: 4 };
    }
    for (const tid of oceaniaIds) {
      base.territories[tid] = { ownerId: 'exp', armies: 2 };
    }
    // Australia Orientale ha un grosso stack "morto" interno di 11 armate
    base.territories.australia_orientale = { ownerId: 'exp', armies: 11 };
    for (const tid of southAmericaIds) {
      base.territories[tid] = { ownerId: 'e1', armies: 2 };
    }
    base.territories.africa_del_nord = { ownerId: 'exp', armies: 6 };
    base.players.exp.objectiveId = 'obj_24_territories';

    // 1) RINFORZI: non rinforza MAI un territorio interno (australia_orientale / nuova_guinea / australia_occidentale),
    //    e concentra sul fronte critico (africa_del_nord che confina col continente Sud America di e1, o indonesia choke-point Oceania)
    const reinfState = structuredClone(base);
    reinfState.phase = 'REINFORCE';
    reinfState.turnNumber = 3;
    reinfState.currentTurnPlayerId = 'exp';
    reinfState.players.exp.reserveArmies = 5;

    const reinfAction = chooseBotAction(reinfState, 'exp', rng);
    expect(reinfAction?.type).toBe('PLACE_REINFORCEMENT');
    if (reinfAction?.type === 'PLACE_REINFORCEMENT') {
      const hasEnemyBorder = ADJACENCY[reinfAction.territory].some(
        (n) => reinfState.territories[n].ownerId !== 'exp'
      );
      expect(hasEnemyBorder).toBe(true);
      expect(reinfAction.territory).toBe('africa_del_nord');
    }

    // 2) GESTIONE TRIS: con < 5 carte, 1 Jolly + 3 Carri (possibilità sia di 3 Carri=+4 sia Jolly+2 Carri=+12)
    //    - Se NON c'è alcuna urgenza strategica (nessun continente nemico, nessuna eliminazione, armate equilibrate), attende con END_REINFORCE!
    const calmTrisState = structuredClone(base);
    ALL_TERRITORY_IDS.forEach((tid, idx) => {
      if (!oceaniaIds.includes(tid) && tid !== 'africa_del_nord') {
        calmTrisState.territories[tid] = {
          ownerId: idx % 2 === 0 ? 'e1' : 'e2',
          armies: 2,
        };
      }
    });
    calmTrisState.phase = 'REINFORCE';
    calmTrisState.turnNumber = 3;
    calmTrisState.currentTurnPlayerId = 'exp';
    calmTrisState.players.exp.reserveArmies = 0;
    calmTrisState.territories.africa_del_nord = { ownerId: 'exp', armies: 26 }; // armate sopra 75% media e <= 50% totale tavolo

    const unownedTanks = ALL_CARDS.filter(
      (c) =>
        c.symbol === 'tank' &&
        c.territoryId &&
        calmTrisState.territories[c.territoryId].ownerId !== 'exp'
    ).slice(0, 3);
    const jokerCard = ALL_CARDS.find((c) => c.symbol === 'joker')!;
    calmTrisState.players.exp.hand = [
      unownedTanks[0].id,
      unownedTanks[1].id,
      unownedTanks[2].id,
      jokerCard.id,
    ];
    expect(chooseBotAction(calmTrisState, 'exp', rng)).toEqual({ type: 'END_REINFORCE' });

    //    - Se ha 5 carte (scambio obbligatorio) e ha una combinazione equivalente o migliore senza Jolly (es. Fante+Cavaliere+Carro con +2 bonus vs Jolly+2 Carri), conserva il Jolly!
    const mandatoryTrisState = structuredClone(calmTrisState);
    const ownedCard = ALL_CARDS.find((c) => c.territoryId === 'indonesia')!;
    const otherSym1 = ALL_CARDS.find(
      (c) =>
        c.symbol !== ownedCard.symbol &&
        c.symbol !== 'joker' &&
        c.territoryId !== 'africa_del_nord'
    )!;
    const otherSym2 = ALL_CARDS.find(
      (c) =>
        c.symbol !== ownedCard.symbol &&
        c.symbol !== otherSym1.symbol &&
        c.symbol !== 'joker'
    )!;
    const extraSameAsOther1 = ALL_CARDS.find(
      (c) => c.id !== otherSym1.id && c.symbol === otherSym1.symbol
    )!;
    // Mano da 5 carte: 1 set misto da 10 + 2(indonesia) = 12 armate SENZA Jolly, oppure Jolly + 2 uguali = 12 armate CON Jolly
    mandatoryTrisState.players.exp.hand = [
      ownedCard.id,
      otherSym1.id,
      otherSym2.id,
      extraSameAsOther1.id,
      jokerCard.id,
    ];
    const tradeAct = chooseBotAction(mandatoryTrisState, 'exp', rng);
    expect(tradeAct?.type).toBe('TRADE_CARDS');
    if (tradeAct?.type === 'TRADE_CARDS') {
      expect(tradeAct.cardIds).not.toContain(jokerCard.id);
    }

    // 3) DISCIPLINA POST-CARTA guidata da odds.ts:
    //    Dopo aver già conquistato la carta del turno (conqueredThisTurn = true), rifiuta uno scontro sfavorevole 12 vs 11
    const postCardState = structuredClone(calmTrisState);
    postCardState.phase = 'ATTACK';
    postCardState.conqueredThisTurn = true;
    postCardState.territories.africa_del_nord = { ownerId: 'exp', armies: 12 };
    for (const n of ADJACENCY.africa_del_nord) {
      if (postCardState.territories[n].ownerId !== 'exp') {
        postCardState.territories[n].armies = 11;
      }
    }
    for (const n of ADJACENCY.indonesia) {
      if (postCardState.territories[n].ownerId !== 'exp') {
        postCardState.territories[n].armies = 15;
      }
    }
    expect(chooseBotAction(postCardState, 'exp', rng)).toEqual({ type: 'END_ATTACK' });

    // 4) CACCIA ALLE CARTE: se e1 è rimasto con 1 solo territorio (Brasile, 3 armate) e 4 carte in mano,
    //    expert da Africa del Nord (12 armate) attacca Brasile per eliminarlo ed ereditare le 4 carte!
    const huntState = structuredClone(postCardState);
    for (const tid of ALL_TERRITORY_IDS) {
      if (huntState.territories[tid].ownerId === 'e1') {
        huntState.territories[tid].ownerId = 'e2';
      }
    }
    huntState.territories.brasile = { ownerId: 'e1', armies: 3 };
    huntState.players.e1.hand = huntState.deck.slice(0, 4);
    const huntAct = chooseBotAction(huntState, 'exp', rng);
    expect(huntAct).toEqual({
      type: 'ATTACK',
      from: 'africa_del_nord',
      to: 'brasile',
      dice: 3,
      blitz: false,
    });

    // 5) SPOSTAMENTO STRATEGICO (FORTIFY): sposta la riserva interna morta (Australia Orientale, 11 armate -> muove 10)
    //    avvicinandola lungo la rete propria verso il choke-point Indonesia
    const fortState = structuredClone(base);
    fortState.phase = 'FORTIFY';
    fortState.turnNumber = 3;
    fortState.currentTurnPlayerId = 'exp';
    fortState.fortifyUsedThisTurn = false;
    const fortAct = chooseBotAction(fortState, 'exp', rng);
    expect(fortAct?.type).toBe('FORTIFY');
    if (fortAct?.type === 'FORTIFY') {
      expect(fortAct.from).toBe('australia_orientale');
      expect(fortAct.count).toBe(10);
      expect(['australia_occidentale', 'nuova_guinea']).toContain(fortAct.to);
    }
  });

  it('completa partite senza loop o mosse illegali sotto tutte le combinazioni di regole (turns/simultaneous, skipFirstTurnReinforce, Preset Ufficiale, autoMaxDefense=false)', () => {
    const ruleMatrix: Array<{ label: string; settings: Partial<GameSettings>; manualHumanDefender?: boolean }> = [
      {
        label: 'Default personalizzato (turns + skipFirstTurnReinforce + allowDiscardCards)',
        settings: {
          initialPlacementMode: 'turns',
          skipFirstTurnReinforce: true,
          minThreeReinforcement: false,
          allowDiscardCards: true,
        },
      },
      {
        label: 'Preset RisiKo! Ufficiale + piazzamento simultaneo',
        settings: {
          ...OFFICIAL_RISIKO_RULES_PATCH,
          initialPlacementMode: 'simultaneous',
        },
      },
      {
        label: 'Variante rinforzo minimo 3 + difesa manuale (DEFENSE_CHOICE)',
        settings: {
          initialPlacementMode: 'simultaneous',
          skipFirstTurnReinforce: true,
          minThreeReinforcement: true,
          allowDiscardCards: false,
        },
        manualHumanDefender: true,
      },
    ];

    for (let i = 0; i < ruleMatrix.length; i++) {
      const cfg = ruleMatrix[i];
      const { state, steps, defenseChoicesTriggered } = runHeadlessMatch(
        [
          { id: 'exp1', name: 'Estremo 1', color: 'purple', isBot: true, botDifficulty: 'expert' },
          { id: 'exp2', name: 'Estremo 2', color: 'black', isBot: true, botDifficulty: 'expert' },
          {
            id: 'p3',
            name: 'Difensore Manuale',
            color: 'yellow',
            isBot: true,
            botDifficulty: 'easy',
            // Nel motore shared, autoMaxDefense=false con isBot=false attiva DEFENSE_CHOICE;
            // testiamo esplicitamente anche un giocatore con isBot=false gestito dall'harness!
          },
        ].map((p) =>
          cfg.manualHumanDefender && p.id === 'p3'
            ? { ...p, isBot: false, botDifficulty: undefined, autoMaxDefense: false }
            : p
        ),
        2026 + i * 37,
        cfg.settings,
        // Per il caso in cui p3 è umano simulato solo in difesa, per i turni attivi usiamo 3 bot puri sopra
        // oppure nel caso manualHumanDefender limitiamo a verificare 300 step con DEFENSE_CHOICE reale:
        cfg.manualHumanDefender ? 120 : 4500
      );

      if (cfg.manualHumanDefender) {
        // Con p3 umano simulato, verifichiamo una partita mista dove p3 gioca come bot easy nei suoi turni ma ha autoMaxDefense=false!
        const rng = makeRng(9090);
        let mixed = createInitialGameState(
          [
            { id: 'exp', name: 'Estremo', color: 'purple', isBot: true, botDifficulty: 'expert' },
            { id: 'med', name: 'Medio', color: 'red', isBot: true, botDifficulty: 'medium' },
            { id: 'hum', name: 'Umano Manuale', color: 'blue', isBot: false, autoMaxDefense: false },
          ],
          rng,
          { settings: cfg.settings }
        );
        let defTriggers = 0;
        let stepCount = 0;
        while (mixed.phase !== 'GAME_OVER' && stepCount < 4500) {
          stepCount++;
          if (mixed.phase === 'DEFENSE_CHOICE' && mixed.pendingDefense) {
            defTriggers++;
            // Durante DEFENSE_CHOICE expert deve restituire null perché tocca all'umano scegliere i dadi!
            expect(chooseBotAction(mixed, 'exp', rng)).toBeNull();
            const r = applyAction(
              mixed,
              mixed.pendingDefense.defenderId,
              { type: 'DEFEND_DICE', dice: mixed.pendingDefense.maxDefenderDice },
              rng
            );
            expect(r.ok).toBe(true);
            if (r.ok) mixed = r.state;
            continue;
          }
          if (
            mixed.phase === 'INITIAL_PLACEMENT' &&
            mixed.settings.initialPlacementMode === 'simultaneous'
          ) {
            const nextPid = mixed.turnOrder.find((id) => !mixed.players[id].initialPlacementDone)!;
            const tempBotState =
              nextPid === 'hum'
                ? {
                    ...mixed,
                    players: {
                      ...mixed.players,
                      hum: { ...mixed.players.hum, isBot: true, botDifficulty: 'easy' as const },
                    },
                  }
                : mixed;
            const act = chooseBotAction(tempBotState, nextPid, rng)!;
            const r = applyAction(mixed, nextPid, act, rng);
            expect(r.ok).toBe(true);
            if (r.ok) mixed = r.state;
            continue;
          }
          const cur = mixed.currentTurnPlayerId;
          const tempState =
            cur === 'hum'
              ? {
                  ...mixed,
                  players: {
                    ...mixed.players,
                    hum: { ...mixed.players.hum, isBot: true, botDifficulty: 'easy' as const },
                  },
                }
              : mixed;
          const act = chooseBotAction(tempState, cur, rng)!;
          expect(act).not.toBeNull();
          const r = applyAction(mixed, cur, act, rng);
          expect(r.ok).toBe(true);
          if (r.ok) mixed = r.state;
        }
        expect(mixed.phase).toBe('GAME_OVER');
        expect(mixed.winnerId).not.toBeNull();
        expect(defTriggers).toBeGreaterThan(0);
      } else {
        expect(state.phase).toBe('GAME_OVER');
        expect(state.winnerId).not.toBeNull();
        expect(steps).toBeLessThan(4500);
        expect(defenseChoicesTriggered).toBe(0);
      }
    }
  });

  it('mini-simulazione headless (24 partite complete: expert vs medium vs easy): tutte terminano regolarmente e expert domina chiaramente', () => {
    const TOTAL_GAMES = 24;
    const wins: Record<BotDifficulty, number> = {
      easy: 0,
      medium: 0,
      hard: 0,
      expert: 0,
    };

    for (let g = 0; g < TOTAL_GAMES; g++) {
      const { state } = runHeadlessMatch(
        [
          { id: 'p_expert', name: 'Bot Estremo', color: 'purple', isBot: true, botDifficulty: 'expert' },
          { id: 'p_medium', name: 'Bot Medio', color: 'blue', isBot: true, botDifficulty: 'medium' },
          { id: 'p_easy', name: 'Bot Facile', color: 'green', isBot: true, botDifficulty: 'easy' },
        ],
        10_000 + g * 131,
        {
          initialPlacementMode: g % 2 === 0 ? 'turns' : 'simultaneous',
          skipFirstTurnReinforce: g % 3 !== 0,
          minThreeReinforcement: g % 4 === 0,
        },
        4500
      );

      expect(state.phase).toBe('GAME_OVER');
      expect(state.winnerId).not.toBeNull();
      const winnerDiff = state.players[state.winnerId!].botDifficulty!;
      wins[winnerDiff]++;
    }

    // Su 24 partite a 3 giocatori (baseline casuale = 8 vittorie = 33.3%),
    // 'expert' deve risultare nettamente il più competitivo e battere sia 'easy' sia 'medium'
    expect(wins.expert).toBeGreaterThan(wins.easy);
    expect(wins.expert).toBeGreaterThan(wins.medium);
    expect(wins.expert).toBeGreaterThanOrEqual(11);
  });
});
