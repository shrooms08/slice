/** Decorative drifting stub (design motif). Desktop only, max two per panel, never over text. */
export function DriftStub({ tag, style }: { tag: string; style: React.CSSProperties }) {
  return (
    <div className="drift desktop-only" style={style} aria-hidden>
      <div
        style={{
          position: "relative",
          width: 172,
          height: 60,
          borderRadius: 6,
          backgroundImage:
            "radial-gradient(rgba(236,235,231,.55) 1px, transparent 1.2px), radial-gradient(rgba(236,235,231,.35) 1px, transparent 1.2px)",
          backgroundSize: "4px 4px, 4px 4px",
          backgroundPosition: "0 0, 2px 2px",
        }}
      >
        <span style={{ position: "absolute", left: "42%", top: 8, bottom: 8, borderLeft: "1.5px dashed rgba(236,235,231,.4)" }} />
        <span style={{ position: "absolute", right: 12, top: 12, width: 48, height: 36, background: "repeating-linear-gradient(90deg,rgba(236,235,231,.8) 0 2px,transparent 2px 4px,rgba(236,235,231,.8) 4px 5px,transparent 5px 7px)" }} />
        {[
          { top: -6, left: -6, borderTop: 1, borderLeft: 1 },
          { top: -6, right: -6, borderTop: 1, borderRight: 1 },
          { bottom: -6, left: -6, borderBottom: 1, borderLeft: 1 },
          { bottom: -6, right: -6, borderBottom: 1, borderRight: 1 },
        ].map((c, i) => (
          <span
            key={i}
            style={{
              position: "absolute",
              width: 11,
              height: 11,
              top: c.top,
              left: c.left,
              right: c.right,
              bottom: c.bottom,
              borderColor: "rgba(236,235,231,.5)",
              borderStyle: "solid",
              borderWidth: `${c.borderTop ? 1 : 0}px ${c.borderRight ? 1 : 0}px ${c.borderBottom ? 1 : 0}px ${c.borderLeft ? 1 : 0}px`,
            }}
          />
        ))}
      </div>
      <div className="mono" style={{ marginTop: 8, fontSize: 9.5, letterSpacing: ".08em", color: "rgba(236,235,231,.7)" }}>
        {tag}
      </div>
    </div>
  );
}
