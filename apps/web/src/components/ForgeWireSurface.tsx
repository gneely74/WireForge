/**
 * @file ForgeWireSurface.tsx
 * @description Scoped Forge UI shell for WireForge's live NewsWire stream (`FORGE_UI_V1_WIRE`).
 *
 * Persists user theme/density preferences under `forge-ui:v1:wireforge:wire`
 * (defaulting to `bloomberg` + `compact`) and displays an authentic live feed
 * connection badge (`LIVE` / `DISCONNECTED`) driven directly by `useWireWebSocket()`.
 */

import React, { useEffect, useState, type ReactNode } from "react";
import "../styles/forge-wire.css";

type ForgeThemeName = "morningstar" | "bloomberg" | "modern" | "cyber";
type ForgeDensityMode = "comfortable" | "compact";

const FORGE_THEMES: ForgeThemeName[] = ["bloomberg", "cyber", "morningstar", "modern"];
const FORGE_DENSITIES: ForgeDensityMode[] = ["compact", "comfortable"];
const STORAGE_KEY = "forge-ui:v1:wireforge:wire";

interface WirePrefs {
  theme: ForgeThemeName;
  density: ForgeDensityMode;
}

/**
 * Loads saved WireForge NewsWire appearance preferences safely.
 *
 * @returns Saved theme and density preferences, defaulting to `bloomberg` / `compact`
 */
function loadWirePrefs(): WirePrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WirePrefs>;
      if (parsed.theme && FORGE_THEMES.includes(parsed.theme)) {
        return {
          theme: parsed.theme,
          density:
            parsed.density && FORGE_DENSITIES.includes(parsed.density)
              ? parsed.density
              : "compact",
        };
      }
    }
  } catch {
    // Blocked storage falls back to defaults.
  }
  return { theme: "bloomberg", density: "compact" };
}

function isGlobalForgeShellActive(): boolean {
  try {
    const q = new URL(window.location.href).searchParams.get("FORGE_UI_SHELL");
    if (q === "0" || q === "false") return false;
    if (q === "1" || q === "true") return true;
  } catch {
    // Ignore malformed location URLs in non-browser harnesses.
  }
  try {
    const stored = window.localStorage.getItem("forge-ui:flag:FORGE_UI_SHELL");
    if (stored === "0" || stored === "false") return false;
  } catch {
    // Ignore restricted localStorage access.
  }
  return true;
}

/** Props accepted by {@link ForgeWireSurface}. */
export interface ForgeWireSurfaceProps {
  /** Authentic WebSocket connection state from `useWireWebSocket()`. */
  isConnected: boolean;
  /** Child `<NewsWire />` stream rendered inside the scoped wrapper. */
  children: ReactNode;
}

/**
 * Renders the scoped Gate 3 WireForge NewsWire surface bar and container.
 *
 * @param props - Live WebSocket status flag and child `<NewsWire />` component
 * @returns Scoped `[data-forge-ui="wire"]` container element
 */
export const ForgeWireSurface: React.FC<ForgeWireSurfaceProps> = ({
  isConnected,
  children,
}) => {
  const [prefs, setPrefs] = useState<WirePrefs>(loadWirePrefs);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Non-fatal when localStorage is blocked.
    }
  }, [prefs]);

  const isDark = prefs.theme === "bloomberg" || prefs.theme === "cyber";

  if (isGlobalForgeShellActive()) {
    return <>{children}</>;
  }

  return (
    <div
      data-forge-ui="wire"
      data-theme={prefs.theme}
      data-density={prefs.density}
      className={`forge-ui-root${isDark ? " dark" : ""}`}
    >
      <div
        className="forge-ui-strip forge-wire-bar"
        role="region"
        aria-label="WireForge Appearance and Stream Status"
      >
        <div className="forge-wire-meta">
          <span className="forge-ui-status">NewsWire Pilot</span>
          <span
            className={`forge-ui-status ${
              isConnected ? "forge-ui-status--gain" : "forge-ui-status--loss"
            }`}
          >
            {isConnected ? "WS LIVE" : "WS DISCONNECTED"}
          </span>
        </div>
        <div className="forge-wire-controls">
          <label className="forge-wire-control">
            <span>Theme</span>
            <select
              aria-label="WireForge theme"
              className="forge-wire-select"
              value={prefs.theme}
              onChange={(e) =>
                setPrefs((prev) => ({
                  ...prev,
                  theme: e.target.value as ForgeThemeName,
                }))
              }
            >
              {FORGE_THEMES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="forge-wire-control">
            <span>Density</span>
            <select
              aria-label="WireForge density"
              className="forge-wire-select"
              value={prefs.density}
              onChange={(e) =>
                setPrefs((prev) => ({
                  ...prev,
                  density: e.target.value as ForgeDensityMode,
                }))
              }
            >
              {FORGE_DENSITIES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div className="forge-wire-body">{children}</div>
    </div>
  );
};
