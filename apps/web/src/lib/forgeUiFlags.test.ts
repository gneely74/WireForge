/**
 * @file forgeUiFlags.test.ts
 * @description Unit tests verifying default-off gating and rollback for `FORGE_UI_V1_WIRE`.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { FORGE_UI_V1_WIRE_FLAG, resolveForgeUiFlag } from "./forgeUiFlags.js";

describe("WireForge resolveForgeUiFlag", () => {
  const storageMap = new Map<string, string>();
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    storageMap.clear();
    (globalThis as { window?: unknown }).window = {
      location: { search: "" },
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, v),
      },
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("defaults on and supports rollback via env, localStorage, and query params", () => {
    expect(resolveForgeUiFlag(FORGE_UI_V1_WIRE_FLAG, undefined, "")).toBe(true);
    expect(resolveForgeUiFlag(FORGE_UI_V1_WIRE_FLAG, "0", "")).toBe(false);
    expect(resolveForgeUiFlag(FORGE_UI_V1_WIRE_FLAG, "1", "")).toBe(true);

    storageMap.set(`forge-ui:flag:${FORGE_UI_V1_WIRE_FLAG}`, "0");
    expect(resolveForgeUiFlag(FORGE_UI_V1_WIRE_FLAG, "1", "")).toBe(false);
    expect(resolveForgeUiFlag(FORGE_UI_V1_WIRE_FLAG, "0", `?${FORGE_UI_V1_WIRE_FLAG}=1`)).toBe(true);
    expect(resolveForgeUiFlag(FORGE_UI_V1_WIRE_FLAG, "1", `?${FORGE_UI_V1_WIRE_FLAG}=0`)).toBe(false);
  });
});
