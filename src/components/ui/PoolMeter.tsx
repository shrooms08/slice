"use client";

import { poolData, type PoolState } from "./usePool";
import { usePoolStatus } from "./poolStatus";

/** "Launch boost pool: 82% left" and a thin bar. Percent only. Same height while loading. */
export function PoolMeter({ pool, className = "" }: { pool: PoolState; className?: string }) {
  const percent = poolData(pool)?.percentLeft ?? null;
  const known = percent != null;
  return (
    <div className={`pool-meter ${className}`} role="status" aria-live="polite">
      <span className="pool-meter-text">
        Launch boost pool: <span className="tnum">{known ? `${percent}% left` : pool === "unavailable" ? "not available right now" : "…"}</span>
      </span>
      <span className="pool-meter-track" aria-hidden>
        <span className="pool-meter-fill" style={{ transform: `scaleX(${known ? percent / 100 : 0})` }} />
      </span>
    </div>
  );
}

/** The meter on the shared pool status (Home: the same read the tiles use). */
export function LivePoolMeter({ className = "" }: { className?: string }) {
  return <PoolMeter pool={usePoolStatus()} className={className} />;
}
