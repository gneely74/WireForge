/**
 * @file calendarforge-client.ts
 * @description CalendarForge REST client, local verified cache, and webhook receiver
 * for WireForge (`apps/api`).
 *
 * Guarantees:
 * - Cache hits preserve original `verifiedAt` and `expiresAt` from CalendarForge.
 * - Never extends `expiresAt` on cache hits or upstream failures.
 * - Deduplicates webhook notifications and rejects stale revisions after newer revisions
 *   or cancellations.
 */

import crypto from "node:crypto";

/** Normalized event shape returned by CalendarForge `GET /v1/events`. */
export interface CalendarForgeEventRecord {
  id: string;
  event_type: "economic" | "earnings";
  status: string;
  current_revision: number;
  title: string;
  country: string;
  currency: string;
  issuer_symbol: string | null;
  issuer_name: string | null;
  impact: string;
  event_date: string;
  event_timestamp: string | null;
  timing_window: "exact" | "before_open" | "during_session" | "after_close" | "all_day" | "unknown";
  source_timezone: string | null;
  confidence: "confirmed" | "estimated";
  fiscal_quarter: string | null;
  forecast: string | null;
  previous: string | null;
  actual: string | null;
  eps_estimate: number | null;
  eps_actual: number | null;
  revenue_estimate: string | null;
  revenue_actual: string | null;
  source_provider: string;
  verified_at: string;
  expires_at: string;
}

/** Coverage metadata returned by CalendarForge `GET /v1/events`. */
export interface CalendarForgeCoverageInfo {
  available: boolean;
  status: "complete" | "partial" | "missing" | "expired" | "failed";
  start_date: string;
  end_date: string;
  verified_at: string | null;
  expires_at: string | null;
  is_expired: boolean;
  missing_providers: string[];
  reason: string | null;
}

/** Webhook payload delivered by CalendarForge on additions, revisions, postponements, or cancellations. */
export interface CalendarForgeWebhookNotification {
  notification_id: string;
  event_id: string;
  event_type?: string;
  revision: number;
  change_type: "created" | "revised" | "postponed" | "canceled" | "confirmed";
  status: string;
  affected_dates: string[];
  event_date: string;
}

/** Cached query result preserving provenance timestamps. */
export interface CalendarForgeQueryResult {
  available: boolean;
  events: CalendarForgeEventRecord[];
  verifiedAt: string | null;
  expiresAt: string | null;
  coverageStatus: string;
  fromCache: boolean;
  reason: string | null;
}

interface CacheEntry {
  events: CalendarForgeEventRecord[];
  startDate: string;
  endDate: string;
  verifiedAt: string;
  expiresAt: string;
  coverageStatus: string;
  invalidated: boolean;
}

/** Configuration options for {@link CalendarForgeClient}. */
export interface CalendarForgeClientConfig {
  baseUrl?: string;
  apiKey?: string;
  enabled?: boolean;
  compareMode?: boolean;
  webhookSecret?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  nowFn?: () => Date;
}

/**
 * Shared CalendarForge client managing verified event caching and webhook invalidation.
 */
