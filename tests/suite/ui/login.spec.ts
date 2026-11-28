/** Signing in and out through the real login page. */
import { expect, test } from '@playwright/test'

import { SUITE_PASSWORD, emailOf } from '../support/fixtures'
import { settle, watch } from '../support/browser'

test('sign in with email and password lands on the dashboard; sign out returns to login', async ({ page }) => {
  const problems = watch(page)
  await page.goto('/login')
  await page.locator('input[type="email"]').last().fill(emailOf('rig360', 'emp'))
  await page.locator('input[type="password"], input[autocomplete="current-password"]').first().fill(SUITE_PASSWORD)
  await page.locator('button[type="submit"]').last().click()
  await page.waitForURL(/\/dashboard/, { timeout: 45_000 })
  await settle(page)
  expect(problems).toEqual([])
  await page.context().clearCookies()
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login/)
})

test('a wrong password shows an error and stays on login', async ({ page }) => {
  await page.goto('/login')
  await page.locator('input[type="email"]').last().fill(emailOf('rig360', 'emp'))
  await page.locator('input[type="password"]').first().fill('definitely-wrong')
  await page.locator('button[type="submit"]').last().click()
  await expect(page.getByText(/invalid email or password/i)).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(/\/login/)
})

test('a user with a temporary password is taken to change it', async ({ page }) => {
  await page.goto('/login')
  await page.locator('input[type="email"]').last().fill(emailOf('trijya', 'newbie'))
  await page.locator('input[type="password"]').first().fill(SUITE_PASSWORD)
  await page.locator('button[type="submit"]').last().click()
  await page.waitForURL(/change-password/, { timeout: 45_000 })
})
