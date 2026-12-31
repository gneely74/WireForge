import { afterAll, describe, expect, it, vi } from "vitest";
import app from "../src/index.js";
import { globalOptionsScanner } from "../src/services/options-scanner.js";
import { globalSignalsMonitor } from "../src/services/signals-monitor.js";

// Stub fetch before app imports start polling. Unlisted feeds stay offline.
vi.hoisted(() => {
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname } = new URL(url);
    if (pathname === "/api/2/streams/trending.json") return Response.json({ messages: [] });
    if (pathname === "/api/macro/rates") {
      const terms = ["M1", "M3", "M6", "Y1", "Y2", "Y3", "Y5", "Y7", "Y10", "Y20", "Y30"];
      const tenors = terms.map((term, i) => ({ term, rate: 3 + i / 10 }));
      return Response.json({
        success: true,
        rates: { SOFR: 3, ...Object.fromEntries(tenors.map(t => [`TREASURY_${t.term}`, t.rate])) },
        tenors,
        spreads: { spread10y2y: 0.4, isInverted10y2y: false },
      });
    }
    if (pathname === "/stablecoins") {
      const supply = [100, 50, 10, 5, 3];
      return Response.json({
        peggedAssets: ["USDT", "USDC", "DAI", "USDS", "USDe"].map((symbol, i) => ({
          id: String(i), name: symbol, symbol, price: 1, circulating: { peggedUSD: supply[i] * 1e9 },
        })),
      });
    }
    if (pathname === "/stablecoincharts/all") {
      return Response.json([{ date: 1735689600, totalCirculatingUSD: { peggedUSD: 168e9 } }]);
    }
    throw new Error("Offline API test");
  });
});
afterAll(() => vi.unstubAllGlobals());

