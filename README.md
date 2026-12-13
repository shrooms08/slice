# Slice

**Buy the gift cards you already buy with any Solana token, and get up to 5% back as stock in the company behind the card.**

Live: **https://slice-gecko.vercel.app**

Demo video: _link coming soon_

![Slice home on desktop, with the 3D objects](docs/screenshots/home-desktop-3d.jpg)

## What Slice does

1. **Pick a card.** 15 gift cards (see [Catalogue](#catalogue)), from GTA 6 (paid as a $80 US Xbox card) to Nike, Roblox and Southwest Airlines.
2. **Pay with any token in your Solana wallet.** Slice lists what your wallet can pay with, suggests one, and shows the exact amount before you approve.
3. **One transaction.** Your token is swapped to USDC through Jupiter and paid to Slice in a single signed transaction. Slice verifies it on-chain.
4. **Get your card.** Slice buys the gift card from Bitrefill. You reveal the code by signing a free message with the wallet that paid, then **redeem it on the service yourself** (Xbox, Netflix, Nike and so on).
5. **Get your slice.** Slice sends 1% to 5% of what you paid back to your wallet (each brand has its own rate, shown on its tile and at checkout) as a tokenized stock of the company behind the card (Take-Two for GTA 6, Microsoft for Xbox credit, Nike for Nike, and so on). Track it in **My Slices**; hold it, send it or sell it on Jupiter.

## Catalogue

15 cards. Each card is a brand the stock's company owns, sold by Bitrefill in stock with fixed denominations, and each stock token has a CoinGecko price and at least $1,000 of on-chain pool liquidity. Gift cards are region-locked: buy the region where you will redeem.

| Card | Category | Region | Cashback in | Token | Rate (base + launch boost) |
| --- | --- | --- | --- | --- | --- |
| GTA 6 (US Xbox card) | Gaming | US | Take-Two | TTWO | 5% (1% + 4%) |
| Netflix | Streaming | Europe | Netflix | NFLXx | 2% (1% + 1%) |
| Apple | Shopping | Germany | Apple | AAPLx | 2% (1% + 1%) |
| Amazon.de | Shopping | Germany | Amazon | AMZNx | 2% (1% + 1%) |
| Google Play | Other | Germany | Alphabet | GOOGLx | 2% (1% + 1%) |
| Xbox credit (US Xbox card) | Gaming | US | Microsoft | MSFTx | 2% (1% + 1%) |
| Meta Quest | Gaming | Germany | Meta | META | 3% (1% + 2%) |
| GameStop | Gaming | US | GameStop | GMEx | 3% (1% + 2%) |
| Roblox | Gaming | Europe | Roblox | RBLX | 3% (1% + 2%) |
| Nike | Shopping | Germany | Nike | NKE | 3% (1% + 2%) |
| lululemon | Shopping | US | lululemon | LULU | 5% (1% + 4%) |
| 1-800-Flowers.com | Shopping | US | 1-800-Flowers | FLWS | 5% (1% + 4%) |
| Krispy Kreme | Food and drink | US | Krispy Kreme | DNUT | 5% (1% + 4%) |
| Southwest Airlines | Travel | US | Southwest Airlines | LUV | 3% (1% + 2%) |
| AMC Theatres | Other | US | AMC Entertainment | AMC | 5% (1% + 4%) |

**How the rate works.** Every order earns its brand's base rate. It also earns the launch boost when the boost pool can cover the whole boost and the paying wallet is under its monthly boost cap; otherwise it earns the base rate only (never part of a boost), and checkout says why. The rate is decided when the payment is quoted, carried in the signed quote and honoured when the order is filled, so you always get what the screen showed. Rates live in one table in `src/lib/catalogue.ts`; `GET /api/pool` reports the pool (the site shows only the percent left).

The list comes from `npm run catalogue:discover` (read-only): it lists the tokenized stocks with a Solana mint in CoinGecko's xStocks and Backpack categories, pairs each with its company's own consumer brand on Bitrefill, and checks stock, currency, price, liquidity and the mint on mainnet. `npm run gate:check -- --catalogue` re-checks every item. The first five are the Featured row.

## Try it in two minutes

- **No wallet:** open [/demo](https://slice-gecko.vercel.app/demo). It walks through the whole flow with a sample wallet and live prices. Nothing is sent.
- **With a Solana wallet** (Phantom, Solflare, Backpack): the site runs in **TEST MODE**. Every card is charged about **$0.02 of any token** you choose, Bitrefill delivers its **test gift card**, and Slice sends a **real stock-token cashback** (the brand's rate, 1% to 5%, of the $0.02) to your wallet. You need a little SOL for network fees.

| Home | Checkout | Order with cashback | My Slices |
| --- | --- | --- | --- |
| ![Home](docs/screenshots/home-phone.jpg) | ![Checkout](docs/screenshots/checkout-phone.jpg) | ![Order](docs/screenshots/order-phone.jpg) | ![My Slices](docs/screenshots/slices-phone.jpg) |

## How CoinGecko API is used

All calls go from the server to the CoinGecko Pro API (`pro-api.coingecko.com`) with the key in a header; the key never reaches the browser.

| Endpoint | What it powers on screen | Cache |
| --- | --- | --- |
| `GET /simple/price` (SOL and every catalogue stock token, USD and EUR, 24h change) | SOL values in the wallet list; stock prices; **My Slices** totals in USD and EUR with 24h change; the **cashback amount** (the order's rate times the USD paid, converted to stock tokens at this price); the EUR/USD rate | 60 s |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` (price, 24h change, pool reserves) | **Wallet token values** and the amount you pay for every SPL and Token-2022 token; the **Suggested** token (the affordable token with the best 24h change); an onchain cross-check of the stock price before cashback is sent. Pools under $1,000 of reserves are ignored | 60 s |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Token **names, symbols, decimals and icons** (`image_url`) in the "Pay with" list | 24 h |
| `GET /coins/markets` (`image`) | **Token icons**: the stock icons on tickets, the order page, My Slices and the floating objects, plus SOL and the demo's sample tokens | 24 h |

Caching is in memory on each server instance, with concurrent requests for the same data shared. Attribution: "Data provided by CoinGecko" in the footer of every page and under every price list, plus "Onchain token prices by GeckoTerminal" where onchain prices are shown. Token icons are the token issuers' own, as served by CoinGecko.

## How Solana is used

- **Wallet connect:** Solana Wallet Adapter (Wallet Standard wallets such as Phantom, Solflare and Backpack). On a phone without a wallet, Slice offers to open the page inside Phantom or Solflare.
- **Balance reads:** SOL plus all token accounts for both the **Token** and **Token-2022** programs (`getParsedTokenAccountsByOwner`), including the scaled UI amount that tokenized stocks use for splits.
- **Payment:** the server builds one transaction: a **Jupiter Swap API** route from your token to USDC (SOL and USDC pay directly), a transfer of the USDC due to the Slice wallet, and a memo with the quote reference. You sign it in your wallet; Slice sends and rebroadcasts it until it lands or expires.
- **On-chain verification:** before buying the card, Slice reads the confirmed transaction and checks that the right USDC amount reached the Slice wallet, from the right payer, with the right reference.
- **Cashback transfer:** the Slice wallet sends the stock token (Token-2022 `transferChecked`) to your wallet, creating your token account if needed.
- **Message signing:** to reveal a gift code, your wallet signs a free message (no transaction); the server checks the ed25519 signature against the paying address.

## Architecture

- **Next.js** (App Router) on **Vercel**: pages, API routes and server-side keys.
- **Upstash Redis**: orders, idempotency locks and rate limits.
- **Bitrefill API**: gift cards (test product in TEST MODE).
- **Jupiter Swap API**: any token to USDC inside the payment transaction.
- **CoinGecko Pro API**: all prices, token data and icons.
- **The Slice wallet**: receives USDC payments and sends the stock cashback from a small treasury.

## Setup

**Prerequisites:** Node.js 24 and npm, Solana mainnet RPC access (a key restricted to your site's domain for the browser, and a private key for the server), a CoinGecko API key with Pro API access, a Bitrefill account with an API key, an Upstash Redis database, and a Solana wallet for Slice (with a little SOL, USDC and the stock tokens to pay cashback).

```bash
git clone https://github.com/shrooms08/slice.git
cd slice
npm install
cp .env.example .env        # then fill in the values below
node scripts/check-env.mjs  # lists any missing variable by name
npm run dev                 # http://localhost:3000
npm test                    # unit tests
npm run build               # production build
```

| Variable | What it is | Where to get it |
| --- | --- | --- |
| `BITREFILL_API_KEY` | Bitrefill personal API key | Your Bitrefill account, API settings |
| `COINGECKO_API_KEY` | CoinGecko key for the Pro API | coingecko.com/en/api |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | Solana mainnet RPC URL for the browser (wallet connection). It is built into the public page, so use a key restricted to the site's domain | Any RPC provider (domain-restricted key) |
| `SOLANA_RPC_URL` | Optional. Solana mainnet RPC URL for the server (API routes and scripts) only; never sent to the browser. Use a private, unrestricted key. Until it is set, the server uses `NEXT_PUBLIC_SOLANA_RPC_URL` | Any RPC provider (private key) |
| `TEST_MODE` | `true`: fixed $0.02 test price and Bitrefill's test product. Keep it `true` | Set by you |
| `SLICE_WALLET_SECRET` | The Slice wallet's secret key, base58 | A new wallet you create for Slice |
| `SLICE_WALLET_ADDRESS` | That wallet's public address | Same wallet |
| `QUOTE_SIGNING_SECRET` | Random secret, 32+ characters, that signs payment quotes | `openssl rand -base64 32` |
| `JUPITER_API_KEY` | Optional. Raises Jupiter's rate limit | portal.jup.ag |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis REST URL and token | Vercel Marketplace Upstash integration, or upstash.com |
| `ORDER_ENCRYPTION_KEY` | 32 bytes, base64: encrypts gift codes at rest | `openssl rand -base64 32` |
| `ALLOW_REAL_PURCHASES` | Safety switch for real card purchases. Leave unset | Leave unset |
| `LAUNCH_POOL_USD` | Optional, server only. Launch boost budget in US dollars. Default `0.25` | Set by you |
| `BOOST_CAP_USD_PER_WALLET` | Optional, server only. Most boost one wallet earns per calendar month (UTC), US dollars. Default `5` | Set by you |
| `NEXT_PUBLIC_HERO_3D` | `true` (default) shows the 3D hero on capable desktops; `false` keeps the dotted objects | Optional |

`KV_REST_API_READ_ONLY_TOKEN`, `KV_URL` and `REDIS_URL` are added by the Upstash integration but not read by the app. `node scripts/check-env.mjs` names any missing required variable. At runtime, a missing variable makes the API answer "not configured on the server" and the server log names the variable.

## Built during the hackathon

The project started on **9 December 2026**; the first commit is "Gate checks for Bitrefill and CoinGecko". The [commit history](https://github.com/shrooms08/slice/commits/main) shows the build step by step: catalogue and pricing, payments, delivery, orders and cashback, My Slices and the demo, then the design.

## Known limits

- **Gift cards are region-locked:** each tile shows its region (Germany, Europe or US); see [Catalogue](#catalogue).
- **Cashback for a stock the treasury does not hold yet is sent later.** The card is delivered at once; the order shows "cashback pending" until the Slice wallet holds that stock token, then `npm run cashback:retry` sends it. `npm run treasury:status` lists the unfunded tokens, and `npm run treasury:fund-all` funds them all, paying with USDC, USDG or SOL.
- **You redeem the code yourself** on the service.
- **Cashback is funded by Slice** in this hackathon build: both the base rates and the launch boost pool, from a small treasury.
- **The launch boost is limited:** a small pool (`LAUNCH_POOL_USD`, default $0.25) and a per-wallet monthly cap (`BOOST_CAP_USD_PER_WALLET`, default $5). Once either is used up, orders earn the 1% base rate. Shop tiles show each brand's full rate; checkout shows the rate that applies.
- **Orders made before per-brand rates** keep their 5% and show it.
- **Real card purchases are built and simulated but switched off.** Test mode uses Bitrefill's test product.
- **Swaps can overpay by about 1%** (slippage and sizing margin; never more than 2%).
- **The payer funds a small one-time account rent** when a token account has to be created.
- **Very small slices may not be sellable** on Jupiter.
- **Stock tokens** track the share price but carry **no shareholder rights**, can be **frozen or paused by their issuers**, and are **not offered to US persons**.
- **Bitrefill access is a personal API key**, not a reseller agreement.
- **The 3D hero shows on capable desktops only**; everyone else sees the dotted objects.

## Business model

Cashback is a per-brand base rate plus capped launch boosts. None of the funding below is live yet.

- **Base rate:** designed to come from supplier margin (Bitrefill's public affiliate rate is 1%, paid in store credit).
- **Boosts:** designed to be funded by brands and stock token issuers, through a capped pool.
- **Per-wallet monthly caps** limit how much boost any one wallet can draw.
- The rates shown are launch rates set by Slice, not supplier quotes. In this hackathon build Slice funds both the base rate and the pool itself.
- **Roadmap:** a small fee on swaps, and the Slice card, funded by card fees.

## Roadmap

- **The Slice card:** pay any merchant directly and get stock back in the company you paid, funded by card fees.
- **Funded cashback:** base rates from supplier margin, boosts from brands and stock token issuers, instead of a Slice treasury.
- **A small fee on swaps** at checkout.
- **More regions and brands** (up to 24 in this build's catalogue).
- **In-app selling** of slices.

<!-- product-images:start -->
## Product images

Generated from `src/lib/product-images.ts` by `npm run images:readme`; checked by `npm run images:check`.
Each photo is shown in greyscale in the ticket image slot. Items without a photo show their dotted object.

| Item | Photo | Author | Source | Licence |
| --- | --- | --- | --- | --- |
| gta-6 | A game console standing on a desk shelf with its controller in front of it | Der. Bellemer | [source](https://commons.wikimedia.org/wiki/File:Xbox_Series_X_mit_Controller.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| netflix | A living room television showing the Netflix start screen | Ajay Suresh | [source](https://commons.wikimedia.org/wiki/File:Netflix_Streaming_(40845736773).jpg) | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| apple | An iPhone lying on paper, its home screen showing the App Store and other apps | freestocks.org | [source](https://commons.wikimedia.org/wiki/File:IPhone_Home_Screen_(23724266304).jpg) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

- Photo by Der. Bellemer, via Wikimedia Commons, CC BY-SA 4.0 (resized, shown in greyscale; this version is also CC BY-SA 4.0)
- Photo by Ajay Suresh, via Wikimedia Commons, CC BY 2.0 (resized, shown in greyscale)
- Photo by freestocks.org, via Wikimedia Commons, CC0 1.0 (resized, shown in greyscale)
<!-- product-images:end -->

## Credits

- Data provided by [CoinGecko](https://www.coingecko.com).
- Product photos: see "Product images" above for each author, source and licence.
- Slice is not affiliated with any brand shown. Token icons are the token issuers' own, provided through CoinGecko.

Nothing here is financial advice.
