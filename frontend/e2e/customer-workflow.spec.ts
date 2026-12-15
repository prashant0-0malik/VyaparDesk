import { expect, test } from '@playwright/test'

const owner = { username: 'customer-e2e-owner', password: 'phase5-e2e-password' }
const outsider = { username: 'phase5-e2e-outsider', password: 'phase5-e2e-password' }
const uniqueName = `Browser customer ${Date.now()}`

async function signIn(page: import('@playwright/test').Page, account = owner) {
  await page.goto('/login')
  await page.getByLabel('Username').fill(account.username)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

test('saved customer flows into invoice snapshots; profile edits and another owner stay isolated', async ({ page, browser }) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Customers' }).click()
  await page.getByRole('button', { name: 'Add customer' }).click()
  await page.getByLabel('Full name *').fill(uniqueName)
  await page.getByLabel('Phone').fill('9876543210')
  await page.getByLabel('Email').fill('buyer@example.test')
  await page.getByLabel('Address').fill('21 E2E Market Road')
  await page.getByLabel('City').fill('Jaipur')
  await page.getByLabel('State').fill('Rajasthan')
  await page.getByLabel('PIN code').fill('302001')
  await page.getByLabel('GSTIN (optional)').fill('08AABCU9603R1ZM')
  await page.getByRole('button', { name: 'Save customer' }).click()
  await expect(page.getByText(uniqueName)).toBeVisible()

  await page.getByRole('link', { name: 'New invoice' }).click()
  await page.getByLabel('Search saved customers').fill(uniqueName)
  await page.getByRole('option', { name: new RegExp(uniqueName) }).click()
  await expect(page.getByLabel('Customer address')).toHaveValue('21 E2E Market Road')
  await expect(page.getByLabel('Customer email')).toHaveValue('buyer@example.test')
  await page.getByLabel('Place of supply *').selectOption('29')
  await page.getByLabel('Description *').fill('Manual E2E item')
  await page.getByLabel('Unit price (₹) *').fill('100.00')
  await page.getByRole('button', { name: 'Preview totals' }).click()
  await expect(page.getByLabel('Server calculated totals').getByText('₹118.00')).toBeVisible()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await page.getByRole('button', { name: 'Review & finalize' }).click()
  await page.getByRole('button', { name: 'Confirm finalization' }).click()
  await expect(page.getByRole('heading', { name: /VD\// })).toBeVisible()
  await expect(page.getByRole('heading', { name: uniqueName })).toBeVisible()
  await expect(page.getByText('21 E2E Market Road', { exact: true })).toBeVisible()
  const invoicePath = new URL(page.url()).pathname

  await page.getByRole('link', { name: 'Customers' }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Full name *').fill(`${uniqueName} Updated`)
  await page.getByLabel('Address').fill('Changed profile address')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.goto(invoicePath)
  await expect(page.getByRole('heading', { name: uniqueName })).toBeVisible()
  await expect(page.getByText('21 E2E Market Road', { exact: true })).toBeVisible()
  await page.getByLabel('Print layout').selectOption('80mm')
  await expect(page.locator('#printable-invoice')).toContainText('21 E2E Market Road')
  await expect(page.locator('#printable-invoice')).toContainText('Email: buyer@example.test')

  const outsiderContext = await browser.newContext()
  const outsiderPage = await outsiderContext.newPage()
  await signIn(outsiderPage, outsider)
  await outsiderPage.getByRole('link', { name: 'New invoice' }).click()
  await outsiderPage.getByLabel('Search saved customers').fill(uniqueName)
  await expect(outsiderPage.getByText('No matching active customer.')).toBeVisible()
  await outsiderContext.close()
})
