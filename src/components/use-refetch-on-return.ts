"use client";

import { useEffect, useRef } from "react";

import { shouldRefetchOnReturn } from "@/lib/refetch-on-return";

/**
 * Reloads data when the person comes back to the tab, so a colleague's changes
 * show up without F5. `refetch` must be SILENT: no skeleton, no clearing of
 * drafts or selection, and a failure keeps what is already on screen.
 */
export function useRefetchOnReturn(refetch: () => unknown): void {
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    let lastAt = Date.now();
    const onReturn = () => {
      const now = Date.now();
      const visible = document.visibilityState === "visible";
      if (!shouldRefetchOnReturn({ visible, lastAt, now })) return;
      lastAt = now;
      void refetchRef.current();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, []);
}
