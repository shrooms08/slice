#!/usr/bin/env node
// Slice gate check. READ-ONLY: every request goes through get(), which only
// issues HTTP GET. No invoices, orders, payments or deposits are created.
// Keys are loaded from .env and are never printed.
//
// Endpoints come from:
//   https://docs.bitrefill.com/llms.txt   (Bitrefill API v2)
//   https://docs.coingecko.com/llms.txt   (CoinGecko Pro API v3 + onchain)

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// ---------- .env loader (no dependencies) ----------
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
function loadEnv(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { return; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(k in process.env)) process.env[k] = v;
  }
}
loadEnv(join(root, '.env'));

const BR_KEY = process.env.BITREFILL_API_KEY || '';
const CG_KEY = process.env.COINGECKO_API_KEY || '';
const SECRETS = [BR_KEY, CG_KEY].filter(Boolean);
const redact = (s) => SECRETS.reduce((acc, k) => acc.split(k).join('[REDACTED]'), String(s));

// ---------- read-only HTTP ----------
const BR_BASES = ['https://api.bitrefill.com/v2', 'https://api-bitrefill.com/v2']; // quickstart, then OpenAPI "servers"
let BR_BASE = BR_BASES[0];
const CG_BASE = 'https://pro-api.coingecko.com/api/v3';

