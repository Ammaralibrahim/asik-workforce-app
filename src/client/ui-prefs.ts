export type ThemeMode = 'system' | 'light' | 'dark';
export type AccentPreset = 'violet' | 'blue' | 'indigo' | 'teal' | 'amber';
export type DensityMode = 'compact' | 'comfortable';

export interface UiPreferences {
  theme: ThemeMode;
  accent: AccentPreset;
  density: DensityMode;
  highContrast: boolean;
}

const STORAGE_KEY = 'asik_ui_prefs_v2';

export const DEFAULT_UI_PREFS: UiPreferences = {
  theme: 'dark',
  accent: 'violet',
  density: 'compact',
  highContrast: false,
};

export function loadUiPrefs(): UiPreferences {
  if (typeof window === 'undefined') return DEFAULT_UI_PREFS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem('asik_ui_prefs_v1');
    if (!raw) return DEFAULT_UI_PREFS;
    const parsed = JSON.parse(raw) as Partial<UiPreferences>;
    return {
      theme: parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system' ? parsed.theme : 'dark',
      accent:
        parsed.accent === 'violet' ||
        parsed.accent === 'blue' ||
        parsed.accent === 'indigo' ||
        parsed.accent === 'teal' ||
        parsed.accent === 'amber'
          ? parsed.accent
          : 'violet',
      density: parsed.density === 'comfortable' || parsed.density === 'compact' ? parsed.density : 'compact',
      highContrast: Boolean(parsed.highContrast),
    };
  } catch {
    return DEFAULT_UI_PREFS;
  }
}

export function saveUiPrefs(prefs: UiPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function resolveIsDark(theme: ThemeMode): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return true;
}

export function applyUiPrefs(prefs: UiPreferences): boolean {
  if (typeof document === 'undefined') return true;
  const root = document.documentElement;
  const isDark = resolveIsDark(prefs.theme);
  root.classList.toggle('dark', isDark);
  root.classList.toggle('hc', prefs.highContrast);
  root.setAttribute('data-accent', prefs.accent);
  root.setAttribute('data-density', prefs.density);
  return isDark;
}

export const ACCENT_OPTIONS: { id: AccentPreset; label: string; swatchLight: string; swatchDark: string }[] = [
  { id: 'violet', label: 'بنفسجي حيوي', swatchLight: '#7C3AED', swatchDark: '#7C3AED' },
  { id: 'blue', label: 'أزرق هندسي', swatchLight: '#0066CC', swatchDark: '#3B82F6' },
  { id: 'indigo', label: 'نيلي عميق', swatchLight: '#4338CA', swatchDark: '#6366F1' },
  { id: 'teal', label: 'فيروزي هادئ', swatchLight: '#0F766E', swatchDark: '#14B8A6' },
  { id: 'amber', label: 'عنبر موقعي', swatchLight: '#92400E', swatchDark: '#F59E0B' },
];
