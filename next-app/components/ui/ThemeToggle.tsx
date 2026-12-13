"use client";

import { useEffect, useState } from "react";
import { Segmented } from "./Segmented";

type Theme = "light" | "dark";

const Sun = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);
const Moon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
);

/**
 * Light/dark switch. The theme lives on <html data-theme> and in localStorage `claude-theme`; the inline script
 * in app/layout.tsx applies it before first paint (no flash).
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("light");
  useEffect(() => { setTheme((document.documentElement.dataset.theme as Theme) || "light"); }, []);
  function change(next: Theme) {
    document.documentElement.dataset.theme = next;
    localStorage.setItem("claude-theme", next);
    setTheme(next);
  }
  return (
    <Segmented<Theme>
      aria-label="Theme"
      size="small"
      value={theme}
      onChange={change}
      options={[{ value: "light", label: <Sun />, ariaLabel: "Light theme" }, { value: "dark", label: <Moon />, ariaLabel: "Dark theme" }]}
    />
  );
}
