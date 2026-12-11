"use client";

import { useEffect, useState } from "react";
import type { ApiError } from "@/lib/api-types";
import type { PublicOrder } from "@/lib/orders/types";

const IN_PROGRESS = new Set(["paid", "card_ordered", "card_delivered"]);

type State = { status: "loading" } | { status: "ready"; order: PublicOrder } | { status: "error"; message: string };

/** Loads /api/orders/<id> and keeps polling while the order is still moving. */
export function useOrder(id: string): State {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(id)}`, { cache: "no-store" });
        const body = (await res.json()) as PublicOrder | ApiError;
        if (stopped) return;
        if ("error" in body) {
          setState({ status: "error", message: body.error.message });
          if (res.status !== 404) timer = setTimeout(load, 5_000);
          return;
        }
        setState({ status: "ready", order: body });
        if (IN_PROGRESS.has(body.status)) timer = setTimeout(load, 2_000);
      } catch {
        if (!stopped) timer = setTimeout(load, 5_000);
      }
    };
    void load();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  return state;
}
