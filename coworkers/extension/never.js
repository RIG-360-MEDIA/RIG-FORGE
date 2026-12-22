/**
 * Sites a coworker may never be on (N01, N04, N06). Above all Forge itself: the person is signed in there, so a
 * trick link that moved a shared tab to Forge could let a coworker press its own "yes".
 * The lists match lib/coworkers/refusals.ts; a test compares them.
 */
import { FORGE_HOSTS } from './config.js'

export const PASSWORD_MANAGER_HOSTS = [
  'passwords.google.com', '1password.com', 'lastpass.com', 'bitwarden.com', 'dashlane.com', 'keepersecurity.com', 'nordpass.com',
]
export const PERMISSION_HOSTS = [
  'myaccount.google.com', 'accounts.google.com', 'admin.google.com', 'account.microsoft.com', 'myaccount.microsoft.com',
  'myapps.microsoft.com', 'mysignins.microsoft.com', 'login.microsoftonline.com', 'account.live.com', 'login.live.com', 'appleid.apple.com',
]
export const PAYMENT_HOSTS = [
  'razorpay.com', 'paytm.com', 'payu.in', 'billdesk.com', 'ccavenue.com', 'paypal.com', 'checkout.stripe.com', 'phonepe.com',
  'cashfree.com', 'instamojo.com', 'onlinesbi.sbi', 'netbanking.hdfcbank.com',
]
/** Permission pages on any site. */
export const PERMISSION_PATH = '^https?://[^/?#]+(/[^?#]*)?/oauth2?([/?#]|$)'

export function neverHosts() {
  // Without its own address the add-on could not keep coworkers off Forge, so it does nothing at all.
  if (FORGE_HOSTS.length === 0) throw new Error('not set up: Forge address missing')
  return [...FORGE_HOSTS, ...PASSWORD_MANAGER_HOSTS, ...PERMISSION_HOSTS, ...PAYMENT_HOSTS]
}

export function isNever(url) {
  let u
  try { u = new URL(url) } catch { return true }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true
  const host = u.hostname.toLowerCase().replace(/\.+$/, '')
  return neverHosts().some((h) => host === h || host.endsWith(`.${h}`)) || new RegExp(PERMISSION_PATH, 'i').test(u.href)
}
