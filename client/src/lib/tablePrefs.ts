export type DiceBannerStyle = 'compact' | 'full';

export interface TablePreferences {
  /** Mostra o nasconde del tutto il banner battaglia/dadi */
  diceBannerEnabled: boolean;
  /** Default 'compact': pillola discreta sul bordo senza coprire il centro mappa */
  diceBannerStyle: DiceBannerStyle;
  /** Se false, nasconde i banner quando combattono due altri giocatori/bot */
  showOpponentCombatBanner: boolean;
  /** Default true: se false, i territori degli altri giocatori usano i colori piatti classici */
  showOpponentSkins: boolean;
  /** Default true: mostra statistiche esatte (singolo lancio + Blitz) nel pannello conferma attacco */
  showAttackOdds: boolean;
}

const STORAGE_KEY = 'risiko_table_prefs_v1';

export const DEFAULT_TABLE_PREFERENCES: TablePreferences = {
  diceBannerEnabled: true,
  diceBannerStyle: 'compact',
  showOpponentCombatBanner: true,
  showOpponentSkins: true,
  showAttackOdds: true,
};

export function loadTablePreferences(): TablePreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_TABLE_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TABLE_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<TablePreferences>;
    return {
      diceBannerEnabled:
        typeof parsed.diceBannerEnabled === 'boolean'
          ? parsed.diceBannerEnabled
          : DEFAULT_TABLE_PREFERENCES.diceBannerEnabled,
      diceBannerStyle:
        parsed.diceBannerStyle === 'full' || parsed.diceBannerStyle === 'compact'
          ? parsed.diceBannerStyle
          : DEFAULT_TABLE_PREFERENCES.diceBannerStyle,
      showOpponentCombatBanner:
        typeof parsed.showOpponentCombatBanner === 'boolean'
          ? parsed.showOpponentCombatBanner
          : DEFAULT_TABLE_PREFERENCES.showOpponentCombatBanner,
      showOpponentSkins:
        typeof parsed.showOpponentSkins === 'boolean'
          ? parsed.showOpponentSkins
          : DEFAULT_TABLE_PREFERENCES.showOpponentSkins,
      showAttackOdds:
        typeof parsed.showAttackOdds === 'boolean'
          ? parsed.showAttackOdds
          : DEFAULT_TABLE_PREFERENCES.showAttackOdds,
    };
  } catch {
    return { ...DEFAULT_TABLE_PREFERENCES };
  }
}

export function saveTablePreferences(prefs: TablePreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota / private mode errors
  }
}
