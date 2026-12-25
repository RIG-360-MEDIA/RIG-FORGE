import type { Used } from '@/lib/coworkers/costs'

const SMALL = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
export const rupees = (n: number): string => SMALL.format(n)
/** A sum is never shown without the calls whose price nobody entered. */
export const costOf = (u: Pick<Used, 'rupees' | 'noPrice'>): string => `${rupees(u.rupees)}${u.noPrice > 0 ? ` and ${u.noPrice} ${u.noPrice === 1 ? 'call' : 'calls'} without a price` : ''}`
