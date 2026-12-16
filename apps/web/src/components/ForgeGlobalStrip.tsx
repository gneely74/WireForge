import { useEffect, useState } from "react";

export type ForgeThemeName = "morningstar" | "bloomberg" | "modern" | "cyber";
export type ForgeDensityName = "comfortable" | "compact";

interface ForgeAppLink {
  id: string;
  label: string;
  href: string;
}

const VALID_THEMES: ReadonlySet<string> = new Set([
  "morningstar",
  "bloomberg",
  "modern",
  "cyber",
]);
const VALID_DENSITIES: ReadonlySet<string> = new Set(["comfortable", "compact"]);
const DARK_THEMES: ReadonlySet<string> = new Set(["bloomberg", "cyber"]);
const SHELL_STORAGE_KEY = "forge-ui:v1:wireforge:shell";
const SHELL_FLAG_STORAGE_KEY = "forge-ui:flag:FORGE_UI_SHELL";

const FORGE_APPS: readonly ForgeAppLink[] = [
  { id: "forgehub", label: "ForgeHub", href: "http://192.168.74.102:5180/" },
  { id: "valueforge", label: "ValueForge", href: "http://192.168.74.105:4000/" },
  { id: "tradeforge", label: "TradeForge", href: "http://192.168.74.102:8080/" },
  { id: "gammaforge", label: "GammaForge", href: "http://192.168.74.102:8082/" },
  { id: "chartforge", label: "ChartForge", href: "http://192.168.74.102:5188/" },
  { id: "wireforge", label: "WireForge", href: "http://192.168.74.102:5189/" },
  { id: "calendarforge", label: "CalendarForge", href: "http://192.168.74.102:8095/" },
  { id: "journalforge", label: "JournalForge", href: "http://192.168.74.102:8000/" },
  { id: "swingforge", label: "SwingForge", href: "http://192.168.74.102:8501/" },
];

/**
 * Determine whether the full-shell Morningstar chrome is active for WireForge.
 *
 * Respects `?FORGE_UI_SHELL=0` query override and `forge-ui:flag:FORGE_UI_SHELL=0`.
 *
 * @returns True when the Forge shell should mount and style the page.
 */
function isForgeShellEnabled(): boolean {
  try {
    const q = new URL(window.location.href).searchParams.get("FORGE_UI_SHELL");
    if (q === "0" || q === "false") return false;
    if (q === "1" || q === "true") return true;
  } catch {
    // Ignore malformed location URLs in test environments.
  }
  try {
    const stored = window.localStorage.getItem(SHELL_FLAG_STORAGE_KEY);
    if (stored === "0" || stored === "false") return false;
  } catch {
    // Ignore restricted localStorage access.
  }
  return true;
}

/**
 * Load saved shell theme and density preferences, defaulting to Morningstar Comfortable.
 *
 * @returns Initial theme and density settings for WireForge.
 */
function loadInitialPrefs(): { theme: ForgeThemeName; density: ForgeDensityName } {
  try {
    const raw = window.localStorage.getItem(SHELL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { theme?: string; density?: string };
      return {
        theme: VALID_THEMES.has(parsed.theme ?? "")
          ? (parsed.theme as ForgeThemeName)
          : "morningstar",
        density: VALID_DENSITIES.has(parsed.density ?? "")
          ? (parsed.density as ForgeDensityName)
          : "comfortable",
      };
    }
  } catch {
    // Fall back to canonical Morningstar defaults.
  }
  return { theme: "morningstar", density: "comfortable" };
}

/**
 * Synchronize Forge shell attributes onto root HTML and body elements.
 *
 * @param enabled - Whether `forge-shell-active` is enabled.
 * @param theme - Selected Forge UI theme identifier.
 * @param density - Selected layout density identifier.
 */
function applyShellDomAttributes(
  enabled: boolean,
  theme: ForgeThemeName,
  density: ForgeDensityName
): void {
  const targets = [document.documentElement, document.body].filter(Boolean);
  const isDark = DARK_THEMES.has(theme);
  for (const el of targets) {
    if (!enabled) {
      el.classList.remove("forge-shell-active");
      el.removeAttribute("data-forge-shell");
      el.removeAttribute("data-theme");
      el.removeAttribute("data-density");
      continue;
    }
    el.classList.add("forge-shell-active");
    el.classList.toggle("dark", isDark);
    el.setAttribute("data-forge-shell", "wireforge");
    el.setAttribute("data-theme", theme);
    el.setAttribute("data-density", density);
  }
}

/**
 * Global 46px Forge Suite navigation strip and theme/density controls for WireForge.
 *
 * Applies Morningstar Classic Light (`#f4eee1` warm parchment canvas, `#ffffff`
 * surfaces, Oxford Navy `#002040` accents) across WireForge while keeping
 * `?FORGE_UI_SHELL=0` instant rollback functional.
 *
 * @returns The global suite header element, or `null` when rolled back.
 *
 * Calls / Flow:
 * - Reads `forge-ui:v1:wireforge:shell` from `localStorage` on mount.
 * - Updates `data-theme`, `data-density`, and `forge-shell-active` on `<html>`/`<body>`.
 */
export function ForgeGlobalStrip() {
  const [enabled] = useState<boolean>(() => isForgeShellEnabled());
  const [prefs, setPrefs] = useState<{
    theme: ForgeThemeName;
    density: ForgeDensityName;
  }>(() => loadInitialPrefs());

  useEffect(() => {
    applyShellDomAttributes(enabled, prefs.theme, prefs.density);
  }, [enabled, prefs.theme, prefs.density]);

  if (!enabled) {
    return null;
  }

  const updatePrefs = (next: { theme: ForgeThemeName; density: ForgeDensityName }) => {
    setPrefs(next);
    try {
      window.localStorage.setItem(SHELL_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or sandbox errors.
    }
  };

  return (
    <header className="forge-global-strip" data-forge-strip="wireforge">
      <div className="forge-global-strip__left">
        <span className="forge-global-strip__brand">
          <span className="forge-global-strip__mark">FG</span>
          <span>Forge Suite</span>
        </span>
        <nav className="forge-global-strip__nav" aria-label="Forge Applications">
          {FORGE_APPS.map((app) => (
            <a
              key={app.id}
              className="forge-global-strip__link"
              href={app.href}
              aria-current={app.id === "wireforge" ? "page" : undefined}
            >
              {app.label}
            </a>
          ))}
        </nav>
      </div>
      <div className="forge-global-strip__controls">
        <label className="forge-global-strip__control">
          <span>Theme</span>
          <select
            className="forge-global-strip__select"
            aria-label="Theme"
            value={prefs.theme}
            onChange={(e) =>
              updatePrefs({
                ...prefs,
                theme: e.target.value as ForgeThemeName,
              })
            }
          >
            <option value="morningstar">Morningstar</option>
            <option value="bloomberg">Bloomberg</option>
            <option value="modern">Modern</option>
            <option value="cyber">Cyber</option>
          </select>
        </label>
        <label className="forge-global-strip__control">
          <span>Density</span>
          <select
            className="forge-global-strip__select"
            aria-label="Density"
            value={prefs.density}
            onChange={(e) =>
              updatePrefs({
                ...prefs,
                density: e.target.value as ForgeDensityName,
              })
            }
          >
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
          </select>
        </label>
      </div>
    </header>
  );
}
