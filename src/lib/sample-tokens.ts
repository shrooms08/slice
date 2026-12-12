// The demo's fixed sample wallet. Portable: used by the demo page and by the server, which
// fetches these tokens' CoinGecko coin images on the same cached path as the stock icons.

export type SampleToken = { mint: string; symbol: string; name: string; balance: number; native: boolean; coingeckoId: string };

export const SAMPLE_TOKENS: readonly SampleToken[] = [
  { mint: "So11111111111111111111111111111111111111112", symbol: "SOL", name: "Solana", balance: 12.481, native: true, coingeckoId: "solana" },
  { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", name: "USD Coin", balance: 214.5, native: false, coingeckoId: "usd-coin" },
  { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter", balance: 1820, native: false, coingeckoId: "jupiter-exchange-solana" },
  { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", name: "Bonk", balance: 48_200_000, native: false, coingeckoId: "bonk" },
  { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", name: "dogwifhat", balance: 12.06, native: false, coingeckoId: "dogwifcoin" },
];
