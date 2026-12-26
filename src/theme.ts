/** Light or dark: the reader's choice in Settings, or whatever the device says. */
export type ThemeChoice = 'device' | 'light' | 'dark';

/**
 * In localStorage, not IndexedDB: an inline script (build/theme.ts) reads it before the first paint, so a pinned
 * theme never flashes the other one. No entry means "device".
 */
export const THEME_KEY = 'lietner-theme';

const device = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

/** `data-theme` on the root is what the stylesheet and the desk both follow. */
export function themeChoice(): ThemeChoice {
  const { theme } = document.documentElement.dataset;
  return theme === 'light' || theme === 'dark' ? theme : 'device';
}

export function isDark(): boolean {
  const choice = themeChoice();
  return choice === 'device' ? device.matches : choice === 'dark';
}

export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'device') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch (error) {
    console.warn('The theme lasts only until this page closes', error);
  }
  apply(choice);
}

export function onThemeChange(listener: () => void): void {
  listeners.add(listener);
}

function apply(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'device') delete root.dataset.theme;
  else root.dataset.theme = choice;
  // The browser's own bars: the first theme-color tag that applies wins, so a pinned one goes in front.
  document.getElementById('theme-color')?.remove();
  const tag = document.querySelector<HTMLMetaElement>(`meta[name="theme-color"][media*="${choice}"]`);
  if (tag) {
    const pinned = tag.cloneNode() as HTMLMetaElement;
    pinned.removeAttribute('media');
    pinned.id = 'theme-color';
    document.querySelector('meta[name="theme-color"]')!.before(pinned);
  }
  notify();
}

function notify(): void {
  for (const listener of listeners) listener();
}

device.addEventListener('change', () => {
  if (themeChoice() === 'device') notify();
});

// Chosen in another tab.
window.addEventListener('storage', (event) => {
  if (event.key !== THEME_KEY && event.key !== null) return;
  apply(event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'device');
});
