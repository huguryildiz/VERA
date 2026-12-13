// src/components/MaintenanceGate.jsx
// ============================================================
// Root-level kill-switch that reads maintenance_mode state and
// either blocks non-super-admin users with <MaintenancePage /> or
// renders the normal app. Mounts inside RootLayout so every route
// (landing, auth, /eval, /jury, /admin, /demo/*) is covered.
//
// Visible pages poll and recheck on resume. Only admin routes also
// listen for realtime changes, sharing the admin Supabase connection.
// Super admins bypass the gate entirely but see a warning banner.
// ============================================================

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { useAuth } from "@/auth/shared/useAuth";
import { supabase } from "@/shared/lib/supabaseClient";
import { getMaintenanceStatus } from "@/shared/api/admin/maintenance";
import MaintenancePage from "./MaintenancePage";

export const MaintenanceContext = createContext({ isActiveNow: false, isUpcoming: false, status: null });
export function useMaintenanceStatus() { return useContext(MaintenanceContext); }

const POLL_INTERVAL_MS = 30_000;

/**
 * Determines whether the current env is "demo" based on pathname.
 * Used to rebuild the Realtime subscription when the user navigates
 * across the /demo ↔ prod boundary.
 */
function envKeyFromPath(pathname) {
  return pathname.startsWith("/demo") ? "demo" : "prod";
}

export default function MaintenanceGate({ children }) {
  const { user, isSuper, activeOrganization } = useAuth();
  const { pathname } = useLocation();
  const isAdminPath = /^\/(demo\/)?admin(\/|$)/.test(pathname);
  const envKey = envKeyFromPath(pathname);

  // null = first fetch hasn't completed yet (render children, don't flash gate)
  const [status, setStatus] = useState(null);
  const fetchSeq = useRef(0);

  useEffect(() => {
    async function fetchStatus() {
      if (document.hidden) return;
      const seq = ++fetchSeq.current;
      try {
        const data = await getMaintenanceStatus();
        if (seq === fetchSeq.current) setStatus(data || null);
      } catch {
        // Keep the last known state until the next poll.
      }
    }

    let pollTimer;
    let debounceTimer;
    const restart = () => {
      ++fetchSeq.current;
      clearInterval(pollTimer);
      clearTimeout(debounceTimer);
      debounceTimer = null;
      if (document.hidden) return;
      fetchStatus();
      pollTimer = setInterval(fetchStatus, POLL_INTERVAL_MS);
    };
    restart();
    document.addEventListener("visibilitychange", restart);

    const removeChannel = isAdminPath && supabase.removeChannel;
    const channel = isAdminPath && !import.meta.env.VITE_E2E
      ? supabase.channel("maintenance-gate")
        .on("postgres_changes", { event: "*", schema: "public", table: "maintenance_mode" }, () => {
          if (document.hidden || debounceTimer) return;
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            fetchStatus();
          }, 600);
        }).subscribe()
      : null;

    return () => {
      ++fetchSeq.current;
      document.removeEventListener("visibilitychange", restart);
      clearTimeout(debounceTimer);
      clearInterval(pollTimer);
      if (channel) removeChannel(channel);
    };
  }, [envKey, isAdminPath]);

  // Derived state:
  //   - isActiveNow: maintenance is currently blocking users
  //   - isUpcoming: scheduled but not yet started (show countdown banner)
  //   - shouldBlock: current user should see the full MaintenancePage
  const { isActiveNow, isUpcoming, shouldBlock, activeForSuperAdmin } = useMemo(() => {
    if (!status) {
      return { isActiveNow: false, isUpcoming: false, shouldBlock: false, activeForSuperAdmin: false };
    }

    const liveFromRpc = !!status.is_active;
    const upcoming = !!status.upcoming; // set by extended RPC in migration 032
    const affectedOrgIds = Array.isArray(status.affected_org_ids) ? status.affected_org_ids : null;

    // Affected-orgs filter: if the DB lists specific orgs and the current user's
    // active tenant is not in it, they should not be blocked.
    let orgAllowed = true;
    if (liveFromRpc && affectedOrgIds && affectedOrgIds.length > 0) {
      const myOrgId = activeOrganization?.id || null;
      orgAllowed = myOrgId ? affectedOrgIds.includes(myOrgId) : true;
    }

    // Auth routes must remain reachable during maintenance so super admins can
    // sign in and deactivate. Otherwise an anonymous load of /login renders
    // MaintenancePage and the platform locks itself out.
    const isAuthRoute =
      pathname === "/login" ||
      pathname === "/register" ||
      pathname === "/forgot-password" ||
      pathname === "/reset-password" ||
      pathname.startsWith("/invite/");

    const blocksUser = liveFromRpc && orgAllowed && (!user || !isSuper) && !isAuthRoute;

    return {
      isActiveNow: liveFromRpc,
      isUpcoming: upcoming && !liveFromRpc,
      shouldBlock: blocksUser,
      activeForSuperAdmin: liveFromRpc && isSuper,
    };
  }, [status, user, isSuper, activeOrganization, pathname]);

  // Blocking path: render MaintenancePage instead of the app
  if (shouldBlock) {
    return (
      <MaintenancePage
        message={status?.message || ""}
        startTime={status?.start_time || null}
        endTime={status?.end_time || null}
        mode={status?.mode || "scheduled"}
      />
    );
  }

  // Non-blocking path: app is usable, expose status via context so admin
  // layout can render its own in-column banner (doesn't cover sidebar/logo).
  // For non-admin routes (landing, eval, jury) we show the super-admin banner
  // here since there's no sidebar to worry about.

  return (
    <MaintenanceContext.Provider value={{ isActiveNow, isUpcoming, status }}>
      {activeForSuperAdmin && !isAdminPath && (
        <div className="maintenance-super-banner" role="status" aria-live="polite">
          <AlertTriangle size={13} strokeWidth={2.5} aria-hidden />
          <span><strong>Maintenance is active.</strong> Regular users are locked out — only super admins retain access.</span>
        </div>
      )}
      {isUpcoming && (
        <UpcomingCountdownBanner startTime={status?.start_time} />
      )}
      {children}
    </MaintenanceContext.Provider>
  );
}

// ── Upcoming countdown banner ────────────────────────────────
// Shows "Maintenance in 12m 03s" when maintenance is scheduled
// but hasn't started yet. Updates every second.
function UpcomingCountdownBanner({ startTime }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!startTime) return null;

  const deltaMs = new Date(startTime).getTime() - now;
  if (deltaMs <= 0) return null;

  const totalSec = Math.floor(deltaMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;

  const formatted = h > 0
    ? `${h}h ${m}m ${String(s).padStart(2, "0")}s`
    : `${m}m ${String(s).padStart(2, "0")}s`;

  return (
    <div className="maintenance-upcoming-banner" role="status" aria-live="polite">
      <AlertTriangle size={14} strokeWidth={2.25} aria-hidden />
      <span>
        <strong>Scheduled maintenance in {formatted}.</strong> Please save your work — the platform will be unavailable soon.
      </span>
    </div>
  );
}
