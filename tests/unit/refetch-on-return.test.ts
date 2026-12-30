import { describe, expect, it } from "vitest";

import { MIN_REFETCH_GAP_MS, shouldRefetchOnReturn } from "@/lib/refetch-on-return";

describe("shouldRefetchOnReturn", () => {
  const last = 1_000_000;

  it("skips while the tab is hidden", () => {
    expect(shouldRefetchOnReturn({ visible: false, lastAt: last, now: last + MIN_REFETCH_GAP_MS })).toBe(false);
  });

  it("skips when the last load is too recent", () => {
    expect(shouldRefetchOnReturn({ visible: true, lastAt: last, now: last + MIN_REFETCH_GAP_MS - 1 })).toBe(false);
  });

  it("refetches once the minimum gap has passed", () => {
    expect(shouldRefetchOnReturn({ visible: true, lastAt: last, now: last + MIN_REFETCH_GAP_MS })).toBe(true);
  });
});
