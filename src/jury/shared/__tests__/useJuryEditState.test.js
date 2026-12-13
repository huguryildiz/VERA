import { vi, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { qaTest } from "@/test/qaTest";
import { getJurorEditState } from "@/shared/api";
import { useJuryEditState } from "../useJuryEditState";

vi.mock("@/shared/api", () => ({ getJurorEditState: vi.fn() }));

qaTest("jury.poll.visible", async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  let resolveOld;
  getJurorEditState.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValue({ lock_active: true });
  const { result, unmount, rerender } = renderHook((step) =>
    useJuryEditState({ step, periodId: "p", jurorId: "j", jurorSessionToken: "t" }),
  { initialProps: "eval" });
  try {
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(120000);
    expect(getJurorEditState).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => resolveOld({ lock_active: false }));
    expect(result.current.editLockActive).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(30000));
    expect(getJurorEditState).toHaveBeenCalledTimes(3);
    await act(async () => rerender("done"));
    await act(async () => vi.advanceTimersByTimeAsync(59999));
    expect(getJurorEditState).toHaveBeenCalledTimes(4);
  } finally {
    unmount();
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