async function get(url, headers) {
  const method = 'GET'; // hard-coded: this script never sends anything but GET
  let res;
  try {
    res = await fetch(url, { method, headers: { Accept: 'application/json', ...headers } });
  } catch (e) {
    return { ok: false, status: 0, error: redact(`network error: ${e.cause?.code || e.message}`), url };
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  const h = {};
  for (const name of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset',
    'x-product-quota-remaining', 'x-product-quota-next-window']) {
    const v = res.headers.get(name); if (v != null) h[name] = v;
  }
  const out = { ok: res.ok, status: res.status, json, headers: h, url };
  if (!res.ok) {
    const msg = json?.message || json?.error || json?.status?.error_message || json?.error_code || text.slice(0, 300);
    out.error = redact(`HTTP ${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  return out;
}
const br = (path) => get(BR_BASE + path, { Authorization: `Bearer ${BR_KEY}` });
const cg = (path) => get(CG_BASE + path, { 'x-cg-pro-api-key': CG_KEY });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = {}; // item number -> one-line result
const log = (...a) => console.log(...a.map((x) => redact(typeof x === 'string' ? x : JSON.stringify(x, null, 2))));
const section = (t) => console.log(`\n==== ${t} ====`);

// =====================================================================
// BITREFILL
// =====================================================================
async function bitrefill() {
  // ---- 1. auth ----
  section('Bitrefill 1: authentication');
  if (!BR_KEY) { report[1] = 'FAIL: BITREFILL_API_KEY is empty in .env'; log(report[1]); return; }
  let ping = await br('/ping');
  if (ping.status === 0 || ping.status === 404) {
    log(`ping on ${BR_BASE} -> ${ping.error}; trying documented alternate base`);
    BR_BASE = BR_BASES[1];
    ping = await br('/ping');
  }
  log(`GET ${BR_BASE}/ping -> ${ping.status}`, ping.json ?? ping.error);
  // /ping may answer without auth, so confirm with an authenticated read-only call.
  const bal = await br('/accounts/balance');
  log(`GET /accounts/balance -> ${bal.status}`, bal.ok ? bal.json?.data : bal.error);
  if (bal.ok) {
    report[1] = `OK: key authenticates (ping ${ping.status}, /accounts/balance 200, balance ${bal.json?.data?.balance} ${bal.json?.data?.currency}, base ${BR_BASE})`;
  } else {
    report[1] = `FAIL: ping ${ping.ok ? 200 : ping.error}; /accounts/balance ${bal.error}`;
  }
  log(report[1]);

  // ---- 2. products ----
  section('Bitrefill 2: products');
  const targets = [
    { key: 'Xbox (USD)', q: 'xbox', currency: 'USD', country: 'US', name: /xbox/i, prefer: /^xbox\b|xbox (gift|live)/i },
    { key: 'Netflix Europe (EUR)', q: 'netflix', currency: 'EUR', name: /netflix/i, prefer: /europe/i },
    { key: 'Apple Germany (EUR)', q: 'apple', currency: 'EUR', country: 'DE', name: /apple/i },
    { key: 'Amazon.de Germany (EUR)', q: 'amazon', currency: 'EUR', country: 'DE', name: /amazon/i, prefer: /amazon\.de/i },
    { key: 'Google Play Germany (EUR)', q: 'google play', currency: 'EUR', country: 'DE', name: /google play/i },
  ];
  const lines = [];
  for (const t of targets) {
    const r = await br(`/products/search?q=${encodeURIComponent(t.q)}&limit=50`);
    if (!r.ok) { lines.push(`${t.key}: FAIL ${r.error}`); log(`${t.key}: ${r.error}`); continue; }
    const all = r.json?.data || [];
    const cc = (p) => p.country_code || p.country;
    const candidates = all.filter((p) => t.name.test(p.name || '') && p.currency === t.currency && (!t.country || cc(p) === t.country));
    candidates.sort((a, b) => (t.prefer ? (t.prefer.test(b.name) - t.prefer.test(a.name)) : 0) || (b.in_stock - a.in_stock));
    log(`${t.key}: search "${t.q}" returned ${all.length}; ${candidates.length} match name+currency${t.country ? '+country' : ''}`);
    if (!candidates.length) {
      const near = all.filter((p) => t.name.test(p.name || '')).slice(0, 8).map((p) => `${p.id}[${cc(p)}/${p.currency}]`);
      lines.push(`${t.key}: NOT FOUND via /products/search (near matches: ${near.join(', ') || 'none'})`);
      continue;
    }
    for (const c of candidates.slice(0, 4)) log(`   candidate: ${c.id} | ${c.name} | ${cc(c)} | ${c.currency} | in_stock=${c.in_stock}`);
    // Fetch full detail for the best match (search results may omit packages/range).
    const best = candidates[0];
    const d = await br(`/products/${encodeURIComponent(best.id)}`);
    const p = d.ok ? (d.json?.data || best) : best;
    const amounts = describeAmounts(p);
    const line = `${t.key}: id=${p.id} | country=${cc(p)} | currency=${p.currency} | amounts=${amounts} | in_stock=${p.in_stock}` +
      (d.ok ? '' : ` | detail ${d.error}`) +
      (candidates.length > 1 ? ` | other matches: ${candidates.slice(1, 4).map((c) => c.id).join(', ')}` : '');
    lines.push(line);
    log(`   -> ${line}`);
  }
  report[2] = lines;

  // ---- 3. payment ----
  section('Bitrefill 3: payment methods');
  // No read-only endpoint lists payment methods; check what read-only data we can see.
  const inv = await br('/invoices?limit=1');
  log(`GET /invoices?limit=1 (read-only, own invoices) -> ${inv.status}`, inv.ok ? `${(inv.json?.data || []).length} returned` : inv.error);
  report[3] = 'Docs: BOTH. Invoices are paid from account balance (payment_method "balance", auto_pay or POST /invoices/{id}/pay) ' +
    'OR by crypto invoice (crypto payment_method + address/amount returned). USDC on Solana: YES, documented as payment_method "usdc_solana" ' +
    '(Crypto Payments guide + POST /invoices enum; "usdt_solana" and "solana" also listed). ' +
    'Not verifiable read-only: no endpoint lists payment methods, and testing would require creating an invoice. ' +
    'Personal accounts cannot fund balance via API (POST /accounts/deposit is Business-only; Personal tops up on the website).';
  log(report[3]);

  // ---- 4. sandbox ----
  section('Bitrefill 4: sandbox / test mode');
  const tp = await br('/products/test-gift-card-code');
  log(`GET /products/test-gift-card-code -> ${tp.status}`, tp.ok ? { id: tp.json?.data?.id, in_stock: tp.json?.data?.in_stock } : tp.error);
  const tps = await br('/products/search?q=test&include_test_products=true&limit=50');
  const testIds = tps.ok ? (tps.json?.data || []).filter((p) => /^test-/.test(p.id)).map((p) => p.id) : [];
  log(`GET /products/search?q=test&include_test_products=true -> ${tps.status}`, tps.ok ? `test-* ids: ${testIds.join(', ') || 'none'}` : tps.error);
  report[4] = 'No sandbox/dry-run base URL or test-mode flag documented. Only mechanism: test products (test-gift-card-code, test-gift-card-link, ' +
    'test-phone-refill, *-fail variants), free, payment_method=balance only. Docs feature table says test products are Business/Affiliate, Personal = "Standard"; ' +
    'MCP partner guide says test products are "enabled per account" on request and a staging env is "provided by your Bitrefill contact". ' +
    `Live read-only check with this key: GET /products/test-gift-card-code -> ${tp.ok ? '200 (visible)' : tp.error}; ` +
    `search include_test_products=true -> ${tps.ok ? (testIds.length ? 'found ' + testIds.join(',') : '200 but no test-* products returned') : tps.error}. ` +
    'Visibility does not prove purchase is allowed; not tested because that would create an invoice.';
  log(report[4]);

  // ---- 5. limits ----
  section('Bitrefill 5: limits');
  const hdr = { ...(bal.headers || {}), ...(tps.headers || {}) };
  log('rate-limit headers seen on live calls:', hdr);
  report[5] = 'Documented (Rate Limits page, applies to all tiers, "Standard" for Personal): GET /ping 1/3s; /accounts/balance 60/10min; ' +
    '/products, /products/{id}, /products/search 60/min each + product quota 1000/hour; GET /invoices & /orders 20/min; ' +
    'POST /invoices 60/10min; POST /invoices/{id}/pay 60/10min; max 20 items per invoice. 429 on breach. ' +
    'Volume/resale: no numeric volume cap documented for Personal; docs position Personal for "personal automations, side projects, small-scale purchases" ' +
    'and direct "Resell Bitrefill products at scale" / platforms to the Business API (apply via Partner Program). No explicit resale clause in the API docs. ' +
    `Live headers: ${JSON.stringify(hdr)}`;
  log(report[5]);
}

function describeAmounts(p) {
  const parts = [];
  if (Array.isArray(p.packages) && p.packages.length) {
    const vals = p.packages.map((k) => k.value ?? k.package_value ?? k.id ?? k.package_id);
    parts.push(`packages[${vals.join(',')}]`);
  } else if (p.packages && typeof p.packages === 'object' && !Array.isArray(p.packages)) {
    parts.push(`packages=${JSON.stringify(p.packages)}`);
  }
  if (p.range) parts.push(`range min=${p.range.min} max=${p.range.max} step=${p.range.step}`);
  return parts.join(' ; ') || 'none returned';
}

// =====================================================================
// COINGECKO
// =====================================================================
async function coingecko() {
  // ---- 6. auth ----
  section('CoinGecko 6: authentication');
  if (!CG_KEY) { report[6] = 'FAIL: COINGECKO_API_KEY is empty in .env'; log(report[6]); return; }
  const ping = await cg('/ping');
  log(`GET /ping -> ${ping.status}`, ping.json ?? ping.error);
  const key = await cg('/key');
  log(`GET /key -> ${key.status}`, key.ok ? key.json : key.error);
  if (ping.ok && key.ok) {
    const k = key.json || {};
    report[6] = `OK: Pro key authenticates (ping 200, /key 200). plan=${k.plan} rate_limit=${k.rate_limit_request_per_minute}/min monthly_credits=${k.monthly_call_credit} remaining=${k.current_remaining_monthly_calls}`;
  } else {
    report[6] = `FAIL: ping ${ping.ok ? 200 : ping.error}; /key ${key.ok ? 200 : key.error}`;
  }
  log(report[6]);

  // ---- 7. SOL price ----
  section('CoinGecko 7: SOL price');
  const sp = await cg('/simple/price?ids=solana&vs_currencies=eur,usd&include_last_updated_at=true');
  log(`GET /simple/price?ids=solana&vs_currencies=eur,usd -> ${sp.status}`, sp.json ?? sp.error);
  report[7] = sp.ok && sp.json?.solana
    ? `OK: SOL = ${sp.json.solana.eur} EUR / ${sp.json.solana.usd} USD (coin id "solana")`
    : `FAIL: ${sp.error || 'no solana key in response'}`;
  log(report[7]);

  // ---- 8. tokenized stocks ----
  section('CoinGecko 8: tokenized stocks on Solana');
  const issuers = await cg('/rwas/issuers/list');
  log(`GET /rwas/issuers/list -> ${issuers.status}`, issuers.ok ? `${issuers.json.length} issuers` : issuers.error);
  const findIssuer = (re) => (issuers.json || []).filter((i) => re.test(i.name) || re.test(i.id));
  const xIss = findIssuer(/xstock/i), bIss = findIssuer(/backpack/i);
  log('issuer matches: xStocks ->', xIss, ' Backpack ->', bIss);

  const rwas = await cg('/rwas/list?asset_type=stock');
  log(`GET /rwas/list?asset_type=stock -> ${rwas.status}`, rwas.ok ? `${rwas.json.length} stocks` : rwas.error);

  const stocks = [
    { label: 'Netflix (xStocks)', ticker: 'NFLX', name: /netflix/i, issuer: /xstock/i, issuerIds: xIss.map((i) => i.id) },
    { label: 'Apple (xStocks)', ticker: 'AAPL', name: /^apple/i, issuer: /xstock/i, issuerIds: xIss.map((i) => i.id) },
    { label: 'Amazon (xStocks)', ticker: 'AMZN', name: /amazon/i, issuer: /xstock/i, issuerIds: xIss.map((i) => i.id) },
    { label: 'Alphabet (xStocks)', ticker: 'GOOGL', name: /alphabet/i, issuer: /xstock/i, issuerIds: xIss.map((i) => i.id) },
    { label: 'Take-Two (Backpack)', ticker: 'TTWO', name: /take.?two/i, issuer: /backpack/i, issuerIds: bIss.map((i) => i.id) },
  ];

  for (const s of stocks) {
    s.rwaMatches = (rwas.json || []).filter((r) => r.symbol?.toUpperCase() === s.ticker || s.name.test(r.name));
    log(`\n${s.label}: RWA matches ->`, s.rwaMatches.map((r) => `${r.id} (${r.symbol}, ${r.name})`));
    for (const r of s.rwaMatches) {
      const d = await cg(`/rwas/${encodeURIComponent(r.id)}?tokens=true`);
      if (!d.ok) { log(`   GET /rwas/${r.id}?tokens=true -> ${d.error}`); s.rwaError = d.error; continue; }
      const toks = d.json?.tokens || [];
      log(`   GET /rwas/${r.id}?tokens=true -> ${toks.length} tokens:`,
        toks.map((t) => `${t.id} [${t.symbol}] issuer=${t.issuer_details?.name} platforms=${Object.keys(t.platforms || {}).join(',')}`));
      const tok = toks.find((t) => (s.issuerIds.includes(t.issuer_details?.id) || s.issuer.test(t.issuer_details?.name || '') || s.issuer.test(t.name || '')) && t.platforms?.solana);
      const tokAnyChain = toks.find((t) => s.issuerIds.includes(t.issuer_details?.id) || s.issuer.test(t.issuer_details?.name || '') || s.issuer.test(t.name || ''));
      if (tok) { s.coinId = tok.id; s.symbol = tok.symbol; s.address = tok.platforms.solana; s.via = `/rwas/${r.id}`; break; }
      if (tokAnyChain && !s.coinId) { s.note = `issuer token ${tokAnyChain.id} found but no solana platform (${Object.keys(tokAnyChain.platforms || {}).join(',') || 'none'})`; }
    }
    if (!s.coinId) {
      // Fallback: /search by ticker and name, keep coins whose name mentions the issuer.
      for (const q of [`${s.ticker}x`, `${s.ticker}`, s.label.split(' (')[0]]) {
        const sr = await cg(`/search?query=${encodeURIComponent(q)}`);
        if (!sr.ok) { log(`   GET /search?query=${q} -> ${sr.error}`); continue; }
        const hits = (sr.json?.coins || []).filter((c) => s.issuer.test(c.name) || s.issuer.test(c.id));
        log(`   GET /search?query=${q} -> issuer-matching coins:`, hits.map((c) => `${c.id} [${c.symbol}]`));
        for (const h of hits) {
          if (!s.name.test(h.name) && h.symbol?.toUpperCase().replace(/X$|B$/, '') !== s.ticker) continue;
          const cd = await cg(`/coins/${encodeURIComponent(h.id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
          const sol = cd.ok ? cd.json?.platforms?.solana : null;
          log(`   GET /coins/${h.id} -> ${cd.ok ? 'solana=' + (sol || 'none') : cd.error}`);
          if (sol) { s.coinId = h.id; s.symbol = h.symbol; s.address = sol; s.via = `/search + /coins/${h.id}`; break; }
          if (!s.note) s.note = `coin ${h.id} found but no solana address`;
        }
        if (s.coinId) break;
      }
    }
  }

  const ids = stocks.filter((s) => s.coinId).map((s) => s.coinId);
  let prices = {};
  if (ids.length) {
    const pr = await cg(`/simple/price?ids=${ids.map(encodeURIComponent).join(',')}&vs_currencies=usd&include_last_updated_at=true`);
    log(`\nGET /simple/price?ids=${ids.join(',')}&vs_currencies=usd -> ${pr.status}`, pr.json ?? pr.error);
    if (pr.ok) prices = pr.json; else stocks.forEach((s) => { if (s.coinId) s.priceError = pr.error; });
  }

  // ---- 9. onchain fallback for anything without a coin id ----
  section('CoinGecko 9: onchain fallback');
  for (const s of stocks.filter((x) => !x.coinId)) {
    if (!s.address) {
      // Find the Solana token address via onchain pool search.
      for (const q of [s.ticker, s.label.split(' (')[0]]) {
        const ps = await cg(`/onchain/search/pools?query=${encodeURIComponent(q)}&network=solana&include=base_token,quote_token`);
        if (!ps.ok) { log(`   ${s.label}: GET /onchain/search/pools?query=${q}&network=solana -> ${ps.error}`); continue; }
        const toks = (ps.json?.included || []).filter((t) => t.type === 'token');
        const m = toks.filter((t) => s.name.test(t.attributes?.name || '') || (t.attributes?.symbol || '').toUpperCase().startsWith(s.ticker));
        log(`   ${s.label}: onchain search "${q}" -> ${toks.length} tokens; matches:`,
          m.map((t) => `${t.attributes?.symbol} | ${t.attributes?.name} | ${t.attributes?.address}`));
        const pick = m.find((t) => s.issuer.test(t.attributes?.name || '')) || (m.length === 1 ? m[0] : null);
        if (pick) { s.address = pick.attributes.address; s.symbol = pick.attributes.symbol; s.addrVia = `/onchain/search/pools "${q}"`; break; }
        if (m.length > 1 && !s.ambiguous) s.ambiguous = m.map((t) => `${t.attributes?.symbol}:${t.attributes?.address}`);
      }
    }
    if (s.address) {
      const op = await cg(`/onchain/simple/networks/solana/token_price/${s.address}`);
      const price = op.ok ? (op.json?.data?.attributes?.token_prices?.[s.address]) : null;
      log(`   ${s.label}: GET /onchain/simple/networks/solana/token_price/${s.address} -> ${op.status}`, op.ok ? op.json?.data?.attributes : op.error);
      s.onchainPrice = price; s.onchainError = op.ok ? (price ? null : 'no price in response') : op.error;
    }
  }

  // ---- results for 8 & 9 ----
  report[8] = stocks.map((s) => {
    if (!s.coinId) return `${s.label}: NO CoinGecko coin id found (RWA matches: ${s.rwaMatches.map((r) => r.id).join(',') || 'none'}${s.rwaError ? '; ' + s.rwaError : ''}${s.note ? '; ' + s.note : ''})`;
    const usd = prices[s.coinId]?.usd;
    return `${s.label}: coin id=${s.coinId} [${s.symbol}] | solana=${s.address} | USD=${usd ?? 'n/a' + (s.priceError ? ' ' + s.priceError : '')} | via ${s.via}`;
  });
  const missing = stocks.filter((s) => !s.coinId);
  report[9] = missing.length
    ? missing.map((s) => s.address
      ? `${s.label}: address ${s.address} (via ${s.addrVia || 'RWA'}) -> onchain token_price ${s.onchainPrice ? 'WORKED: USD ' + s.onchainPrice : 'FAILED: ' + s.onchainError}`
      : `${s.label}: no Solana address found via /onchain/search/pools${s.ambiguous ? ' (ambiguous: ' + s.ambiguous.join(', ') + ')' : ''}; onchain price not attempted`)
    : ['Not needed: all five have a CoinGecko coin id; priced via /simple/price.'];
}

