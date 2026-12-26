import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  ALL_TERRITORY_IDS,
  CARD_BY_ID,
  DEFAULT_GAME_SETTINGS,
  OFFICIAL_RISIKO_RULES_PATCH,
  TERRITORIES,
  applyAction,
  chooseBotAction,
  createInitialGameState,
  getPlayerOwnedTerritories,
  isOfficialRisikoPreset,
  type GameState,
  type TerritoryId,
} from '../src/index.js';

function makeRng(seed = 54321) {
  let s = seed >>> 0;
  return (min: number, max: number) => {
    if (min >= max) return min;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return min + (s % (max - min + 1));
  };
}

function countTotalCardsInGame(state: GameState): number {
  const inHands = Object.values(state.players).reduce((acc, p) => acc + p.hand.length, 0);
  return state.deck.length + state.discardPile.length + inHands;
}

describe('Nuove regole motore: Round 1 senza rinforzi, Preset Ufficiale, Scarto carte, Conferma Tris e Bot 3 livelli', () => {
  it('salta la fase Rinforzo per TUTTI i giocatori durante il 1° giro (skipFirstTurnReinforce=true) e la riattiva dal 2° giro', () => {
    const rng = makeRng(101);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'P1', color: 'red', isBot: false },
        { id: 'p2', name: 'P2', color: 'blue', isBot: false },
        { id: 'p3', name: 'P3', color: 'green', isBot: false },
      ],
      rng,
      {
        shuffleTurnOrder: false,
        settings: { initialPlacementMode: 'simultaneous', skipFirstTurnReinforce: true },
      }
    );

    // Assegna perfino l'intera Oceania a p2 per verificare che anche i bonus continente siano saltati nel Round 1
    for (const t of TERRITORIES) {
      if (t.continent === 'oceania') {
        state.territories[t.id] = { ownerId: 'p2', armies: 2 };
      }
    }

    for (const pid of ['p1', 'p2', 'p3'] as const) {
      const myTerr = getPlayerOwnedTerritories(state.territories, pid)[0];
      const rem = state.players[pid].reserveArmies;
      if (rem > 0) {
        const r1 = applyAction(state, pid, { type: 'PLACE_INITIAL', territory: myTerr, count: rem }, rng);
        expect(r1.ok).toBe(true);
        if (r1.ok) state = r1.state;
      }
      const r2 = applyAction(state, pid, { type: 'CONFIRM_INITIAL_PLACEMENT' }, rng);
      expect(r2.ok).toBe(true);
      if (r2.ok) state = r2.state;
    }

    // Round 1 - Turno di p1: salta REINFORCE -> direttamente in ATTACK con 0 armate di riserva
    expect(state.turnNumber).toBe(1);
    expect(state.currentTurnPlayerId).toBe('p1');
    expect(state.phase).toBe('ATTACK');
    expect(state.players.p1.reserveArmies).toBe(0);

    // p1 termina il turno -> Round 1 - Turno di p2: salta ancora REINFORCE (0 armate nonostante Oceania!)
    let res = applyAction(state, 'p1', { type: 'END_TURN' }, rng);
    expect(res.ok).toBe(true);
    if (res.ok) state = res.state;
    expect(state.turnNumber).toBe(1);
    expect(state.currentTurnPlayerId).toBe('p2');
    expect(state.phase).toBe('ATTACK');
    expect(state.players.p2.reserveArmies).toBe(0);

    // p2 termina -> Round 1 - Turno di p3: ancora ATTACK con 0 armate
    res = applyAction(state, 'p2', { type: 'END_TURN' }, rng);
    expect(res.ok).toBe(true);
    if (res.ok) state = res.state;
    expect(state.turnNumber).toBe(1);
    expect(state.currentTurnPlayerId).toBe('p3');
    expect(state.phase).toBe('ATTACK');
    expect(state.players.p3.reserveArmies).toBe(0);

    // p3 termina -> Inizia il 2° giro (Round 2): p1 riceve regolarmente i rinforzi ed entra in REINFORCE!
    res = applyAction(state, 'p3', { type: 'END_TURN' }, rng);
    expect(res.ok).toBe(true);
    if (res.ok) state = res.state;
    expect(state.turnNumber).toBe(2);
    expect(state.currentTurnPlayerId).toBe('p1');
    expect(state.phase).toBe('REINFORCE');
    expect(state.players.p1.reserveArmies).toBeGreaterThan(0);
  });

  it('verifica la Preimpostazione RisiKo! Ufficiale e il passaggio automatico a Personalizzata', () => {
    // Default stanza: Personalizzata (skipFirstTurnReinforce=true, allowDiscardCards=true)
    expect(DEFAULT_GAME_SETTINGS.skipFirstTurnReinforce).toBe(true);
    expect(DEFAULT_GAME_SETTINGS.allowDiscardCards).toBe(true);
    expect(DEFAULT_GAME_SETTINGS.minThreeReinforcement).toBe(false);
    expect(isOfficialRisikoPreset(DEFAULT_GAME_SETTINGS)).toBe(false);

    // Applicando OFFICIAL_RISIKO_RULES_PATCH diventa Ufficiale
    const officialSettings = {
      ...DEFAULT_GAME_SETTINGS,
      ...OFFICIAL_RISIKO_RULES_PATCH,
    };
    expect(officialSettings.skipFirstTurnReinforce).toBe(false);
    expect(officialSettings.allowDiscardCards).toBe(false);
    expect(officialSettings.minThreeReinforcement).toBe(false);
    expect(isOfficialRisikoPreset(officialSettings)).toBe(true);

    // Modificando anche un solo toggle torna automaticamente Personalizzata
    expect(isOfficialRisikoPreset({ ...officialSettings, minThreeReinforcement: true })).toBe(false);
    expect(isOfficialRisikoPreset({ ...officialSettings, allowDiscardCards: true })).toBe(false);
    expect(isOfficialRisikoPreset({ ...officialSettings, skipFirstTurnReinforce: true })).toBe(
      false
    );

    // Con preset ufficiale attivo, già al Turno 1 (Round 1) si ricevono i rinforzi in REINFORCE
    const rng = makeRng(202);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'P1', color: 'red', isBot: false },
        { id: 'p2', name: 'P2', color: 'blue', isBot: false },
        { id: 'p3', name: 'P3', color: 'green', isBot: false },
      ],
      rng,
      {
        shuffleTurnOrder: false,
        settings: { ...officialSettings, initialPlacementMode: 'simultaneous' },
      }
    );

    for (const pid of ['p1', 'p2', 'p3'] as const) {
      const t = getPlayerOwnedTerritories(state.territories, pid)[0];
      const r1 = applyAction(
        state,
        pid,
        { type: 'PLACE_INITIAL', territory: t, count: state.players[pid].reserveArmies },
        rng
      );
      if (r1.ok) state = r1.state;
      const r2 = applyAction(state, pid, { type: 'CONFIRM_INITIAL_PLACEMENT' }, rng);
      if (r2.ok) state = r2.state;
    }

    expect(state.turnNumber).toBe(1);
    expect(state.phase).toBe('REINFORCE');
    expect(state.players.p1.reserveArmies).toBeGreaterThan(0);
  });

  it('valida DISCARD_CARD in fase Reinforce, rispetta allowDiscardCards e mantiene l’invariante di 44 carte totali', () => {
    const rng = makeRng(303);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'P1', color: 'red', isBot: false },
        { id: 'p2', name: 'P2', color: 'blue', isBot: false },
        { id: 'p3', name: 'P3', color: 'green', isBot: false },
      ],
      rng,
      { shuffleTurnOrder: false, settings: { allowDiscardCards: true } }
    );

    expect(countTotalCardsInGame(state)).toBe(44);

    // Preleva 3 carte reali dal mazzo e assegnale a p1 così il totale resta 44
    const drawn = state.deck.splice(0, 3);
    state.players.p1.hand.push(...drawn);
    state.phase = 'REINFORCE';
    state.turnNumber = 2;
    state.currentTurnPlayerId = 'p1';
    state.players.p1.reserveArmies = 3;

    expect(countTotalCardsInGame(state)).toBe(44);

    // Rifiuta scarto da giocatore non di turno
    expect(
      applyAction(state, 'p2', { type: 'DISCARD_CARD', cardId: drawn[0] }, rng).ok
    ).toBe(false);

    // Rifiuta scarto di una carta non posseduta
    expect(
      applyAction(state, 'p1', { type: 'DISCARD_CARD', cardId: state.deck[0] }, rng).ok
    ).toBe(false);

    // Scarto valido in REINFORCE con allowDiscardCards=true
    const okDiscard = applyAction(state, 'p1', { type: 'DISCARD_CARD', cardId: drawn[0] }, rng);
    expect(okDiscard.ok).toBe(true);
    if (!okDiscard.ok) return;
    state = okDiscard.state;

    expect(state.players.p1.hand).toEqual([drawn[1], drawn[2]]);
    expect(state.discardPile).toContain(drawn[0]);
    expect(countTotalCardsInGame(state)).toBe(44);

    // Rifiuta scarto se allowDiscardCards === false
    const lockedState = structuredClone(state);
    lockedState.settings.allowDiscardCards = false;
    expect(
      applyAction(lockedState, 'p1', { type: 'DISCARD_CARD', cardId: drawn[1] }, rng).ok
    ).toBe(false);

    // Rifiuta scarto fuori dalla fase REINFORCE (es. ATTACK)
    const attackState = structuredClone(state);
    attackState.phase = 'ATTACK';
    expect(
      applyAction(attackState, 'p1', { type: 'DISCARD_CARD', cardId: drawn[1] }, rng).ok
    ).toBe(false);
  });

  it('resta in REINFORCE con reserve=0 e <5 carte se c’è un tris valido, passando invece subito ad ATTACK senza tris', () => {
    const rng = makeRng(404);
    let state = createInitialGameState(
      [
        { id: 'p1', name: 'P1', color: 'red', isBot: false },
        { id: 'p2', name: 'P2', color: 'blue', isBot: true, botDifficulty: 'medium' },
        { id: 'p3', name: 'P3', color: 'green', isBot: false },
      ],
      rng,
      { shuffleTurnOrder: false }
    );

    state.phase = 'REINFORCE';
    state.turnNumber = 2;
    state.currentTurnPlayerId = 'p1';
    state.players.p1.reserveArmies = 2;
    state.players.p1.objectiveId = 'obj_24_territories';

    const tanks = ALL_CARDS.filter((c) => c.symbol === 'tank').slice(0, 3);
    const p1Terr = getPlayerOwnedTerritories(state.territories, 'p1')[0];

    // Caso A: mano con 3 Carri (tris valido!) -> piazzando tutte le armate RESTA in REINFORCE
    const stateWithTris = structuredClone(state);
    stateWithTris.players.p1.hand = tanks.map((c) => c.id);

    const afterPlaceWithTris = applyAction(
      stateWithTris,
      'p1',
      { type: 'PLACE_REINFORCEMENT', territory: p1Terr, count: 2 },
      rng
    );
    expect(afterPlaceWithTris.ok).toBe(true);
    if (afterPlaceWithTris.ok) {
      expect(afterPlaceWithTris.state.players.p1.reserveArmies).toBe(0);
      expect(afterPlaceWithTris.state.phase).toBe('REINFORCE');

      // Confermando END_REINFORCE salta il tris e passa ad ATTACK
      const skipRes = applyAction(afterPlaceWithTris.state, 'p1', { type: 'END_REINFORCE' }, rng);
      expect(skipRes.ok).toBe(true);
      if (skipRes.ok) {
        expect(skipRes.state.phase).toBe('ATTACK');
      }
    }

    // Caso B: mano senza tris valido (2 sole carte) -> piazzando tutte le armate passa SUBITO ad ATTACK
    const stateNoTris = structuredClone(state);
    stateNoTris.players.p1.hand = [tanks[0].id, tanks[1].id];

    const afterPlaceNoTris = applyAction(
      stateNoTris,
      'p1',
      { type: 'PLACE_REINFORCEMENT', territory: p1Terr, count: 2 },
      rng
    );
    expect(afterPlaceNoTris.ok).toBe(true);
    if (afterPlaceNoTris.ok) {
      expect(afterPlaceNoTris.state.phase).toBe('ATTACK');
    }

    // Caso C: Bot con tris da +4 (3 Carri su territori NON posseduti) e reserve=0 invia END_REINFORCE
    const botState = structuredClone(state);
    botState.currentTurnPlayerId = 'p2';
    botState.players.p2.reserveArmies = 0;
    const unownedTanks = ALL_CARDS.filter(
      (c) => c.symbol === 'tank' && c.territoryId && botState.territories[c.territoryId].ownerId !== 'p2'
    ).slice(0, 3);
    botState.players.p2.hand = unownedTanks.map((c) => c.id);

    const botDecision = chooseBotAction(botState, 'p2', rng);
    expect(botDecision).toEqual({ type: 'END_REINFORCE' });
  });

  it('distingue i 3 livelli dei Bot (easy vs medium vs hard): attacchi rischiosi, rottura continenti avversari, bonus +2 Tris e Fortify BFS', () => {
    const rng = makeRng(505);
    const baseState = createInitialGameState(
      [
        { id: 'bot', name: 'Bot Test', color: 'red', isBot: true, botDifficulty: 'hard' },
        { id: 'enemy1', name: 'Nemico 1', color: 'blue', isBot: false },
        { id: 'enemy2', name: 'Nemico 2', color: 'green', isBot: false },
      ],
      rng,
      { shuffleTurnOrder: false }
    );

    // Assegna tutti i territori a enemy2 con 5 armate così non ci sono altri attacchi facili
    for (const tid of ALL_TERRITORY_IDS) {
      baseState.territories[tid] = { ownerId: 'enemy2', armies: 5 };
    }

    // 1) Confronto soglia d'attacco: 3 armate contro 3 armate
    // Easy attacca anche in parità (3v3), mentre Medium e Hard evitano l'attacco sconveniente (END_ATTACK)
    const parityState = structuredClone(baseState);
    parityState.phase = 'ATTACK';
    parityState.turnNumber = 2;
    parityState.currentTurnPlayerId = 'bot';
    parityState.conqueredThisTurn = true;
    parityState.territories.alaska = { ownerId: 'bot', armies: 3 };
    parityState.territories.alberta = { ownerId: 'enemy1', armies: 3 };

    parityState.players.bot.botDifficulty = 'easy';
    const easyAtt = chooseBotAction(parityState, 'bot', (_min, max) => max);
    expect(easyAtt?.type).toBe('ATTACK');

    parityState.players.bot.botDifficulty = 'medium';
    expect(chooseBotAction(parityState, 'bot', rng)).toEqual({ type: 'END_ATTACK' });

    parityState.players.bot.botDifficulty = 'hard';
    expect(chooseBotAction(parityState, 'bot', rng)).toEqual({ type: 'END_ATTACK' });

    // 2) Bot HARD rompe esplicitamente un continente posseduto al 100% da un avversario (America del Sud)
    const breakContState = structuredClone(baseState);
    breakContState.phase = 'ATTACK';
    breakContState.turnNumber = 2;
    breakContState.currentTurnPlayerId = 'bot';
    breakContState.players.bot.botDifficulty = 'hard';
    breakContState.players.bot.objectiveId = 'obj_24_territories';

    // enemy1 possiede TUTTA l'America del Sud (+2 bonus attivo)
    breakContState.territories.venezuela = { ownerId: 'enemy1', armies: 2 };
    breakContState.territories.brasile = { ownerId: 'enemy1', armies: 3 };
    breakContState.territories.peru = { ownerId: 'enemy1', armies: 3 };
    breakContState.territories.argentina = { ownerId: 'enemy1', armies: 3 };

    // Il bot può attaccare da America Centrale (6 armate) sia Stati Uniti Occidentali (2 armate, continente non completo)
    // sia Venezuela (2 armate, che SPEZZA il continente di enemy1!)
    breakContState.territories.america_centrale = { ownerId: 'bot', armies: 6 };
    breakContState.territories.stati_uniti_occidentali = { ownerId: 'enemy2', armies: 2 };
    breakContState.territories.stati_uniti_orientali = { ownerId: 'enemy2', armies: 6 };
    breakContState.territories.messico as never; // non esiste, America Centrale confina con Venezuela, USA Occ e USA Ori

    const hardAttack = chooseBotAction(breakContState, 'bot', rng);
    expect(hardAttack).toEqual({
      type: 'ATTACK',
      from: 'america_centrale',
      to: 'venezuela',
      dice: 3,
      blitz: false,
    });

    // 3) Bot HARD ottimizza il Tris privilegiando la combinazione con bonus +2 sui territori posseduti
    const trisState = structuredClone(baseState);
    trisState.phase = 'REINFORCE';
    trisState.turnNumber = 2;
    trisState.currentTurnPlayerId = 'bot';
    trisState.players.bot.botDifficulty = 'hard';
    trisState.players.bot.reserveArmies = 3;

    const cavalries = ALL_CARDS.filter((c) => c.symbol === 'cavalry').slice(0, 4);
    // Il bot possiede il territorio della 4ª carta Cavaliere (cavalries[3]), ma NON della 1ª (cavalries[0])
    for (const c of cavalries) {
      if (c.territoryId) {
        trisState.territories[c.territoryId] = { ownerId: 'enemy2', armies: 3 };
      }
    }
    const ownedCavalryTerr = cavalries[3].territoryId as TerritoryId;
    trisState.territories[ownedCavalryTerr] = { ownerId: 'bot', armies: 2 };
    trisState.players.bot.hand = cavalries.map((c) => c.id);

    const hardTrisAction = chooseBotAction(trisState, 'bot', rng);
    expect(hardTrisAction?.type).toBe('TRADE_CARDS');
    if (hardTrisAction?.type === 'TRADE_CARDS') {
      // Deve includere la carta del territorio posseduto per ottenere +8 + 2 = +10 invece di +8!
      expect(hardTrisAction.cardIds).toContain(cavalries[3].id);
      expect(CARD_BY_ID[cavalries[3].id].territoryId).toBe(ownedCavalryTerr);
    }

    // 4) Bot HARD sposta truppe dall'interno verso i fronti caldi anche a distanza multi-hop (BFS)
    const fortifyState = structuredClone(baseState);
    fortifyState.phase = 'FORTIFY';
    fortifyState.turnNumber = 2;
    fortifyState.currentTurnPlayerId = 'bot';
    fortifyState.players.bot.botDifficulty = 'hard';
    fortifyState.players.bot.objectiveId = 'obj_24_territories';

    // Catena in Oceania posseduta dal bot: Australia Orientale (interno, 8 armate) -> Australia Occidentale (interno) -> Indonesia (confine caldo con Siam nemico)
    fortifyState.territories.australia_orientale = { ownerId: 'bot', armies: 8 };
    fortifyState.territories.nuova_guinea = { ownerId: 'bot', armies: 1 };
    fortifyState.territories.australia_occidentale = { ownerId: 'bot', armies: 1 };
    fortifyState.territories.indonesia = { ownerId: 'bot', armies: 2 };
    fortifyState.territories.siam = { ownerId: 'enemy1', armies: 4 };

    // Nota: Medium non vedrebbe nemici adiacenti ad Australia Occidentale/Nuova Guinea (distanza 2 dal fronte!),
    // mentre Hard usa BFS e muove le 7 armate da Australia Orientale di un passo verso Indonesia!
    const hardFortify = chooseBotAction(fortifyState, 'bot', rng);
    expect(hardFortify?.type).toBe('FORTIFY');
    if (hardFortify?.type === 'FORTIFY') {
      expect(hardFortify.from).toBe('australia_orientale');
      expect(['australia_occidentale', 'nuova_guinea']).toContain(hardFortify.to);
      expect(hardFortify.count).toBe(7);
    }

    // 5) Simulazione multi-turno mista (Easy + Medium + Hard) senza stalli
    let simState = createInitialGameState(
      [
        { id: 'b_easy', name: 'Bot Facile', color: 'red', isBot: true, botDifficulty: 'easy' },
        { id: 'b_med', name: 'Bot Medio', color: 'blue', isBot: true, botDifficulty: 'medium' },
        { id: 'b_hard', name: 'Bot Difficile', color: 'green', isBot: true, botDifficulty: 'hard' },
      ],
      makeRng(909)
    );
    let steps = 0;
    while (simState.phase !== 'GAME_OVER' && steps < 450) {
      const actor = simState.currentTurnPlayerId;
      const act = chooseBotAction(simState, actor);
      expect(act).not.toBeNull();
      const r = applyAction(simState, actor, act!, rng);
      expect(r.ok).toBe(true);
      if (r.ok) simState = r.state;
      steps++;
    }
    expect(simState.turnNumber).toBeGreaterThanOrEqual(2);
  });
});
