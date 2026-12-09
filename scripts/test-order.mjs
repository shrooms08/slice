#!/usr/bin/env node
// Slice test order check for Bitrefill.
//
// Safety:
// - The only product this script can order is TEST_PRODUCT ("test-gift-card-code").
// - Immediately before the invoice it reads /accounts/balance and proceeds ONLY
//   if every returned balance is exactly 0. Otherwise it stops before any POST.
// - payment_method is always "balance" (never crypto), cheapest package, quantity 1.
// - One attempt: a failed POST is reported, never retried; /invoices/{id}/pay is never called.
// - After the attempt it reads the balance again to confirm nothing was deducted.
// - It creates at most one invoice per run, and refuses to run if your account
//   already has an invoice for the test product.
// - Keys are never printed. Gift codes are printed only as first 4 chars + "...".
//
// Endpoints (https://docs.bitrefill.com):
//   GET  /products/{id}   GET /invoices   POST /invoices   GET /invoices/{id}   GET /orders/{id}

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const raw of (() => { try { return readFileSync(join(root, '.env'), 'utf8'); } catch { return ''; } })().split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith('#') || !line.includes('=')) continue;
  const k = line.slice(0, line.indexOf('=')).trim();
  let v = line.slice(line.indexOf('=') + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
  if (!(k in process.env)) process.env[k] = v;
}

const BASE = 'https://api.bitrefill.com/v2';
const KEY = process.env.BITREFILL_API_KEY || '';
const TEST_PRODUCT = 'test-gift-card-code';
const POLL_MS = 3000;
const POLL_LIMIT_MS = 60000;

const redact = (s) => (KEY ? String(s).split(KEY).join('[REDACTED]') : String(s));
const mask = (v) => (v == null ? 'n/a' : `${String(v).slice(0, 4)}...`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  if (method !== 'GET' && !(method === 'POST' && path === '/invoices')) throw new Error(`refused: ${method} ${path}`);
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    return { ok: false, status: 0, error: redact(`network error: ${e.cause?.code || e.message}`) };
  }
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  const out = { ok: res.ok, status: res.status, json };
  if (!res.ok) {
    const msg = [json?.error_code, json?.message || json?.error].filter(Boolean).join(': ') || text.slice(0, 300);
    out.error = redact(`HTTP ${res.status}: ${msg}`);
  }
  return out;
}

const R = {}; // report lines
function finish() {
  console.log('\nTEST ORDER REPORT');
  console.log('=================');
  for (const [k, v] of Object.entries(R)) console.log(`${k}: ${redact(v)}`);
}