describe("WireForge Backend API Test Suite", () => {
  it("GET /v1/health returns 200 and ok status", async () => {
    const res = await app.request("/v1/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.service).toBe("WireForge API");
  });

  it("GET /v1/openapi.json returns valid OpenAPI 3.1 schema", async () => {
    const res = await app.request("/v1/openapi.json");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.openapi).toBe("3.1.0");
    expect(body.paths["/v1/news"]).toBeDefined();
    expect(body.paths["/v1/flow"]).toBeDefined();
  });

  it("GET /v1/news returns news articles array", async () => {
    const res = await app.request("/v1/news");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
  });

  it("POST /v1/news adds article and filters correctly by category", async () => {
    const testArticle = {
      title: `SEC Form 8-K Test Filing ${Date.now()}`,
      summary: "Material agreement test disclosure",
      tickers: ["NVDA"],
      category: "sec",
      impact: "high",
      sentiment: "bullish",
      source: "SEC EDGAR",
      url: `https://www.sec.gov/Archives/edgar/data/test-${Date.now()}`,
    };
    const postRes = await app.request("/v1/news", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(testArticle),
    });
    expect(postRes.status).toBe(201);

    const res = await app.request("/v1/news?category=sec");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.every((a: any) => a.category === "sec")).toBe(true);
    expect(body.data.some((a: any) => a.title === testArticle.title)).toBe(true);

    // Negative filtering: exclude "sec" should NOT contain testArticle
    const resExclude = await app.request("/v1/news?excludeCategories=sec");
    expect(resExclude.status).toBe(200);
    const bodyExclude = await resExclude.json();
    expect(bodyExclude.data.every((a: any) => a.category !== "sec")).toBe(true);

    // Negative ticker filtering: exclude "NVDA" should NOT contain NVDA articles
    const resExcludeTicker = await app.request("/v1/news?excludeTickers=NVDA");
    expect(resExcludeTicker.status).toBe(200);
    const bodyExcludeTicker = await resExcludeTicker.json();
    expect(bodyExcludeTicker.data.every((a: any) => !a.tickers.includes("NVDA"))).toBe(true);
  });

  it("GET /v1/news/stats returns news counts and deduplication stats", async () => {
    const res = await app.request("/v1/news/stats");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.totalArticles).toBeGreaterThanOrEqual(1);
    expect(body.dedupe).toBeDefined();
    expect(typeof body.dedupe.fingerprintsCount).toBe("number");
  });

  it("POST /v1/news deduplicates exact duplicate and near-duplicate articles", async () => {
    const uniqueTitle = `Amazon expands project Kuiper satellite network ${Date.now()}`;
    const payload1 = {
      title: `${uniqueTitle} - Reuters`,
      summary: "Amazon expands satellite broadband constellation.",
      tickers: ["AMZN"],
      category: "general",
      impact: "medium",
      sentiment: "bullish",
      source: "Reuters",
      url: `https://reuters.com/amzn-satellite-${Date.now()}?utm_source=rss`,
    };

    const res1 = await app.request("/v1/news", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload1),
    });
    expect(res1.status).toBe(201);
    const body1 = await res1.json();
    expect(body1.success).toBe(true);

    // Duplicate post with different publisher suffix and UTM tracking (Tier 1 & 2)
    const payload2 = {
      title: `${uniqueTitle} | Bloomberg`,
      summary: "Amazon expands satellite broadband constellation.",
      tickers: ["AMZN"],
      category: "general",
      impact: "medium",
      sentiment: "bullish",
      source: "Bloomberg",
      url: `https://reuters.com/amzn-satellite-${Date.now()}?utm_source=twitter`,
    };

    const res2 = await app.request("/v1/news", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload2),
    });
    expect(res2.status).toBe(409);
    const body2 = await res2.json();
    expect(body2.success).toBe(false);
    expect(body2.message).toContain("Duplicate article detected");
  });

  it("GET /v1/flow returns unusual options activity trades", async () => {
    globalOptionsScanner.addTrade({
      ticker: "SPY",
      expiration: "2026-09-18",
      strike: 750,
      contractType: "CALL",
      spotPrice: 754.05,
      tradePrice: 4.85,
      size: 2500,
      openInterest: 1800,
      volume: 3800,
      premium: 1212500,
      orderType: "sweep",
      side: "above_ask",
      sentiment: "bullish",
      isGolden: true,
      dte: 2,
      exchange: "OPRA",
    });

    const res = await app.request("/v1/flow");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0].ticker).toBeDefined();
    expect(body.data[0].premium).toBeGreaterThan(0);
  });

  it("supports multi-ticker ingestion and Put/Call sentiment filtering", async () => {
    globalOptionsScanner.addTrade({
      ticker: "QQQ",
      expiration: "2026-09-18",
      strike: 705,
      contractType: "PUT",
      spotPrice: 710.25,
      tradePrice: 3.15,
      size: 1500,
      openInterest: 2200,
      volume: 4500,
      premium: 472500,
      orderType: "sweep",
      side: "above_ask",
      sentiment: "bearish",
      isGolden: false,
      dte: 1,
      exchange: "PHLX",
    });

    const resAll = await app.request("/v1/flow?ticker=QQQ");
    expect(resAll.status).toBe(200);
    const bodyAll = await resAll.json();
    expect(bodyAll.data.some((t: any) => t.ticker === "QQQ" && t.contractType === "PUT")).toBe(true);
    expect(bodyAll.total).toBe(bodyAll.data.length);

    const resBear = await app.request("/v1/flow?sentiment=bearish");
    expect(resBear.status).toBe(200);
    const bodyBear = await resBear.json();
    expect(bodyBear.data.every((t: any) => t.sentiment === "bearish")).toBe(true);
    expect(bodyBear.total).toBe(bodyBear.data.length);
  });

  it("GET /v1/flow/stats returns options sentiment ratio", async () => {
    const res = await app.request("/v1/flow/stats");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.totalTrades).toBeGreaterThan(0);
    expect(typeof body.data.bullishRatio).toBe("number");
  });

  it("GET /v1/flow supports offset pagination and returns total counts", async () => {
    const res = await app.request("/v1/flow?limit=1&offset=0");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.length).toBe(1);
    expect(body.total).toBeGreaterThanOrEqual(2);
    expect(body.offset).toBe(0);
    expect(body.limit).toBe(1);

    const resOffset = await app.request("/v1/flow?limit=1&offset=1");
    expect(resOffset.status).toBe(200);
    const bodyOffset = await resOffset.json();
    expect(bodyOffset.data.length).toBe(1);
    expect(bodyOffset.data[0].id).not.toBe(body.data[0].id);
  });

  it("GET /v1/signals returns market signals", async () => {
    globalSignalsMonitor.addSignal({
      ticker: "NVDA",
      type: "rvol_spike",
      title: "NVDA unusual volume spike exceeding 3x 20-day average",
      description: "Relative volume spike on semiconductor buying",
      metric: "RVOL 3.2x",
      sentiment: "bullish",
    });

    const res = await app.request("/v1/signals");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data[0].ticker).toBe("NVDA");
  });

  it("GET /v1/proxy/candles does NOT return fake synthetic candles when services are offline", async () => {
    const res = await app.request("/v1/proxy/candles?symbol=SPY");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.source).toBe("unavailable");
    expect(body.candles).toEqual([]);
  });

  it("GET /v1/signals/movers returns top gainers and losers", async () => {
    const res = await app.request("/v1/signals/movers");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.gainers)).toBe(true);
    expect(Array.isArray(body.losers)).toBe(true);
  });

  it("GET /v1/calendars/earnings returns earnings schedule or explicit unavailable state", async () => {
    const res = await app.request("/v1/calendars/earnings");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(typeof body.count).toBe("number");
    if (body.error) {
      expect(body.error).toBe("CALENDARFORGE_UNAVAILABLE");
      expect(body.source).toBe("unreachable");
    }
  });

  it("GET /v1/calendars/economic returns economic calendar releases or explicit unavailable state", async () => {
    const res = await app.request("/v1/calendars/economic");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    expect(typeof body.count).toBe("number");
    if (body.error) {
      expect(body.error).toBe("CALENDARFORGE_UNAVAILABLE");
      expect(body.source).toBe("unreachable");
    }
  });

  it("GET /v1/ecosystem/status returns health of sibling services", async () => {
    const res = await app.request("/v1/ecosystem/status");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.tradingAgent).toBeDefined();
    expect(body.data.chartforge).toBeDefined();
  });

  it("GET /v1/social/sentiment/:symbol returns sentiment object", async () => {
    const res = await app.request("/v1/social/sentiment/NVDA");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.symbol).toBe("NVDA");
    expect(typeof body.bullishPct).toBe("number");
    expect(typeof body.totalMessages).toBe("number");
  });

  it("GET /v1/social/trending returns trending symbols", async () => {
    const res = await app.request("/v1/social/trending");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
  });

  it("GET /v1/macro/stablecoins returns stablecoin status", async () => {
    const res = await app.request("/v1/macro/stablecoins");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toBeDefined();
    expect(body.data.summary).toBeDefined();
    expect(body.data.summary.totalCirculatingUsd).toBeGreaterThan(100000000000); // > $100B
    expect(Array.isArray(body.data.assets)).toBe(true);
    expect(body.data.assets.length).toBeGreaterThanOrEqual(5);
    expect(body.data.assets[0].symbol).toBe("USDT");
    expect(body.data.history).toBeDefined();
    expect(Array.isArray(body.data.history["30D"])).toBe(true);
    expect(body.data.history["30D"].length).toBeGreaterThan(0);
  });

  it("GET /v1/macro/indicators includes stablecoin supply", async () => {
    const res = await app.request("/v1/macro/indicators");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.data)).toBe(true);
    const sc = body.data.find((item: any) => item.id === "stablecoin_supply");
    expect(sc).toBeDefined();
    expect(sc.current_value).toBeGreaterThan(150);
  });

  it("GET /v1/macro/yield-curve returns SOFR and U.S. Treasury curve", async () => {
    const res = await app.request("/v1/macro/yield-curve");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toBeDefined();
    expect(body.data.rates).toBeDefined();

    // Verify key rates exist and are positive numbers
    expect(typeof body.data.rates.SOFR).toBe("number");
    expect(body.data.rates.SOFR).toBeGreaterThan(0);
    expect(typeof body.data.rates.TREASURY_M1).toBe("number");
    expect(typeof body.data.rates.TREASURY_M3).toBe("number");
    expect(typeof body.data.rates.TREASURY_Y2).toBe("number");
    expect(typeof body.data.rates.TREASURY_Y10).toBe("number");
    expect(typeof body.data.rates.TREASURY_Y30).toBe("number");

    // Verify spreads and inversion metrics
    expect(body.data.spreads).toBeDefined();
    expect(typeof body.data.spreads.spread10y2y).toBe("number");
    expect(typeof body.data.spreads.isInverted10y2y).toBe("boolean");

    // Verify tenors array
    expect(Array.isArray(body.data.tenors)).toBe(true);
    expect(body.data.tenors.length).toBeGreaterThanOrEqual(10);
    expect(body.data.source).toContain("ValueForge");
  });
});
