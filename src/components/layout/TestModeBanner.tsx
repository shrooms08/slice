import { connection } from "next/server";
import { TEST_PRICE_USD } from "@/lib/payment";
import { formatMoney } from "@/lib/format";
import { isTestMode } from "@/lib/server/env";

// Reads TEST_MODE per request (not at build time), so the banner always matches what is charged.
// One 28px line above the nav, not sticky.
export async function TestModeBanner() {
  await connection();
  if (!isTestMode()) return null;
  return (
    <div role="status" className="test-mode-banner test-line">
      TEST MODE · every card is charged {formatMoney(TEST_PRICE_USD, "USD", { cents: true })} of your token
    </div>
  );
}
