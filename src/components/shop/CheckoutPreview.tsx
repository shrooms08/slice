/** Desktop only: a phone shot of the checkout, as in the design. Decorative and hidden from
 * assistive technology; sample figures, never real prices. */
export function CheckoutPreview() {
  const rows = [
    { name: "Solana", t: "SOL", bal: "12.4810 SOL", ch: "▲ 2.1%", cost: "1.3853 SOL", sel: true },
    { name: "USD Coin", t: "USDC", bal: "214.50 USDC", ch: "0.0%", cost: "80.00 USDC" },
    { name: "Jupiter", t: "JUP", bal: "1,820.00 JUP", ch: "▼ 3.4%", cost: "172.41 JUP" },
    { name: "Bonk", t: "BONK", bal: "48.20M BONK", ch: "▲ 5.8%", cost: "6.15M BONK" },
  ];
  return (
    <div aria-hidden className="checkout-preview desktop-only" style={{ width: 312, height: 676, borderRadius: 44, padding: 10, background: "#0b0b0c", boxShadow: "0 40px 80px rgba(0,0,0,.5), inset 0 0 0 1px rgba(236,235,231,.12)" }}>
      <div className="panel-dark grain" style={{ position: "relative", width: "100%", height: "100%", borderRadius: 36, overflow: "hidden" }}>
        <div style={{ width: 365, transform: "scale(.8)", transformOrigin: "0 0", padding: "28px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="t-h1" style={{ fontSize: 52 }}>GTA 6</div>
          <div style={{ marginTop: -6 }}>Xbox gift card (US)</div>
          <div className="label-dark" style={{ fontSize: 13 }}>GTA 6 is $79.99. You buy an $80 Xbox card.</div>
          <div className="label-dark" style={{ marginTop: 6 }}>Amount</div>
          <span className="chip" data-selected="true" style={{ alignSelf: "flex-start" }}>$80</span>
          <div className="label-dark">Pay with</div>
          <div className="token-list">
            {rows.map((r) => (
              <div key={r.t} className="token-row" data-selected={r.sel ? "true" : "false"} style={{ minHeight: 64, padding: "10px 14px" }}>
                <span className="radio" />
                <span className="flex-1">
                  <span className="token-name" style={{ fontSize: 14 }}>{r.name}</span> <span className="token-ticker">{r.t}</span>
                  {r.sel && <span className="tag" style={{ marginLeft: 6 }}>Suggested</span>}
                  <br />
                  <span className="token-meta" style={{ fontSize: 12 }}>
                    {r.bal} · {r.ch}
                  </span>
                </span>
                <span className="token-cost" style={{ fontSize: 13 }}>{r.cost}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="pay grain" style={{ position: "absolute", left: 8, right: 8, bottom: 8, flexDirection: "row", alignItems: "center", padding: 8 }}>
          <div style={{ paddingLeft: 6, display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 10.5, color: "var(--grey-300)" }}>You pay</span>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>≈ 1.3853 SOL</span>
          </div>
          <span className="btn btn-primary" style={{ flex: 1, height: 40, fontSize: 14 }}>Pay with SOL</span>
        </div>
      </div>
    </div>
  );
}
