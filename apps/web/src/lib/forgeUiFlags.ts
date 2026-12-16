/**
 * @file forgeUiFlags.ts
 * @description Per-surface feature-flag helpers for WireForge (`FORGE_UI_V1_WIRE`).
 *
 * Precedence (default-ON after Gate 5 promotion):
 *   1. URL query parameter (`?<FLAG_NAME>=1|0|true|false`)
 *   2. `localStorage.getItem("forge-ui:flag:<FLAG_NAME>")`
 *   3. Build-time environment override (`envDefault`)
 *   4. Default `true` (rolls back to baseline NewsWire shell when set to `"0"`)
 */

/** Canonical surface flag guarding the WireForge NewsWire Forge UI wrapper. */
export const FORGE_UI_V1_WIRE_FLAG = "FORGE_UI_V1_WIRE";

/**
 * Parses a boolean toggle string (`"1"`/`"true"`/`"yes"` vs `"0"`/`"false"`/`"no"`).
 *
 * @param raw - Raw toggle string from query, storage, or env var
 * @returns Parsed boolean toggle or `null` when unset/unrecognized
 */
export function parseFlagToggle(raw: string | null | undefined): boolean | null {
  if (raw == null) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes") {
    return true;
  }
  if (normalized === "0" || normalized === "false" || normalized === "no") {
    return false;
  }
  return null;
}

/**
 * Resolves whether a named Forge UI surface pilot should mount in WireForge.
 *
 * @param flagName - Canonical surface flag name (`FORGE_UI_V1_WIRE`)
 * @param envDefault - Optional build-time environment flag string
 * @param search - Optional URL query string override (defaults to `window.location.search`)
 * @returns `true` if enabled; `false` by default
 */
export function resolveForgeUiFlag(
  flagName: string,
  envDefault?: string,
  search?: string,
): boolean {
  const querySource =
    search !== undefined
      ? search
      : typeof window !== "undefined"
        ? window.location.search
        : "";

  if (querySource) {
    try {
      const params = new URLSearchParams(querySource);
      const queryToggle = parseFlagToggle(params.get(flagName));
      if (queryToggle !== null) return queryToggle;
    } catch {
      // Ignore malformed query strings.
    }
  }

  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const storedToggle = parseFlagToggle(
        window.localStorage.getItem(`forge-ui:flag:${flagName}`),
      );
      if (storedToggle !== null) return storedToggle;
    }
  } catch {
    // Blocked storage preserves default-off behavior.
  }

  return parseFlagToggle(envDefault) ?? true;
}
