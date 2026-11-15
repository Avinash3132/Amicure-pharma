/**
 * Theme Store — Zustand (V1-101)
 *
 * Manages light / dark / system theme with HTML class persistence.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Theme = "light" | "dark" | "system";

interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  resolvedTheme: () => "light" | "dark";
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  const resolved =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme;

  root.classList.remove("light", "dark");
  root.classList.add(resolved);
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme: "light",

      setTheme: (theme) => {
        applyTheme(theme);
        set({ theme });
      },

      resolvedTheme: () => {
        const { theme } = get();
        if (theme === "system") {
          return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        }
        return theme;
      },
    }),
    {
      name: "amicure_theme",
    }
  )
);

let systemPreferenceListenerRegistered = false;

/** Initialize theme from store on app load */
export function initTheme() {
  const { theme } = useThemeStore.getState();
  applyTheme(theme);

  if (systemPreferenceListenerRegistered) return;

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (useThemeStore.getState().theme === "system") {
      applyTheme("system");
    }
  });
  systemPreferenceListenerRegistered = true;
}
