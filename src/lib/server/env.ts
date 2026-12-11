// Server-only: reading API keys. Importing this from a Client Component fails the build.
import "server-only";

const isSet = (value: string | undefined) => Boolean(value && value.trim());

/** Reports whether each key is configured. Never returns the values. */
export function apiKeyStatus() {
  return {
    bitrefillApiKeySet: isSet(process.env.BITREFILL_API_KEY),
    coingeckoApiKeySet: isSet(process.env.COINGECKO_API_KEY),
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
