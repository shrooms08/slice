import { connection } from "next/server";
import { apiKeyStatus } from "@/lib/server/env";

export async function GET() {
  // Wait for a real request so env is read at runtime, not frozen at build time.
  await connection();
  return Response.json({ ok: true, ...apiKeyStatus() });
}
