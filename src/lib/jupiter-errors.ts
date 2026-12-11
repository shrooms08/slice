// Classifies Jupiter Swap API error responses. Pure, unit tested.
// Captured from the live API (2026-12-11): an input Jupiter cannot route answers
//   HTTP 400 {"error":"No routes found"}

/** True when Jupiter says it has no route for the pair or amount. */
export function isNoRouteResponse(status: number, message: string): boolean {
  return status === 400 && /no routes? found|could not find any route|cannot be traded|not tradable/i.test(message);
}
