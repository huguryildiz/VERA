import { beforeEach, describe, vi, expect } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { qaTest } from "@/test/qaTest";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { MemoryRouter } from "react-router-dom";

const { authState } = vi.hoisted(() => ({
  authState: { current: { user: { id: "u1" }, isSuper: false } },
}));

vi.mock("@/shared/lib/supabaseClient", () => ({
  supabase: {
    channel: vi.fn(() => ({ on: () => ({ subscribe: () => ({}) }) })),
    removeChannel: vi.fn(),
  },
}));
vi.mock("@/shared/api/admin/maintenance", () => ({
  getMaintenanceStatus: vi.fn(),
}));
vi.mock("@/auth", () => ({
  useAuth: () => authState.current,
}));
vi.mock("@/auth/shared/useAuth", () => ({
  useAuth: () => authState.current,
}));

import { supabase } from "@/shared/lib/supabaseClient";
import MaintenanceGate from "../MaintenanceGate";
import { getMaintenanceStatus } from "@/shared/api/admin/maintenance";

describe("MaintenanceGate", () => {
  beforeEach(() => {
    vi.mocked(getMaintenanceStatus).mockResolvedValue(null);
    authState.current = { user: { id: "u1" }, isSuper: false };
  });

  qaTest("coverage.maintenance-gate.passes-children-when-not-in-maintenance", () => {
    render(
      <MemoryRouter>
        <ThemeProvider>
          <MaintenanceGate>
            <div>app content</div>
          </MaintenanceGate>
        </ThemeProvider>
      </MemoryRouter>
    );
    expect(screen.getByText("app content")).toBeInTheDocument();
  });

  qaTest("coverage.maintenance-gate.blocks-anonymous-users-when-active", async () => {
    authState.current = { user: null, isSuper: false };
    vi.mocked(getMaintenanceStatus).mockResolvedValue({
      is_active: true,
      upcoming: false,
      mode: "immediate",
      message: "E2E Test: Maintenance Active",
      start_time: new Date().toISOString(),
      end_time: null,
      affected_org_ids: null,
    });

    render(
      <MemoryRouter initialEntries={["/eval"]}>
        <ThemeProvider>
          <MaintenanceGate>
            <div>app content</div>
          </MaintenanceGate>
        </ThemeProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("Maintenance in Progress")).toBeInTheDocument();
    expect(screen.queryByText("app content")).not.toBeInTheDocument();
  });

  qaTest("coverage.maintenance-gate.allows-login-route-during-active", async () => {
    authState.current = { user: null, isSuper: false };
    vi.mocked(getMaintenanceStatus).mockResolvedValue({
      is_active: true,
      upcoming: false,
      mode: "immediate",
      message: "Active",
      start_time: new Date().toISOString(),
      end_time: null,
      affected_org_ids: null,
    });

    render(
      <MemoryRouter initialEntries={["/login"]}>
        <ThemeProvider>
          <MaintenanceGate>
            <div>login form</div>
          </MaintenanceGate>
        </ThemeProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText("login form")).toBeInTheDocument();
    expect(screen.queryByText("Maintenance in Progress")).not.toBeInTheDocument();
  });
});

qaTest("gate.poll.visible", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  authState.current = { user: null, isSuper: false };
  supabase.channel.mockClear();
  getMaintenanceStatus.mockReset().mockResolvedValueOnce(null).mockResolvedValue({ is_active: true, mode: "immediate" });
  const { unmount } = render(
    <MemoryRouter initialEntries={["/eval"]}>
      <ThemeProvider><MaintenanceGate>evaluation</MaintenanceGate></ThemeProvider>
    </MemoryRouter>
  );
  try {
    expect(supabase.channel).not.toHaveBeenCalled();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(90000);
    expect(getMaintenanceStatus).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(screen.getByText("Maintenance in Progress")).toBeInTheDocument();
    expect(screen.queryByText("evaluation")).not.toBeInTheDocument();
  } finally {
    unmount();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
