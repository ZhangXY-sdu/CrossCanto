export type ThemePaletteId = "auto" | "paper" | "obsidian" | "grove" | "iris";

export interface ThemePaletteMeta {
  id: ThemePaletteId;
  label: string;
  enName: string;
  mode: "auto" | "light" | "dark";
  swatchBg: string;
  swatchAccentA: string;
  swatchAccentB: string;
}

export const THEME_STORAGE_KEY = "crosscanto.theme.v1";

/**
 * Perceptually uniform oklch() studio palettes inspired by T3 Code's themePalettes.ts.
 * Each theme harmonizes CrossCanto's polyphonic dual voices (Voice A · Sapphire / Voice B · Jade / Synthesis · Amber).
 */
export const THEME_PALETTES: ThemePaletteMeta[] = [
  {
    id: "auto",
    label: "跟随宿主",
    enName: "System",
    mode: "auto",
    swatchBg: "linear-gradient(135deg, #f7f6f2 50%, #151821 50%)",
    swatchAccentA: "#3b4cca",
    swatchAccentB: "#047857",
  },
  {
    id: "paper",
    label: "纸墨",
    enName: "Paper",
    mode: "light",
    swatchBg: "oklch(0.984 0.004 85)",
    swatchAccentA: "oklch(0.46 0.17 265)",
    swatchAccentB: "oklch(0.49 0.13 162)",
  },
  {
    id: "obsidian",
    label: "黑曜",
    enName: "Obsidian",
    mode: "dark",
    swatchBg: "oklch(0.155 0.007 260)",
    swatchAccentA: "oklch(0.69 0.16 266)",
    swatchAccentB: "oklch(0.71 0.14 162)",
  },
  {
    id: "grove",
    label: "苍松",
    enName: "Grove",
    mode: "dark",
    swatchBg: "oklch(0.165 0.014 162)",
    swatchAccentA: "oklch(0.72 0.13 220)",
    swatchAccentB: "oklch(0.74 0.14 156)",
  },
  {
    id: "iris",
    label: "鸢尾",
    enName: "Iris",
    mode: "dark",
    swatchBg: "oklch(0.165 0.02 280)",
    swatchAccentA: "oklch(0.72 0.17 282)",
    swatchAccentB: "oklch(0.72 0.13 175)",
  },
];

export function loadSavedTheme(): ThemePaletteId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && THEME_PALETTES.some((t) => t.id === raw)) {
      return raw as ThemePaletteId;
    }
  } catch {
    // sandboxed iframe without localStorage
  }
  return "auto";
}

export function applyPaletteTheme(id: ThemePaletteId): void {
  const root = document.documentElement;
  if (id === "auto") {
    root.removeAttribute("data-cc-theme");
  } else {
    root.setAttribute("data-cc-theme", id);
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}