// =====================================================================
// CATALOGUE: every item in src/lib/catalogue.ts, all read-only
// =====================================================================
const MIN_POOL_RESERVE_USD = 1000; // same floor as src/lib/server/coingecko.ts

async function catalogueCheck() {
  section('Catalogue: every item');
  const { CATALOGUE } = await import('../src/lib/catalogue.ts');
  const { readMint, TOKEN_2022_PROGRAM_ID } = await import('../src/lib/orders/onchain.ts');
  const { PublicKey } = await import('@solana/web3.js');
  const { connection } = await import('./lib/common.mjs');
  const conn = connection();

  const ids = [...new Set(CATALOGUE.map((i) => i.stock.coingeckoId))];
  const pr = await cg(`/simple/price?ids=${ids.map(encodeURIComponent).join(',')}&vs_currencies=usd`);
  const reserves = {};
  const mints = CATALOGUE.map((i) => i.stock.solanaMint);
  for (let i = 0; i < mints.length; i += 30) {
    const batch = mints.slice(i, i + 30);
    const op = await cg(`/onchain/simple/networks/solana/token_price/${batch.join(',')}?include_total_reserve_in_usd=true`);
    const tr = op.json?.data?.attributes?.total_reserve_in_usd ?? {};
    for (const m of batch) {
      const k = Object.keys(tr).find((x) => x.toLowerCase() === m.toLowerCase());
      reserves[m] = k ? Number(tr[k]) : 0;
    }
  }

  const failures = [];
  for (const item of CATALOGUE) {
    const problems = [];
    // Bitrefill: the product exists, is in stock, in the item's currency, with every listed denomination.
    const d = await br(`/products/${encodeURIComponent(item.bitrefill.productId)}`);
    const p = d.json?.data;
    if (!d.ok || !p) problems.push(`Bitrefill product ${item.bitrefill.productId}: ${d.error || 'missing'}`);
    else {
      if (!p.in_stock) problems.push('Bitrefill: out of stock');
      if (p.currency !== item.bitrefill.currency) problems.push(`Bitrefill currency ${p.currency} != ${item.bitrefill.currency}`);
      const values = new Set((p.packages || []).map((k) => Number(k.value)));
      const missing = item.bitrefill.packages.filter((v) => !values.has(v));
      if (missing.length) problems.push(`Bitrefill: no ${missing.join(', ')} package`);
    }
    // CoinGecko: a current price; onchain liquidity over the floor.
    if (!pr.ok || !(pr.json?.[item.stock.coingeckoId]?.usd > 0)) problems.push(`CoinGecko: no price for ${item.stock.coingeckoId}`);
    const liquidity = reserves[item.stock.solanaMint] ?? 0;
    if (liquidity < MIN_POOL_RESERVE_USD) problems.push(`liquidity $${Math.round(liquidity)} < $${MIN_POOL_RESERVE_USD}`);
    // Solana mainnet: the mint exists with the token program and decimals the catalogue states.
    try {
      const m = await readMint(conn, new PublicKey(item.stock.solanaMint));
      const program = m.tokenProgram.equals(TOKEN_2022_PROGRAM_ID) ? 'token-2022' : 'token';
      if (program !== item.stock.tokenProgram) problems.push(`token program ${program} != ${item.stock.tokenProgram}`);
      if (m.decimals !== item.stock.decimals) problems.push(`decimals ${m.decimals} != ${item.stock.decimals}`);
    } catch (e) {
      problems.push(`mint not readable on mainnet: ${e.message}`);
    }
    const line = `${item.id.padEnd(14)} ${item.bitrefill.productId.padEnd(26)} ${item.stock.symbol.padEnd(7)} liquidity $${Math.round(liquidity).toLocaleString('en-US').padStart(10)}  ${problems.length ? 'FAIL: ' + problems.join('; ') : 'PASS'}`;
    log(line);
    if (problems.length) failures.push(item.id);
  }
  report.catalogue = failures.length ? `FAIL: ${failures.join(', ')}` : `PASS: all ${CATALOGUE.length} items`;
  log(`\n${report.catalogue}`);
  return failures.length === 0;
}

