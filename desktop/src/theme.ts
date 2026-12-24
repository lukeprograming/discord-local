// Tema visual do app. Fica só neste aparelho (localStorage); as cores e formas estão em theme-corvo.css.

import { useSyncExternalStore } from 'react';
import { app } from './app.ts';
import { THEME_ICONS, type ThemeIcon } from './theme-icons.ts';

export type Theme = 'padrao' | 'corvo';

export const THEMES: { id: Theme; name: string; hint: string; colors: string[] }[] = [
  { id: 'padrao', name: 'Padrão', hint: 'Escuro com roxo', colors: ['#111218', '#22232e', '#7164f2'] },
  { id: 'corvo', name: 'Corvo Cinza', hint: 'Cinza e vermelho, cantos chanfrados e ícones no lugar das iniciais', colors: ['#0c0d0f', '#1d1f23', '#b81c2a'] },
];

const KEY = 'dl-theme';
const listeners = new Set<() => void>();
let current: Theme = 'padrao';

export function initTheme(): void {
  try {
    if (localStorage.getItem(KEY) === 'corvo') current = 'corvo';
  } catch {
    /* sem storage: fica no padrão */
  }
  document.documentElement.dataset.theme = current;
}

export function setTheme(t: Theme): void {
  current = t;
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* sem storage: vale até fechar */
  }
  for (const l of listeners) l();
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * Ícone sorteado de cada pessoa, igual em todos os aparelhos e sem mudar quando entra gente.
 * Os ids são ULIDs (em ordem de cadastro) e as salas fixas têm todo mundo: cada grupo de 6
 * pessoas, por ordem de cadastro, divide os 6 ícones numa ordem embaralhada.
 */
export function iconFor(userId: string): ThemeIcon {
  const n = THEME_ICONS.length;
  const room = app.state.conversations.find((c) => c.type === 'ROOM');
  const ids = (room?.members ?? []).map((m) => m.id).sort();
  const at = ids.indexOf(userId);
  if (at < 0) return THEME_ICONS[hash(userId) % n];
  const start = at - (at % n);
  const order = [...THEME_ICONS];
  let seed = hash(ids[start]);
  for (let i = n - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    const j = (seed >>> 16) % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order[at % n];
}
