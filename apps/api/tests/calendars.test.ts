/**
 * @file calendars.test.ts
 * @description Deterministic contract tests for WireForge's CalendarForge integration.
 *
 * Verifies:
 * - Removal of the legacy Q3 2026 default on `EarningsEventSchema.fiscalQuarter`.
 * - Unknown timing stays `"UNKNOWN"` (never coerced to `"DURING"`).
 * - Unknown economic impact stays `"unknown"` (never coerced to `"medium"`).
 * - Cache hits preserve original `verifiedAt` and never extend `expiresAt`.
 * - Webhook reschedule dual-date invalidation, cancellation, and stale revision rejection.
 */

import { describe, expect, it, vi } from "vitest";
import { EarningsEventSchema } from "@wireforge/shared";
import { CalendarForgeClient } from "../src/services/calendarforge-client.js";
import { CalendarsService } from "../src/services/calendars-service.js";

describe("WireForge CalendarForge Contract", () => {
  it("does not default fiscalQuarter to Q3 2026 and preserves UNKNOWN timing", () => {
    const parsed = EarningsEventSchema.parse({
      id: "earn-1",
      ticker: "TEST",
      companyName: "Test Corp",
      date: "2027-01-20",
      timing: "UNKNOWN",
    });
    expect(parsed.fiscalQuarter).toBeUndefined();
    expect(parsed.timing).toBe("UNKNOWN");
  });

  it("retains original verifiedAt on cache hits and expires cleanly without restarting clock", async () => {
    let now = new Date("2026-12-15T12:00:00Z");
    let fetchCalls = 0;

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      fetchCalls++;
      const urlStr = String(url);
      if (fetchCalls <= 2) {
        const isEarnings = urlStr.includes("event_type=earnings");
        return new Response(
          JSON.stringify({
            events: [
              isEarnings
                ? {
                    id: "ev-earn-1",
                    event_type: "earnings",
                    status: "estimated",
                    current_revision: 1,
                    title: "AAPL Earnings",
                    country: "US",
                    currency: "USD",
                    issuer_symbol: "AAPL",
                    issuer_name: "Apple Inc.",
                    impact: "unknown",
                    event_date: "2027-01-10",
                    event_timestamp: null,
                    timing_window: "unknown",
                    source_timezone: "America/New_York",
                    confidence: "estimated",
                    fiscal_quarter: null,
                    forecast: null,
                    previous: null,
                    actual: null,
                    eps_estimate: 0,
                    eps_actual: null,
                    revenue_estimate: "0",
                    revenue_actual: null,
                    source_provider: "nasdaq_earnings",
                    verified_at: "2026-12-15T12:00:00Z",
                    expires_at: "2026-12-15T18:00:00Z",
                  }
                : {
                    id: "ev-eco-1",
                    event_type: "economic",
                    status: "confirmed",
                    current_revision: 1,
                    title: "Existing Home Sales",
                    country: "US",
                    currency: "USD",
                    issuer_symbol: null,
                    issuer_name: null,
                    impact: "unknown",
                    event_date: "2026-12-18",
                    event_timestamp: null,
                    timing_window: "unknown",
                    source_timezone: null,
                    confidence: "confirmed",
                    fiscal_quarter: null,
                    forecast: "4.1M",
                    previous: "0",
                    actual: null,
                    eps_estimate: null,
                    eps_actual: null,
                    revenue_estimate: null,
                    revenue_actual: null,
                    source_provider: "nasdaq_economic",
                    verified_at: "2026-12-15T12:00:00Z",
                    expires_at: "2026-12-15T18:00:00Z",
                  },
            ],
            coverage: {
              available: true,
              status: "complete",
              start_date: "2026-12-15",
              end_date: "2027-01-14",
              verified_at: "2026-12-15T12:00:00Z",
              expires_at: "2026-12-15T18:00:00Z",
              is_expired: false,
              missing_providers: [],
              reason: null,
            },
          }),
          { status: 200 },
        );
      }
      throw new Error("CalendarForge offline");
    }) as unknown as typeof fetch;

    const cf = new CalendarForgeClient({
      baseUrl: "http://calendarforge.local",
      enabled: true,
      fetchImpl: mockFetch,
      nowFn: () => now,
    });
    const svc = new CalendarsService(cf, () => now);

    const earn1 = await svc.getEarnings();
    expect(earn1.data).toHaveLength(1);
    expect(earn1.data[0].timing).toBe("UNKNOWN");
    expect(earn1.data[0].fiscalQuarter).toBeNull();
    expect(earn1.data[0].epsEstimate).toBe(0);
    expect(earn1.data[0].revEstimate).toBe("0");
    expect(earn1.updatedAt).toBe("2026-12-15T12:00:00Z");

    const eco1 = await svc.getEconomic();
    expect(eco1.data).toHaveLength(1);
    expect(eco1.data[0].time).toBeNull();
    expect(eco1.data[0].impact).toBe("unknown");
    expect(eco1.data[0].previous).toBe("0");

    // Advance 3 hours -> cache hit MUST retain original verifiedAt (12:00:00Z), NOT 15:00:00Z
    now = new Date("2026-12-15T15:00:00Z");
    const earnCached = await svc.getEarnings();
    expect(earnCached.source).toBe("calendarforge:cache");
    expect(earnCached.updatedAt).toBe("2026-12-15T12:00:00Z");
    expect(earnCached.expiresAt).toBe("2026-12-15T18:00:00Z");

    // Advance past 18:00:00Z while upstream is offline -> returns unavailable error
    now = new Date("2026-12-15T18:01:00Z");
    const earnExpired = await svc.getEarnings();
    expect(earnExpired.error).toBe("CALENDARFORGE_UNAVAILABLE");
    expect(earnExpired.data).toEqual([]);
  });

  it("handles webhook reschedule invalidation, cancellation, and rejects stale revisions", async () => {
    const now = new Date("2026-12-15T12:00:00Z");
    const cf = new CalendarForgeClient({
      baseUrl: "http://calendarforge.local",
      enabled: true,
      nowFn: () => now,
      fetchImpl: vi.fn(async () =>
        new Response(
          JSON.stringify({
            events: [
              {
                id: "ev-2",
                event_type: "economic",
                status: "confirmed",
                current_revision: 1,
                title: "CPI m/m",
                country: "US",
                currency: "USD",
                issuer_symbol: null,
                issuer_name: null,
                impact: "high",
                event_date: "2026-12-18",
                event_timestamp: "2026-12-18T13:30:00Z",
                timing_window: "exact",
                source_timezone: "America/New_York",
                confidence: "confirmed",
                fiscal_quarter: null,
                forecast: "0.3%",
                previous: "0.2%",
                actual: null,
                eps_estimate: null,
                eps_actual: null,
                revenue_estimate: null,
                revenue_actual: null,
                source_provider: "forexfactory",
                verified_at: "2026-12-15T12:00:00Z",
                expires_at: "2026-12-15T18:00:00Z",
              },
            ],
            coverage: {
              available: true,
              status: "complete",
              start_date: "2026-12-15",
              end_date: "2026-12-29",
              verified_at: "2026-12-15T12:00:00Z",
              expires_at: "2026-12-15T18:00:00Z",
              is_expired: false,
              missing_providers: [],
              reason: null,
            },
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    });

    await cf.fetchEvents({ eventType: "economic", startDate: "2026-12-15", endDate: "2026-12-29" });

    // Reschedule rev 2 invalidates cache
    const res2 = cf.handleWebhookNotification({
      notification_id: "n-2",
      event_id: "ev-2",
      revision: 2,
      change_type: "postponed",
      status: "postponed",
      affected_dates: ["2026-12-18", "2026-12-22"],
      event_date: "2026-12-22",
    });
    expect(res2.accepted).toBe(true);
    expect(res2.invalidatedKeys).toHaveLength(1);

    // Cancel rev 3
    const res3 = cf.handleWebhookNotification({
      notification_id: "n-3",
      event_id: "ev-2",
      revision: 3,
      change_type: "canceled",
      status: "canceled",
      affected_dates: ["2026-12-22"],
      event_date: "2026-12-22",
    });
    expect(res3.accepted).toBe(true);
    expect(cf.getKnownEventStatus("ev-2")).toBe("canceled");

    // Stale replay of rev 2 must be ignored
    const stale = cf.handleWebhookNotification({
      notification_id: "n-2-stale",
      event_id: "ev-2",
      revision: 2,
      change_type: "postponed",
      status: "postponed",
      affected_dates: ["2026-12-18", "2026-12-22"],
      event_date: "2026-12-22",
    });
    expect(stale.stale).toBe(true);
    expect(cf.getKnownEventStatus("ev-2")).toBe("canceled");
  });
});
