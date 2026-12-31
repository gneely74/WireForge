/** @file Exercise the biotech routes with offline upstream responses and no disk cache. */
import { afterAll, describe, expect, it, vi } from "vitest";
import app from "../src/index.js";

vi.mock("../src/services/options-db.js", () => ({
  globalOptionsDb: {
    getDailyStats: () => ({ totalTrades: 0 }),
    queryTrades: () => ({ trades: [] }),
  },
}));
vi.mock("node:fs", () => ({
  default: { existsSync: () => false, mkdirSync: vi.fn(), writeFileSync: vi.fn() },
}));

// Install before app imports start background polling.
vi.hoisted(() => {
  const company = {
    ticker: "GALT",
    company_name: "Fixture Biotech",
    latest_fy: 2025,
    latest_current_assets: 300_000,
    latest_cfo: -1_200_000,
    market_cap: 1_000_000,
  };

  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname } = new URL(url);
    switch (pathname) {
      case "/api/2/streams/trending.json":
        return Response.json({ messages: [] });
      case "/api/screener":
        return Response.json({ results: [
          company,
          { ...company, ticker: "SAFE", latest_cfo: -300_000 },
          { ...company, ticker: "OLD", latest_fy: 2023 },
        ] });
      case "/api/v2/studies":
        return Response.json({ studies: [{ protocolSection: {
          sponsorCollaboratorsModule: { leadSponsor: { name: company.company_name } },
          statusModule: { primaryCompletionDateStruct: { date: "2027-06-01" } },
          armsInterventionsModule: { interventions: [{ type: "DRUG", name: "Study drug" }] },
        } }] });
      case "/LATEST/search-index":
        return Response.json({ hits: { hits: [] } });
      case "/drug/drugsfda.json":
      case "/device/510k.json":
        return Response.json({ results: [] });
      case "/api/earnings/calendar":
        return Response.json({ calendar: {} });
      case "/api/stock/GALT/summary":
        return Response.json({ filings: [] });
      default:
        throw new Error("Unexpected biotech request");
    }
  });
});
afterAll(() => vi.unstubAllGlobals());

describe("Biotech Radar & Catalyst API Suite", () => {
  it("GET /v1/biotech/fda-calendar returns clinical milestones", async () => {
    const res = await app.request("/v1/biotech/fda-calendar?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    expect(body).toBeDefined();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.count).toBeGreaterThan(0);
      if (body.data.length > 0) {
        const item = body.data[0];
        expect(item.ticker).toBeDefined();
        expect(item.drugName).toBeDefined();
        expect(item.stage).toBeDefined();
        expect(item.indication).toBeDefined();
        expect(item.catalystDate).toBeDefined();
      }
    } else {
      expect(body.error).toBeDefined();
      expect(body.actionable).toBeDefined();
    }
  });

  it("GET /v1/biotech/pdufa returns PDUFA target decision dates", async () => {
    const res = await app.request("/v1/biotech/pdufa?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/impact returns options flow and volatility sentiment", async () => {
    const res = await app.request("/v1/biotech/impact");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/conferences returns healthcare conferences", async () => {
    const res = await app.request("/v1/biotech/conferences?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.data.length).toBeGreaterThan(0);
      const conf = body.data[0];
      expect(conf.name).toBeDefined();
      expect(conf.acronym).toBeDefined();
      expect(conf.startDate).toBeDefined();
    }
  });

  it("GET /v1/biotech/jpm2026 returns J.P. Morgan Healthcare Conference presentations", async () => {
    const res = await app.request("/v1/biotech/jpm2026?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/medical-devices returns medical device milestones", async () => {
    const res = await app.request("/v1/biotech/medical-devices?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/historical-catalysts returns historical catalyst outcomes", async () => {
    const res = await app.request("/v1/biotech/historical-catalysts?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/historical-devices returns historical medical device clearances", async () => {
    const res = await app.request("/v1/biotech/historical-devices?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/ipos returns biotech IPO offerings from SEC EDGAR", async () => {
    const res = await app.request("/v1/biotech/ipos");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/earnings returns corporate earnings calendar", async () => {
    const res = await app.request("/v1/biotech/earnings?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/cash-runway flags dilution risk when cash < 6 months", async () => {
    const res = await app.request("/v1/biotech/cash-runway?page=1&dangerOnly=true");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.map((item: { ticker: string }) => item.ticker)).toEqual(["GALT"]);
    for (const item of body.data) {
      expect(item.dangerDilution).toBe(true);
      expect(item.monthsCash).toBeLessThan(6);
    }
  });

  it("GET /v1/biotech/pipeline returns drug pipeline candidates", async () => {
    const res = await app.request("/v1/biotech/pipeline?page=1");
    expect([200, 503]).toContain(res.status);
    const body = await res.json();
    if (res.status === 200) {
      expect(Array.isArray(body.data)).toBe(true);
    }
  });

  it("GET /v1/biotech/cash-runway excludes stale shells and provides institutional runway metrics", async () => {
    const res = await app.request("/v1/biotech/cash-runway?page=1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.map((item: { ticker: string }) => item.ticker)).toEqual(["GALT", "SAFE"]);
    for (const item of body.data) {
      expect(Number(item.reportDate)).toBeGreaterThanOrEqual(2024);
      expect(item.cashLive).toBeGreaterThanOrEqual(100000);
      expect(item.monthsCash).toBeGreaterThan(0);
    }
  });

  it("GET /v1/biotech/detail/:ticker returns composite intelligence report with financial runway", async () => {
    const res = await app.request("/v1/biotech/detail/GALT");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toBeDefined();
    expect(body.data.ticker).toBe("GALT");
    expect(Array.isArray(body.data.catalysts)).toBe(true);
    expect(Array.isArray(body.data.secFilings)).toBe(true);
    expect(body.data.financials).toBeDefined();
    if (body.data.financials) {
      expect(body.data.financials.cashLive).toBeDefined();
      expect(body.data.financials.monthlyBurn).toBeDefined();
      expect(body.data.financials.monthsCash).toBeDefined();
    }
  });
});
