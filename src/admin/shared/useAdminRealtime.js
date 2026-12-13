// src/admin/hooks/useAdminRealtime.js
// ============================================================
// Manages the Supabase Realtime subscription for the admin panel's
// score cluster.
//
// Scope (narrowed 2026-04): only score-related tables. `jurors` and
// `periods` subscriptions now live in useManageJurors / useManagePeriods
// so they only run on pages that manage those entities.
//
// Tables covered here:
//   score_sheets, score_sheet_items, juror_period_auth, projects
// All four are period-scoped (no organization_id column). RLS drops
// cross-tenant rows on the server, so no client filter is needed.
//
// Gating:
//   * `enabled` prop controls whether the subscription is established.
//     Callers pass `false` on routes that don't display score data
//     (e.g. settings, jurors, periods) to avoid a high-frequency WS
//     stream during live jury days.
//
// Selective refresh:
//   * Each event's table name is collected into a pending set.
//   * After the 600 ms debounce, the set is passed to onRefreshRef.current()
//     so useAdminData only fetches the slices that actually changed.
// ============================================================

import { useEffect, useRef } from "react";
import { supabase } from "@/shared/lib/supabaseClient";

/**
 * useAdminRealtime — Supabase Realtime subscription for admin score data.
 *
 * @param {object} opts
 * @param {string} opts.organizationId               Current tenant ID (guard only; tables below have no org column).
 * @param {boolean} [opts.enabled=true]              When false, no channel is opened.
 * @param {React.MutableRefObject<Function>} opts.onRefreshRef
 *   Ref whose .current is the background-refresh callback. Called with
 *   (tables: string[]) so the consumer can refresh only affected slices.
 */
export function useAdminRealtime({ organizationId, onRefreshRef, enabled = true }) {
  const missedEvents = useRef(false);
  useEffect(() => {
    if (!enabled) missedEvents.current = true;
    if (import.meta.env.VITE_E2E || !enabled || !organizationId) return;

    const tables = new Set();
    const sheets = new Set();
    let timer;
    let disposed = false;
    let busy = false;
    let full = false;
    let subscribed = false;

    // Keep at most one read in flight. Events received during a read
    // form the next batch instead of racing an older response.
    function schedule() {
      if (disposed || busy || timer || document.hidden || !tables.size) return;
      timer = setTimeout(async () => {
        timer = null;
        if (disposed || document.hidden) return;
        busy = true;
        const changed = [...tables];
        const ids = !full && sheets.size ? [...sheets] : null;
        tables.clear();
        sheets.clear();
        full = false;
        try {
          if (ids) await onRefreshRef.current?.(changed, ids);
          else await onRefreshRef.current?.(changed);
        } finally {
          busy = false;
          schedule();
        }
      }, 600);
    }

    const collect = (table) => (event) => {
      if (disposed) return;
      tables.add(table);
      if (table === "score_sheets" || table === "score_sheet_items") {
        const id = table === "score_sheets" ? event?.new?.id : event?.new?.score_sheet_id;
        // DELETE can expose just an item primary key. Large filters risk
        // exceeding the URL limit. Reconcile the period in both cases.
        if (!id || event.eventType === "DELETE") full = true;
        if (!full) {
          sheets.add(id);
          if (sheets.size > 40) full = true;
        }
      }
      schedule();
    };

    function reconcile() {
      if (disposed) return;
      full = true;
      tables.add("score_sheets");
      tables.add("juror_period_auth");
      schedule();
    }

    const removeChannel = supabase.removeChannel;
    const channel = supabase.channel("admin-panel-live");
    for (const table of ["score_sheets", "score_sheet_items", "juror_period_auth", "projects"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, collect(table));
    }
    channel.subscribe((status) => {
      if (disposed || status !== "SUBSCRIBED") return;
      if (subscribed || missedEvents.current) reconcile();
      missedEvents.current = false;
      subscribed = true;
    });
    document.addEventListener("visibilitychange", schedule);

    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      removeChannel(channel);
    };
  }, [enabled, organizationId, onRefreshRef]);
}
