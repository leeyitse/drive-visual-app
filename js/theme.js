/**
 * Theme Controller — Light / Dark / System
 * Each device (desktop or mobile) remembers its own theme preference in localStorage.
 */

import { APP_CONFIG } from './config.js';

const VALID_MODES = new Set(['light', 'dark', 'system']);
let mediaQuery = null;
const listeners = new Set();

export function getThemeMode() {
  try {
    const saved = localStorage.getItem(APP_CONFIG.STORAGE_KEY_THEME);
    if (VALID_MODES.has(saved)) return saved;
  } catch {
    // Fallback to system
  }
  return 'system';
}

export function resolveEffectiveTheme(mode = getThemeMode()) {
  if (mode === 'light' || mode === 'dark') return mode;
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  return prefersDark ? 'dark' : 'light';
}

export function applyTheme(mode = getThemeMode()) {
  const normalized = VALID_MODES.has(mode) ? mode : 'system';
  try {
    localStorage.setItem(APP_CONFIG.STORAGE_KEY_THEME, normalized);
  } catch {
    // Ignore storage quota errors
  }

  const effective = resolveEffectiveTheme(normalized);
  document.documentElement.dataset.theme = effective;
  document.documentElement.dataset.themeMode = normalized;

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', effective === 'dark' ? '#0f172a' : '#2563eb');
  }

  listeners.forEach((fn) => fn({ mode: normalized, effective }));
  return { mode: normalized, effective };
}

export function cycleThemeMode() {
  const order = ['light', 'dark', 'system'];
  const current = getThemeMode();
  const next = order[(order.indexOf(current) + 1) % order.length];
  return applyTheme(next);
}

export function initTheme(onChange) {
  if (typeof onChange === 'function') {
    listeners.add(onChange);
  }

  if (!mediaQuery && typeof window !== 'undefined' && window.matchMedia) {
    mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    mediaQuery.addEventListener('change', () => {
      if (getThemeMode() === 'system') {
        applyTheme('system');
      }
    });
  }

  return applyTheme(getThemeMode());
}
