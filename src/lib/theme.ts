import * as React from "react";
import type { ThemeMode } from "./tauri";

export type ResolvedTheme = "light" | "dark" | "darker_night";

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveTheme(theme: ThemeMode | string | undefined): ResolvedTheme {
  if (theme === "dark" || theme === "darker_night" || theme === "light") {
    return theme;
  }
  if (theme === "system") {
    return systemPrefersDark() ? "dark" : "light";
  }
  return "light";
}

/**
 * Resolves `ThemeMode` (including `"system"`) to an active theme and reacts live
 * when the OS switches between light and dark appearance.
 */
export function useResolvedTheme(theme: ThemeMode | string | undefined): ResolvedTheme {
  const [sysDark, setSysDark] = React.useState<boolean>(() => systemPrefersDark());

  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSysDark(e.matches);
    setSysDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  if (theme === "system") {
    return sysDark ? "dark" : "light";
  }
  if (theme === "dark" || theme === "darker_night") {
    return theme;
  }
  return "light";
}
