/**
 * @file calendars-service.ts
 * @description Corporate earnings and macroeconomic calendar aggregation service for WireForge.
 *
 * Sourced exclusively from the independent CalendarForge service (`/v1/events`), preserving
 * confirmation evidence, timing precision (`BMO`, `AMC`, `DURING`, `EXACT`, `UNKNOWN`),
 * original verification timestamps on cache hits, and explicit unavailability on outages.
 */

import {
  type CalendarImpact,
  type CalendarTiming,
  type EarningsEvent,
  type EconomicRelease,
} from "@wireforge/shared";
import {
  CalendarForgeClient,
  type CalendarForgeEventRecord,
  globalCalendarForgeClient,
} from "./calendarforge-client.js";

/** Standard response envelope returned by WireForge calendar endpoints. */
export interface CalendarQueryResult<T> {
  data: T[];
  count: number;
  source: string;
  updatedAt: string;
  verifiedAt?: string | null;
  expiresAt?: string | null;
  coverageStatus?: string;
  fromCache?: boolean;
  error?: string;
  message?: string;
  actionable?: string;
}

/**
 * Safely parses a finite numeric value without coercing empty strings to `0` or producing `NaN`.
 *
 * @param val - Raw numeric or string input.
 * @returns Finite number or `null`.
 */
function parseFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

/**
 * Preserves non-empty string values including literal `"0"`.
 *
 * @param val - Raw scalar value.
 * @returns String representation or `null`.
 */
function preserveStringValue(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const text = String(val).trim();
  return text.length > 0 ? text : null;
}

/**
 * Maps CalendarForge `timing_window` to WireForge's explicit `CalendarTiming` enum without
 * coercing unknown values into `"DURING"`.
 *
 * @param timingWindow - Canonical timing window string from CalendarForge.
 * @returns Mapped `CalendarTiming`.
 */
export function mapCalendarForgeTiming(timingWindow: string | null | undefined): CalendarTiming {
  switch (timingWindow) {
    case "before_open":
      return "BMO";
    case "after_close":
      return "AMC";
    case "during_session":
      return "DURING";
    case "exact":
      return "EXACT";
    default:
      return "UNKNOWN";
  }
}

/**
 * Maps CalendarForge impact classification while keeping unknown values as `"unknown"`.
 *
 * @param rawImpact - Impact rating string.
 * @returns Normalized `CalendarImpact`.
 */
function mapCalendarForgeImpact(rawImpact: string | null | undefined): CalendarImpact {
  const lower = (rawImpact || "").trim().toLowerCase();
  if (lower === "high" || lower === "medium" || lower === "low") {
    return lower;
  }
  return "unknown";
}

/**
 * Formats an exact UTC/ISO timestamp into a concise `HH:MM` ET label when supplied,
 * returning `null` for date-only or unknown-timing economic releases.
 *
 * @param ev - Normalized CalendarForge economic event record.
 * @returns Formatted `HH:MM` Eastern Time string, `"All Day"`, or `null`.
 */
function formatEconomicTime(ev: CalendarForgeEventRecord): string | null {
  if (ev.timing_window === "all_day") return "All Day";
  if (!ev.event_timestamp) return null;
  const parsed = new Date(ev.event_timestamp);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(parsed);
  } catch {
    return ev.event_timestamp.slice(11, 16) || null;
  }
}

/**
 * Service coordinating WireForge earnings and economic calendar queries against CalendarForge.
 */
export class CalendarsService {
  private readonly cfClient: CalendarForgeClient;
  private readonly nowFn: () => Date;

  /**
   * Constructs a `CalendarsService` instance.
   *
   * @param cfClient - CalendarForge client (defaults to global singleton).
   * @param nowFn - Clock supplier for deterministic testing.
   */
  constructor(
    cfClient: CalendarForgeClient = globalCalendarForgeClient,
    nowFn: () => Date = () => new Date(),
  ) {
    this.cfClient = cfClient;
    this.nowFn = nowFn;
  }