export class CalendarForgeClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly enabledFlag: boolean;
  private readonly compareMode: boolean;
  private readonly webhookSecret: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly nowFn: () => Date;

  private readonly cache = new Map<string, CacheEntry>();
  private readonly seenNotifications = new Set<string>();
  private readonly latestRevisionByEvent = new Map<string, number>();
  private readonly latestStatusByEvent = new Map<string, string>();
  private lastVerifiedAt: string | null = null;

  /**
   * Creates a CalendarForge client configured via explicit options or environment variables.
   *
   * @param config - Optional configuration overrides for tests.
   */
  constructor(config: CalendarForgeClientConfig = {}) {
    const envUrl = process.env.CALENDARFORGE_URL?.trim() || "";
    this.baseUrl = (config.baseUrl ?? envUrl).replace(/\/+$/, "");
    this.apiKey = config.apiKey ?? process.env.CALENDARFORGE_API_KEY ?? "";
    const envEnabled = process.env.CALENDARFORGE_ENABLED;
    this.enabledFlag = config.enabled ?? (envEnabled ? envEnabled !== "false" : Boolean(this.baseUrl));
    this.compareMode = config.compareMode ?? process.env.CALENDARFORGE_COMPARE === "true";
    this.webhookSecret = config.webhookSecret ?? process.env.CALENDARFORGE_WEBHOOK_SECRET ?? "";
    this.timeoutMs = config.timeoutMs ?? 4000;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.nowFn = config.nowFn ?? (() => new Date());
  }

  /** Returns `true` when CalendarForge integration is configured and enabled. */
  isConfigured(): boolean {
    return this.enabledFlag && Boolean(this.baseUrl);
  }

  /** Returns `true` when comparison logging mode is active. */
  isCompareMode(): boolean {
    return this.compareMode;
  }

  /** Clears local cache and revision history (used in unit tests). */
  clearCache(): void {
    this.cache.clear();
    this.seenNotifications.clear();
    this.latestRevisionByEvent.clear();
    this.latestStatusByEvent.clear();
    this.lastVerifiedAt = null;
  }

  /** Returns the latest known event status tracked from verified reads or webhooks. */
  getKnownEventStatus(eventId: string): string | null {
    return this.latestStatusByEvent.get(eventId) ?? null;
  }

  private isEntryUsable(entry: CacheEntry | undefined): boolean {
    if (!entry || entry.invalidated) return false;
    const expMs = Date.parse(entry.expiresAt);
    if (!Number.isFinite(expMs)) return false;
    return this.nowFn().getTime() < expMs;
  }

  /**
   * Fetches events from CalendarForge `GET /v1/events` while honoring central expiration
   * and never extending `expiresAt` on cache hits or failed refreshes.
   *
   * @param params - Event type, date window, and optional forceRefresh flag.
   * @returns Verified events or explicit unavailable status.
   */
  async fetchEvents(params: {
    eventType: "earnings" | "economic";
    startDate: string;
    endDate: string;
    forceRefresh?: boolean;
  }): Promise<CalendarForgeQueryResult> {
    const key = `${params.eventType}:${params.startDate}:${params.endDate}`;
    const cached = this.cache.get(key);

    if (!params.forceRefresh && cached && this.isEntryUsable(cached)) {
      return {
        available: true,
        events: cached.events,
        verifiedAt: cached.verifiedAt,
        expiresAt: cached.expiresAt,
        coverageStatus: cached.coverageStatus,
        fromCache: true,
        reason: null,
      };
    }

    if (!this.isConfigured()) {
      return {
        available: false,
        events: [],
        verifiedAt: this.lastVerifiedAt,
        expiresAt: cached?.expiresAt ?? null,
        coverageStatus: "unconfigured",
        fromCache: false,
        reason: "CALENDARFORGE_URL is not configured.",
      };
    }

    const qs = new URLSearchParams({
      event_type: params.eventType,
      start_date: params.startDate,
      end_date: params.endDate,
    });
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;

    try {
      const res = await this.fetchImpl(`${this.baseUrl}/v1/events?${qs.toString()}`, {
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const body = (await res.json()) as {
        events: CalendarForgeEventRecord[];
        coverage: CalendarForgeCoverageInfo;
      };
      const cov = body.coverage;
      if (!cov.available || cov.is_expired || !cov.verified_at || !cov.expires_at) {
        return {
          available: false,
          events: [],
          verifiedAt: cov.verified_at ?? this.lastVerifiedAt,
          expiresAt: cov.expires_at ?? null,
          coverageStatus: cov.status,
          fromCache: false,
          reason: cov.reason ?? `CalendarForge coverage ${cov.status}`,
        };
      }

      const events = (body.events || []).filter((ev) => {
        const knownRev = this.latestRevisionByEvent.get(ev.id) ?? 0;
        if (knownRev > ev.current_revision && this.latestStatusByEvent.get(ev.id) === "canceled") {
          return false;
        }
        return true;
      });

      for (const ev of events) {
        const prevRev = this.latestRevisionByEvent.get(ev.id) ?? 0;
        if (ev.current_revision >= prevRev) {
          this.latestRevisionByEvent.set(ev.id, ev.current_revision);
          this.latestStatusByEvent.set(ev.id, ev.status);
        }
      }

      this.lastVerifiedAt = cov.verified_at;
      this.cache.set(key, {
        events,
        startDate: params.startDate,
        endDate: params.endDate,
        verifiedAt: cov.verified_at,
        expiresAt: cov.expires_at,
        coverageStatus: cov.status,
        invalidated: false,
      });

      return {
        available: true,
        events,
        verifiedAt: cov.verified_at,
        expiresAt: cov.expires_at,
        coverageStatus: cov.status,
        fromCache: false,
        reason: cov.reason,
      };
    } catch (err) {
      if (cached && this.isEntryUsable(cached)) {
        return {
          available: true,
          events: cached.events,
          verifiedAt: cached.verifiedAt,
          expiresAt: cached.expiresAt,
          coverageStatus: cached.coverageStatus,
          fromCache: true,
          reason: `Served from verified cache during outage: ${(err as Error).message}`,
        };
      }
      return {
        available: false,
        events: [],
        verifiedAt: cached?.verifiedAt ?? this.lastVerifiedAt,
        expiresAt: cached?.expiresAt ?? null,
        coverageStatus: cached?.invalidated ? "invalidated" : "unavailable",
        fromCache: false,
        reason: `CalendarForge unreachable or expired: ${(err as Error).message}`,
      };
    }
  }

  /**
   * Verifies optional HMAC-SHA256 signature (`X-CalendarForge-Signature`) for webhooks.
   *
   * @param rawBody - Raw JSON request body.
   * @param signatureHeader - Signature header (`sha256=<hex>`).
   * @returns `true` if secret is unset or signature matches.
   */
  verifyWebhookSignature(rawBody: string, signatureHeader?: string | null): boolean {
    if (!this.webhookSecret) return true;
    if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
    const expected = `sha256=${crypto
      .createHmac("sha256", this.webhookSecret)
      .update(rawBody, "utf8")
      .digest("hex")}`;
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(signatureHeader, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  /**
   * Applies a CalendarForge webhook notification idempotently, rejecting duplicates and
   * older revisions while invalidating affected cache windows (including both reschedule dates).
   *
   * @param payload - Parsed CalendarForge webhook notification.
   * @returns Processing summary.
   */
  handleWebhookNotification(payload: CalendarForgeWebhookNotification): {
    accepted: boolean;
    duplicate: boolean;
    stale: boolean;
    invalidatedKeys: string[];
  } {
    if (this.seenNotifications.has(payload.notification_id)) {
      return { accepted: false, duplicate: true, stale: false, invalidatedKeys: [] };
    }

    const prevRev = this.latestRevisionByEvent.get(payload.event_id) ?? 0;
    if (payload.revision <= prevRev) {
      this.seenNotifications.add(payload.notification_id);
      return { accepted: false, duplicate: false, stale: true, invalidatedKeys: [] };
    }

    this.seenNotifications.add(payload.notification_id);
    this.latestRevisionByEvent.set(payload.event_id, payload.revision);
    this.latestStatusByEvent.set(payload.event_id, payload.status);

    const affected = new Set(payload.affected_dates || []);
    if (payload.event_date) affected.add(payload.event_date);

    const invalidatedKeys: string[] = [];
    for (const [key, entry] of this.cache.entries()) {
      const overlaps = Array.from(affected).some(
        (d) => d >= entry.startDate && d <= entry.endDate,
      );
      if (overlaps) {
        entry.invalidated = true;
        invalidatedKeys.push(key);
      }
    }

    return { accepted: true, duplicate: false, stale: false, invalidatedKeys };
  }
}

/** Shared CalendarForge client singleton for WireForge API. */
export const globalCalendarForgeClient = new CalendarForgeClient();