async function main() {
  if (!KEY) { R['1. Product'] = 'FAIL: BITREFILL_API_KEY is empty in .env'; return finish(); }

  // ---- 1. product, packages, prices ----
  const p = await call('GET', `/products/${TEST_PRODUCT}`);
  if (!p.ok) { R['1. Product'] = `FAIL: GET /products/${TEST_PRODUCT} -> ${p.error}`; return finish(); }
  const prod = p.json?.data || {};
  console.log(`GET /products/${TEST_PRODUCT} -> ${p.status}: ${prod.name} | ${prod.currency} | in_stock=${prod.in_stock}`);
  const pkgs = Array.isArray(prod.packages) ? prod.packages : [];
  for (const k of pkgs) console.log(`   package ${k.id}: value=${k.value} ${prod.currency} | price=${k.price} (${k.price_currency}, ${k.price_decimals} decimals)`);
  if (prod.range) console.log(`   range: min=${prod.range.min} max=${prod.range.max} step=${prod.range.step} price_rate=${prod.range.price_rate} ${prod.range.price_currency}`);
  R['1. Product'] = `${prod.id} | packages ${pkgs.map((k) => `${k.value}${prod.currency}=${k.price} ${k.price_currency}-units`).join(', ') || 'none'}` +
    (prod.range ? ` | range price_rate=${prod.range.price_rate}` : '');

  const pkg = [...pkgs].sort((a, b) => Number(a.value) - Number(b.value))[0];
  if (!pkg) { R['2. Invoice'] = 'NOT CREATED: test product returned no packages'; return finish(); }

  // ---- one-invoice guard: refuse if an invoice for the test product already exists ----
  const existing = await call('GET', '/invoices');
  if (!existing.ok) { R['2. Invoice'] = `NOT CREATED: could not check existing invoices -> ${existing.error}`; return finish(); }
  const prior = (existing.json?.data || []).filter((inv) => (inv.orders || []).some((o) => o.product?.id === TEST_PRODUCT));
  if (prior.length) { R['2. Invoice'] = `NOT CREATED: account already has ${prior.length} invoice(s) for ${TEST_PRODUCT} (${prior.map((i) => i.id).join(', ')})`; return finish(); }

  // ---- balance guard: immediately before the invoice, every balance must be exactly 0 ----
  const before = await readBalances();
  if (!before.ok) { R['Balance check'] = `STOPPED: ${before.error}`; R['2. Invoice'] = 'NOT CREATED'; return finish(); }
  R['Balance check'] = `${before.allZero ? 'OK, all zero' : 'STOPPED, non-zero balance'}: ${before.text}`;
  if (!before.allZero) { R['2. Invoice'] = 'NOT CREATED'; return finish(); }

  // ---- 2. create ONE balance invoice, auto-paid (docs: Quickstart step 6). Balance only, never crypto. ----
  const t0 = Date.now();
  const body = { products: [{ product_id: TEST_PRODUCT, package_id: pkg.id, quantity: 1 }], payment_method: 'balance', auto_pay: true };
  const c = await call('POST', '/invoices', body);
  if (!c.ok) { R['2. Invoice'] = `FAIL (not retried): POST /invoices -> ${c.error}`; return afterCheck(); }
  let inv = c.json?.data || {};
  console.log(`POST /invoices -> ${c.status}: id=${inv.id} status=${inv.status} payment=${inv.payment?.method}/${inv.payment?.status} price=${inv.payment?.price} ${inv.payment?.currency ?? ''}`);
  R['2. Invoice'] = `created id=${inv.id} | initial status=${inv.status} | payment ${inv.payment?.method} ${inv.payment?.status ?? ''} price=${inv.payment?.price} ${inv.payment?.currency ?? ''}`;

  // ---- 3. poll invoice and order (max 60 s) ----
  // Observed live: a balance invoice goes not_delivered -> all_delivered, so not_delivered is NOT final.
  const FINAL_INV = new Set(['all_delivered', 'complete', 'denied', 'payment_error', 'blocked', 'failed']);
  const FINAL_ORD = new Set(['delivered', 'failed', 'refunded']);
  let order = null, orderId = inv.orders?.[0]?.id, lastErr = null, polls = 0;
  while (Date.now() - t0 < POLL_LIMIT_MS) {
    if (FINAL_INV.has(inv.status) && orderId) {
      const o = await call('GET', `/orders/${orderId}`); polls++;
      if (o.ok) { order = o.json?.data; if (FINAL_ORD.has(order?.status)) break; } else lastErr = `GET /orders/${orderId} -> ${o.error}`;
    }
    await sleep(POLL_MS);
    const g = await call('GET', `/invoices/${inv.id}`); polls++;
    if (g.ok) { inv = g.json?.data || inv; orderId = orderId || inv.orders?.[0]?.id; } else lastErr = `GET /invoices/${inv.id} -> ${g.error}`;
    console.log(`   poll ${polls}: invoice=${inv.status} order=${order?.status ?? inv.orders?.[0]?.status ?? '?'}`);
  }
  if (orderId && !(order && FINAL_ORD.has(order.status))) {
    const o = await call('GET', `/orders/${orderId}`);
    if (o.ok) order = o.json?.data; else lastErr = `GET /orders/${orderId} -> ${o.error}`;
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  R['3. Polling'] = `${polls} polls, ${secs}s${lastErr ? ' | last error: ' + lastErr : ''}`;

  // ---- 4. result (field names only; code masked) ----
  const ri = order?.redemption_info;
  let fields = 'none', code = null;
  if (ri && typeof ri === 'object') {
    fields = Object.keys(ri).join(', ');
    code = ri.code ?? ri.pin ?? null;
  } else if (typeof ri === 'string') {
    fields = 'redemption_info (plain string, not an object)';
  }
  R['4. Result'] = `invoice id=${inv.id} | invoice status=${inv.status} | order id=${orderId ?? 'n/a'} | order status=${order?.status ?? 'n/a'} | ` +
    `redemption fields: ${fields} | code: ${code ? mask(code) : 'not found in redemption_info.code/pin'} | ${secs}s`;
  return afterCheck();
}

// ---- balance read: top-level balance plus every entry in balances[] ----
async function readBalances() {
  const b = await call('GET', '/accounts/balance');
  if (!b.ok) return { ok: false, error: `GET /accounts/balance -> ${b.error}` };
  const d = b.json?.data || {};
  const entries = [{ currency: `${d.currency} (top-level)`, balance: d.balance }, ...(d.balances || [])];
  const allZero = entries.every((e) => typeof e.balance === 'number' && e.balance === 0);
  return { ok: true, allZero, text: entries.map((e) => `${e.currency}=${e.balance}`).join(', ') };
}

// ---- after the attempt: read balance again to confirm nothing was deducted ----
async function afterCheck() {
  const after = await readBalances();
  R['Balance after'] = after.ok ? `${after.text}${after.allZero ? ' (unchanged, all zero)' : ' (CHANGED: non-zero)'}` : `FAIL: ${after.error}`;
  finish();
}

main().catch((e) => { R['Crash'] = redact(e.stack || e.message); finish(); });
