// Attribution shown next to every CoinGecko price. Paid API plans must display
// "Data provided by CoinGecko" with a link to coingecko.com, close to the data.
// Onchain (by mint) prices come from CoinGecko's GeckoTerminal data, so they credit it too.
export function CoinGeckoAttribution({ onchain = false }: { onchain?: boolean }) {
  return (
    <p className="coingecko-attribution text-xs text-foreground/60">
      Data provided by{" "}
      <a href="https://www.coingecko.com" target="_blank" rel="noopener" className="underline">
        CoinGecko
      </a>
      {onchain && (
        <>
          {" "}
          · Onchain token prices by{" "}
          <a href="https://www.geckoterminal.com" target="_blank" rel="noopener" className="underline">
            GeckoTerminal
          </a>
        </>
      )}
    </p>
  );
}