// =====================================================================
async function main() {
  console.log('Slice gate check (read-only)');
  // --catalogue: only the per-item catalogue checks (skips the original exploration sections).
  if (process.argv.includes('--catalogue')) {
    const ok = await catalogueCheck();
    process.exit(ok ? 0 : 1);
  }
  try { await bitrefill(); } catch (e) { report.brFatal = redact(e.stack || e.message); log('Bitrefill section crashed:', report.brFatal); }
  try { await coingecko(); } catch (e) { report.cgFatal = redact(e.stack || e.message); log('CoinGecko section crashed:', report.cgFatal); }
  let catalogueOk = false;
  try { catalogueOk = await catalogueCheck(); } catch (e) { report.catalogue = 'FAIL: ' + redact(e.stack || e.message); log('Catalogue section crashed:', report.catalogue); }

  console.log('\n\nGATE CHECK REPORT');
  console.log('=================');
  const pr = (n, label) => {
    const v = report[n];
    if (Array.isArray(v)) { console.log(`${n}. ${label}:`); v.forEach((l) => console.log(`   - ${redact(l)}`)); }
    else console.log(`${n}. ${label}: ${redact(v ?? 'NOT RUN (earlier failure)')}`);
  };
  pr(1, 'Bitrefill auth');
  pr(2, 'Bitrefill products');
  pr(3, 'Bitrefill payment');
  pr(4, 'Bitrefill sandbox/test');
  pr(5, 'Bitrefill limits');
  pr(6, 'CoinGecko auth');
  pr(7, 'SOL price');
  pr(8, 'Tokenized stocks (coin id + USD)');
  pr(9, 'Onchain fallback');
  console.log(`10. Catalogue items: ${redact(report.catalogue ?? 'NOT RUN')}`);
  if (report.brFatal) console.log(`Bitrefill crash: ${report.brFatal}`);
  if (report.cgFatal) console.log(`CoinGecko crash: ${report.cgFatal}`);
  process.exit(catalogueOk ? 0 : 1);
}
main();
