/** Order progress line: 3 nodes, 2 lines. Nodes and lines fill in sequence, 420ms apart. */
export function Progress({ step }: { step: 0 | 1 | 2 | 3 }) {
  // step: number of completed nodes (Paid, Getting your card, Delivered).
  const node = (i: number) => (i < step ? "done" : i === step ? "current" : "upcoming");
  const labels = ["Paid", "Getting your card", "Delivered"];
  return (
    <div className="order-progress" aria-label={`Progress: ${labels[Math.max(0, step - 1)] ?? "Paid"}`}>
      <div className="progress">
        {[0, 1, 2].map((i) => (
          <FragmentNode key={i} i={i} state={node(i)} lineDone={i < 2 && i + 1 < step} />
        ))}
      </div>
      <div className="progress-labels">
        {labels.map((l, i) => (
          <span key={l} data-reached={i <= step}>
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}

function FragmentNode({ i, state, lineDone }: { i: number; state: string; lineDone: boolean }) {
  return (
    <>
      <span className="progress-node" data-state={state} style={{ "--d": `${i * 840}ms` } as React.CSSProperties}>
        {state === "done" ? "✓" : ""}
      </span>
      {i < 2 && (
        <span className="progress-line" data-done={lineDone} style={{ "--d": `${i * 840 + 420}ms` } as React.CSSProperties}>
          <span />
        </span>
      )}
    </>
  );
}
