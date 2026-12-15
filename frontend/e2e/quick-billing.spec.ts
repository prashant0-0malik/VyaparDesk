import { expect, test } from '@playwright/test'

const owner = { username: 'phase5-e2e-owner', password: 'phase5-e2e-password' }
const outsider = { username: 'phase5-e2e-outsider', password: 'phase5-e2e-password' }
const itemName = `Quick sale ${Date.now()}`

async function signIn(page: import('@playwright/test').Page, account = owner) {
  await page.goto('/login')
  await page.getByLabel('Username').fill(account.username)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

test('quick billing combines a saved product and manual item, edits price and quantity, collects partial payment, and isolates owners', async ({ page, browser }) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Items' }).click()
  await page.getByRole('button', { name: 'Add catalogue item' }).click()
  await page.getByLabel('Item name *').fill(itemName)
  await page.getByLabel('Default selling price (₹) *').fill('50.0000')
  await page.getByLabel('Tax category *').selectOption('non_gst')
  await page.getByRole('button', { name: 'Save item' }).click()
  await expect(page.getByText(itemName, { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Quick billing' }).click()
  await page.getByLabel('Search products').fill(itemName)
  await page.getByRole('button', { name: `Add ${itemName} to sale` }).click()
  await page.getByLabel(`Quantity for ${itemName}`).fill('2')
  await page.getByLabel(`Rate for ${itemName}`).fill('45.00')
  await page.getByLabel(`Discount type for ${itemName}`).selectOption('percent')
  await page.getByLabel(`Discount value for ${itemName}`).fill('10.00')

  await page.getByRole('button', { name: 'Add one-off item' }).click()
  await page.getByLabel('Description *, line 2').fill('Manual gift wrap')
  await page.getByLabel('Quantity *, line 2').fill('1')
  await page.getByLabel('Unit price (₹) *, line 2').fill('20.00')
  await page.getByLabel('Tax category, line 2').selectOption('non_gst')
  await page.getByLabel('Customer name *').fill('Quick billing browser customer')

  await page.getByRole('button', { name: 'Preview totals' }).click()
  await expect(page.getByLabel('Server calculated totals').getByText('₹101.00')).toBeVisible()
  await page.getByLabel('Amount received (leave blank for unpaid)').fill('20.00')
  await expect(page.locator('.pos-checkout-due').getByText('₹81.00')).toBeVisible()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Review sale & finalize' })).toBeEnabled()
  await page.getByRole('button', { name: 'Review sale & finalize' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('₹20.00')
  await page.getByRole('button', { name: 'Confirm sale' }).click()

  await expect(page.getByRole('heading', { name: /VD\// })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Invoice finalized and payment recorded.')
  await expect(page.getByRole('heading', { name: 'Quick billing browser customer' })).toBeVisible()
  await expect(page.locator('.detail-lines-table tbody tr')).toHaveCount(2)
  await expect(page.locator('.detail-lines-table')).toContainText(itemName)
  await expect(page.locator('.detail-lines-table')).toContainText('Manual gift wrap')
  const invoicePath = new URL(page.url()).pathname

  await page.getByRole('link', { name: 'Invoice history' }).click()
  await expect(page.getByText('Quick billing browser customer')).toBeVisible()
  await page.goto(invoicePath)
  await page.getByLabel('Print layout').selectOption('80mm')
  await expect(page.locator('#printable-invoice')).toContainText(itemName)
  await expect(page.locator('#printable-invoice')).toContainText('Manual gift wrap')
  await expect(page.locator('#printable-invoice')).toContainText('₹101.00')

  const outsiderContext = await browser.newContext()
  const outsiderPage = await outsiderContext.newPage()
  await signIn(outsiderPage, outsider)
  await outsiderPage.goto('/quick-billing')
  await outsiderPage.getByLabel('Search products').fill(itemName)
  await expect(outsiderPage.getByText('No active products match that search.')).toBeVisible()
  await outsiderContext.close()
})