  /**
   * Fetches corporate earnings events from CalendarForge with explicit confirmation,
   * timing precision, and original verification timestamp preservation on cache hits.
   *
   * @param timing - Optional timing filter (`BMO`, `AMC`, `DURING`, `EXACT`, `UNKNOWN`).
   * @param ticker - Optional uppercase ticker filter.
   * @param forceRefresh - When `true`, bypasses local verified cache.
   * @returns Structured query result with events or explicit unavailability diagnostics.
   */
  async getEarnings(
    timing?: CalendarTiming,
    ticker?: string,
    forceRefresh = false,
  ): Promise<CalendarQueryResult<EarningsEvent>> {
    const start = this.nowFn();
    const startDate = start.toISOString().slice(0, 10);
    const endDate = new Date(start.getTime() + 30 * 86400000).toISOString().slice(0, 10);

    const outcome = await this.cfClient.fetchEvents({
      eventType: "earnings",
      startDate,
      endDate,
      forceRefresh,
    });

    if (!outcome.available) {
      return {
        data: [],
        count: 0,
        source: "unreachable",
        updatedAt: outcome.verifiedAt ?? this.nowFn().toISOString(),
        verifiedAt: outcome.verifiedAt,
        expiresAt: outcome.expiresAt,
        coverageStatus: outcome.coverageStatus,
        error: "CALENDARFORGE_UNAVAILABLE",
        message: `Unable to retrieve live earnings calendar from CalendarForge (${outcome.reason ?? "unavailable"}).`,
        actionable: "Ensure CalendarForge is running and CALENDARFORGE_URL is configured.",
      };
    }

    const mapped: EarningsEvent[] = outcome.events
      .filter((ev) => ev.status !== "canceled")
      .map((ev) => ({
        id: ev.id,
        ticker: (ev.issuer_symbol || ev.title).toUpperCase(),
        companyName: ev.issuer_name || ev.issuer_symbol || ev.title,
        date: ev.event_date,
        timing: mapCalendarForgeTiming(ev.timing_window),
        exactTimestamp: ev.event_timestamp,
        epsEstimate: parseFiniteNumber(ev.eps_estimate),
        epsActual: parseFiniteNumber(ev.eps_actual),
        revEstimate: preserveStringValue(ev.revenue_estimate),
        revActual: preserveStringValue(ev.revenue_actual),
        fiscalQuarter: preserveStringValue(ev.fiscal_quarter),
        confidence: ev.confidence,
        sourceProvider: ev.source_provider,
        revision: ev.current_revision,
        status: ev.status,
        verifiedAt: ev.verified_at,
        expiresAt: ev.expires_at,
      }));

    let filtered = mapped;
    if (timing) {
      filtered = filtered.filter((e) => e.timing === timing);
    }
    if (ticker) {
      const upper = ticker.trim().toUpperCase();
      filtered = filtered.filter((e) => e.ticker === upper);
    }

    const verifiedTs = outcome.verifiedAt ?? this.nowFn().toISOString();
    return {
      data: filtered,
      count: filtered.length,
      source: outcome.fromCache ? "calendarforge:cache" : "calendarforge",
      updatedAt: verifiedTs,
      verifiedAt: outcome.verifiedAt,
      expiresAt: outcome.expiresAt,
      coverageStatus: outcome.coverageStatus,
      fromCache: outcome.fromCache,
    };
  }

  /**
   * Fetches macroeconomic releases from CalendarForge without coercing unknown impact
   * or missing times into fabricated values.
   *
   * @param impact - Optional impact filter (`high`, `medium`, `low`, `unknown`).
   * @param forceRefresh - When `true`, bypasses local verified cache.
   * @returns Structured query result with releases or explicit unavailability diagnostics.
   */
  async getEconomic(
    impact?: CalendarImpact,
    forceRefresh = false,
  ): Promise<CalendarQueryResult<EconomicRelease>> {
    const start = this.nowFn();
    const startDate = start.toISOString().slice(0, 10);
    const endDate = new Date(start.getTime() + 14 * 86400000).toISOString().slice(0, 10);

    const outcome = await this.cfClient.fetchEvents({
      eventType: "economic",
      startDate,
      endDate,
      forceRefresh,
    });

    if (!outcome.available) {
      return {
        data: [],
        count: 0,
        source: "unreachable",
        updatedAt: outcome.verifiedAt ?? this.nowFn().toISOString(),
        verifiedAt: outcome.verifiedAt,
        expiresAt: outcome.expiresAt,
        coverageStatus: outcome.coverageStatus,
        error: "CALENDARFORGE_UNAVAILABLE",
        message: `Unable to retrieve macroeconomic calendar from CalendarForge (${outcome.reason ?? "unavailable"}).`,
        actionable: "Ensure CalendarForge is running and CALENDARFORGE_URL is configured.",
      };
    }

    const mapped: EconomicRelease[] = outcome.events
      .filter((ev) => ev.status !== "canceled")
      .map((ev) => ({
        id: ev.id,
        name: ev.title,
        country: ev.country || "US",
        date: ev.event_date,
        time: formatEconomicTime(ev),
        exactTimestamp: ev.event_timestamp,
        impact: mapCalendarForgeImpact(ev.impact),
        actual: preserveStringValue(ev.actual),
        forecast: preserveStringValue(ev.forecast),
        previous: preserveStringValue(ev.previous),
        confidence: ev.confidence,
        sourceProvider: ev.source_provider,
        revision: ev.current_revision,
        status: ev.status,
        verifiedAt: ev.verified_at,
        expiresAt: ev.expires_at,
      }));

    const filtered = impact ? mapped.filter((r) => r.impact === impact) : mapped;
    const verifiedTs = outcome.verifiedAt ?? this.nowFn().toISOString();

    return {
      data: filtered,
      count: filtered.length,
      source: outcome.fromCache ? "calendarforge:cache" : "calendarforge",
      updatedAt: verifiedTs,
      verifiedAt: outcome.verifiedAt,
      expiresAt: outcome.expiresAt,
      coverageStatus: outcome.coverageStatus,
      fromCache: outcome.fromCache,
    };
  }
}

/** Shared singleton calendar service for WireForge API routes. */
export const globalCalendarsService = new CalendarsService();
