/** Which social media accounts can be added, and their limits. Safe for the web app to read. */
export const PLATFORMS = {
  facebook: { name: 'Facebook page', chars: 5000, publish: true },
  // Instagram only takes a picture from a public web address, and Forge does not put firm files on one.
  instagram: { name: 'Instagram', chars: 2200, publish: false },
} as const
export type Platform = keyof typeof PLATFORMS
export const SOCIAL_ADDRESS = 'https://graph.facebook.com/v23.0/'
