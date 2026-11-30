/**
 * Pure, client-safe role helpers. Kept separate from lib/auth.ts so client
 * components can import them WITHOUT pulling server-only modules (jsonwebtoken,
 * bcrypt, node:async_hooks via the tenant context) into the browser bundle.
 */

/** Returns true for ADMIN and SUPER_ADMIN roles. */
export function isAdminRole(role: string): boolean {
  return role === 'ADMIN' || role === 'SUPER_ADMIN'
}

/**
 * True when the signed-in user's company has a product feature
 * ('payments' | 'proposals' | 'taskPlanning'), as sent by /api/auth/me.
 * Hides Trijya's architecture tools from RIG 360. The APIs refuse them too.
 */
export function userHasFeature(user: { features?: string[] } | null | undefined, feature: string): boolean {
  return !!user?.features?.includes(feature)
}
