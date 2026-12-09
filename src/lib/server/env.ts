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
