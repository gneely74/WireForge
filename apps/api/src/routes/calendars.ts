/**
 * @file calendars.ts
 * @description Hono routes exposing `/v1/calendars/earnings`, `/v1/calendars/economic`,
 * and `/v1/calendars/webhook` for CalendarForge reconciliation.
 */

import { Hono } from "hono";
import { z } from "zod";
import { CalendarImpactSchema, CalendarTimingSchema } from "@wireforge/shared";
import { globalCalendarsService } from "../services/calendars-service.js";
import {
  type CalendarForgeWebhookNotification,
  globalCalendarForgeClient,
} from "../services/calendarforge-client.js";

export const calendarsRouter = new Hono();

const EarningsQuerySchema = z.object({
  timing: CalendarTimingSchema.optional(),
  ticker: z.string().trim().min(1).optional(),
  refresh: z.enum(["true", "false"]).optional(),
});

const EconomicQuerySchema = z.object({
  impact: CalendarImpactSchema.optional(),
  refresh: z.enum(["true", "false"]).optional(),
});

/**
 * GET `/v1/calendars/earnings`
 * Returns CalendarForge-backed upcoming corporate earnings events with confidence & timing precision.
 */
calendarsRouter.get("/earnings", async (c) => {
  const parsed = EarningsQuerySchema.safeParse({
    timing: c.req.query("timing") || undefined,
    ticker: c.req.query("ticker") || undefined,
    refresh: c.req.query("refresh") || undefined,
  });
  if (!parsed.success) {
    return c.json({ error: "INVALID_QUERY", message: parsed.error.message }, 400);
  }
  const result = await globalCalendarsService.getEarnings(
    parsed.data.timing,
    parsed.data.ticker,
    parsed.data.refresh === "true",
  );
  return c.json(result);
});

/**
 * GET `/v1/calendars/economic`
 * Returns CalendarForge-backed macroeconomic releases with explicit impact & timing precision.
 */
calendarsRouter.get("/economic", async (c) => {
  const parsed = EconomicQuerySchema.safeParse({
    impact: c.req.query("impact") || undefined,
    refresh: c.req.query("refresh") || undefined,
  });
  if (!parsed.success) {
    return c.json({ error: "INVALID_QUERY", message: parsed.error.message }, 400);
  }
  const result = await globalCalendarsService.getEconomic(
    parsed.data.impact,
    parsed.data.refresh === "true",
  );
  return c.json(result);
});

/**
 * POST `/v1/calendars/webhook`
 * Receives CalendarForge change notifications, verifies signatures, deduplicates retries,
 * rejects stale revisions, and invalidates affected cache ranges for REST reconciliation.
 */
calendarsRouter.post("/webhook", async (c) => {
  const rawBody = await c.req.text();
  const sig = c.req.header("X-CalendarForge-Signature");
  if (!globalCalendarForgeClient.verifyWebhookSignature(rawBody, sig)) {
    return c.json({ error: "INVALID_SIGNATURE" }, 401);
  }
  let payload: CalendarForgeWebhookNotification;
  try {
    payload = JSON.parse(rawBody) as CalendarForgeWebhookNotification;
  } catch {
    return c.json({ error: "INVALID_JSON" }, 400);
  }
  if (!payload?.notification_id || !payload?.event_id || typeof payload.revision !== "number") {
    return c.json({ error: "INVALID_PAYLOAD" }, 400);
  }
  const outcome = globalCalendarForgeClient.handleWebhookNotification(payload);
  return c.json({ ok: true, ...outcome });
});
