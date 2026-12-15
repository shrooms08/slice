// Server-only: reading API keys. Importing this from a Client Component fails the build.
import "server-only";

const isSet = (value: string | undefined) => Boolean(value && value.trim());

/** Reports whether each key is configured. Never returns the values. */
export function apiKeyStatus() {
  return {
    bitrefillApiKeySet: isSet(process.env.BITREFILL_API_KEY),
    coingeckoApiKeySet: isSet(process.env.COINGECKO_API_KEY),
    sliceWalletSet: isSet(process.env.SLICE_WALLET_ADDRESS) && isSet(process.env.SLICE_WALLET_SECRET),
    quoteSigningSecretSet: isSet(process.env.QUOTE_SIGNING_SECRET),
    jupiterApiKeySet: isSet(process.env.JUPITER_API_KEY),
  };
}

export class MissingEnvError extends Error {
  constructor(name: string) {
    super(`${name} is not configured on the server.`);
    this.name = "MissingEnvError";
  }
}

/** The CoinGecko Pro key. Only for request headers: never log it or put it in a response. */
export function coingeckoApiKey(): string {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) throw new MissingEnvError("COINGECKO_API_KEY");
  return key;
}

/** TEST_MODE=true charges every card a fixed test price. Read at request time. */
export function isTestMode(): boolean {
  return process.env.TEST_MODE?.trim().toLowerCase() === "true";
}

/** Slice's public wallet address (receives USDC). Public, but configured server-side. */
export function sliceWalletAddress(): string {
  const address = process.env.SLICE_WALLET_ADDRESS?.trim();
  if (!address) throw new MissingEnvError("SLICE_WALLET_ADDRESS");
  return address;
}

/** HMAC key for payment quote references. Never log it or put it in a response. */
export function quoteSigningSecret(): Buffer {
  const secret = process.env.QUOTE_SIGNING_SECRET?.trim();
  if (!secret || secret.length < 32) throw new MissingEnvError("QUOTE_SIGNING_SECRET");
  return Buffer.from(secret, "utf8");
}

/** Optional Jupiter API key. Without one, Jupiter allows 0.5 requests per second. */
export function jupiterApiKey(): string | null {
  return process.env.JUPITER_API_KEY?.trim() || null;
}

/**
 * Optional: Slice's own address lookup table (created once with npm run alt:create). When set,
 * payment transactions load Slice's recurring accounts through it, which makes them smaller.
 */
export function sliceLookupTableAddress(): string | null {
  return process.env.SLICE_LOOKUP_TABLE_ADDRESS?.trim() || null;
}

/** Upstash Redis (REST) settings from the Vercel/Upstash integration. */
export function kvConfig(): { url: string; token: string } {
  const url = process.env.KV_REST_API_URL?.trim();
  const token = process.env.KV_REST_API_TOKEN?.trim();
  if (!url) throw new MissingEnvError("KV_REST_API_URL");
  if (!token) throw new MissingEnvError("KV_REST_API_TOKEN");
  return { url, token };
}

/** AES-256-GCM key for gift codes at rest. Never log it. */
export function orderEncryptionKey(): string {
  const key = process.env.ORDER_ENCRYPTION_KEY?.trim();
  if (!key) throw new MissingEnvError("ORDER_ENCRYPTION_KEY");
  return key;
}

export function bitrefillApiKey(): string {
  const key = process.env.BITREFILL_API_KEY?.trim();
  if (!key) throw new MissingEnvError("BITREFILL_API_KEY");
  return key;
}

/** The Slice wallet's secret (base58). Server-only; signs only Slice's own transactions. */
export function sliceWalletSecret(): string {
  const secret = process.env.SLICE_WALLET_SECRET?.trim();
  if (!secret) throw new MissingEnvError("SLICE_WALLET_SECRET");
  return secret;
}

/** Safety switch for real (non-test) gift card purchases paid in USDC from the Slice wallet. */
export function allowRealPurchases(): boolean {
  return process.env.ALLOW_REAL_PURCHASES?.trim().toLowerCase() === "true";
}
