/**
 * @file Exercise ValueForge screener responses through the runway service and
 * Hono route without contacting upstreams or reading or writing local caches.
 */
import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";
import { biotechRouter } from "../src/routes/biotech.js";
import { BiotechService } from "../src/services/biotech-service.js";

vi.mock("../src/services/options-db.js", () => ({ globalOptionsDb: {} }));
vi.mock("node:fs", () => ({
  default: { existsSync: () => false, mkdirSync: vi.fn(), writeFileSync: vi.fn() },
}));

afterEach(() => vi.unstubAllGlobals());

const company = {
  ticker: "TEST",
  company_name: "Test Biotech",
  latest_fy: 2025,
  latest_current_assets: 100_000,
  market_cap: 500_000,
};

/**
 * Supply a single offline screener page to a fresh service instance.
 * @param cfo Annual operating cash flow or missing value.
 * @param income Annual net income or missing value.
 * @returns The runway response for the supplied financials.
 */
function runway(cfo: number | null, income: number | null) {
  vi.stubGlobal("fetch", async () => Response.json({
    results: [{ ...company, latest_cfo: cfo, latest_net_income: income }],
  }));
  return new BiotechService().getCashRunway();
}

it.each([[null, null], [0, 0], [null, 0], [0, null]])(
  "excludes indeterminate CFO %s and income %s without reporting an outage",
  async (cfo, income) => {
    const result = await runway(cfo, income);
    expect(result.error).toBeUndefined();
    expect(result.data).toEqual([]);
  },
);

it("keeps a 0.04-month runway in dilution danger after rounding", async () => {
  const result = await runway(-30_000_000, null);
  expect(result.data).toMatchObject([{ monthsCash: 0.1, dangerDilution: true }]);
});

it.each([[100, 0], [null, 100]])(
  "reports self-funding for CFO %s and income %s",
  async (cfo, income) => {
    const result = await runway(cfo, income);
    expect(result.data).toMatchObject([{ monthsCash: 999, dangerDilution: false }]);
  },
);

it("returns a sanitized 503 during an outage and retries the same query on recovery", async () => {
  const app = new Hono().route("/v1/biotech", biotechRouter);
  const path = "/v1/biotech/cash-runway";
  const upstream = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", upstream);

  const unavailable = await app.request(path);
  expect(unavailable.status).toBe(503);
  // Pin the entire envelope so neither internal endpoints nor exception details can leak.
  expect(await unavailable.json()).toEqual({
    data: [],
    count: 0,
    source: "ValueForge",
    updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
    error: "CASH_RUNWAY_UNAVAILABLE",
    message: "Cash runway data is temporarily unavailable.",
    actionable: "Check ValueForge availability and retry the request.",
  });

  upstream.mockResolvedValue(Response.json({
    results: [{ ...company, latest_net_income: -200_000 }],
  }));
  const recovered = await app.request(path);
  expect(recovered.status).toBe(200);
  expect(await recovered.json()).toMatchObject({
    data: [{ monthsCash: 6, dangerDilution: false }],
  });
});
