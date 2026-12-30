/** Returning to the tab fires `focus` and `visibilitychange` together: one refetch is enough. */
export const MIN_REFETCH_GAP_MS = 10_000;

export function shouldRefetchOnReturn({
  visible,
  lastAt,
  now,
}: {
  visible: boolean;
  lastAt: number;
  now: number;
}): boolean {
  return visible && now - lastAt >= MIN_REFETCH_GAP_MS;
}
