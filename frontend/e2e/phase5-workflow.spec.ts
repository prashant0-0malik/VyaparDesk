import { expect, test } from '@playwright/test'

const owner = { username: 'phase5-e2e-owner', password: 'phase5-e2e-password' }
const outsider = { username: 'phase5-e2e-outsider', password: 'phase5-e2e-password' }

async function signIn(page: import('@playwright/test').Page, account = owner) {
  await page.goto('/login')
  await page.getByLabel('Username').fill(account.username)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

test('login through billing, print, payments, reversal, cancellation, history, dashboard, and CSV', async ({ page, browser }, testInfo) => {
  await page.addInitScript(() => {
    window.print = () => { document.documentElement.dataset.printRequested = 'true' }
  })
  await signIn(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('link').first()).toHaveAccessibleName('Dashboard')
  await expect(navigation.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('link', { name: 'New invoice' }).click()
  await page.getByLabel('Customer name *').fill('Browser test customer')
  await page.getByLabel('Customer address').fill('42 Browser Road')
  await page.getByLabel('Customer phone').fill('9876543210')
  await page.getByLabel('Place of supply *').selectOption('29')
  await page.getByLabel('Description *').fill('Manual tea')
  await page.getByLabel('Quantity *').fill('1.000')
  await page.getByLabel('Unit price (₹) *').fill('100.00')
  await page.getByRole('button', { name: 'Preview totals' }).click()
  await expect(page.getByLabel('Server calculated totals').getByText('₹118.00')).toBeVisible()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Review & finalize' })).toBeEnabled()
  await page.getByRole('button', { name: 'Review & finalize' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Confirm finalization' }).click()
  await expect(page.getByRole('heading', { name: /VD\/\d{4}-\d{2}\/000001/ })).toBeVisible()

  const invoiceUrl = new URL(page.url())
  const invoiceId = invoiceUrl.pathname.split('/').filter(Boolean).at(-1)!
  const invoiceDate = await page.locator('.page-heading .page-description').innerText().then((value) => {
    const [day, month, year] = value.split('·').at(-1)!.trim().split(/\s+/)
    const monthNumber = new Date(`${month} 1, ${year} UTC`).getUTCMonth() + 1
    return `${year}-${String(monthNumber).padStart(2, '0')}-${day}`
  })

  const csrfResult = await page.evaluate(async (id) => {
    const response = await fetch(`/api/invoices/${id}/payments/`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: '1.00', method: 'cash' }),
    })
    return response.status
  }, invoiceId)
  expect(csrfResult).toBe(403)

  const outsiderContext = await browser.newContext()
  const outsiderPage = await outsiderContext.newPage()
  await signIn(outsiderPage, outsider)
  await outsiderPage.goto(`/invoices/${invoiceId}`)
  await expect(outsiderPage.getByRole('alert')).toContainText('Invoice not found.')
  await outsiderContext.close()

  await page.getByLabel('Print layout').selectOption('80mm')
  await expect(page.locator('#printable-invoice')).toContainText('Browser test customer')
  await expect(page.locator('#printable-invoice')).toContainText('Address: 42 Browser Road')
  await expect(page.locator('#printable-invoice')).toContainText('Phone: 9876543210')
  await expect(page.locator('#printable-invoice')).toContainText('₹118.00')
  await expect(page.locator('#printable-invoice')).toContainText('VD/2026-27/000001')
  await expect(page.locator('#printable-invoice')).toContainText('Place of supply: Karnataka (29)')
  await expect(page.locator('#printable-invoice')).toContainText('GST rate: 18.00%')
  await expect(page.locator('#printable-invoice')).not.toContainText('Pricing:')
  await expect(page.locator('#printable-invoice')).not.toContainText('Tax breakdown')
  await expect(page.locator('#printable-invoice .print-totals')).not.toContainText('Taxable value')
  await expect(page.locator('#printable-invoice .print-totals dt').filter({ hasText: 'Discount' })).toHaveCount(0)
  await expect(page.locator('#printable-invoice th')).toContainText(['Item', 'Qty', 'Rate', 'Discount', 'Total'])
  await expect(page.locator('#printable-invoice th').filter({ hasText: 'Tax category' })).toHaveCount(0)
  const printableItem = page.locator('#printable-invoice table').first().locator('tbody tr').first()
  await expect(printableItem.locator('td').nth(1)).toHaveText('1.00')
  await expect(printableItem.locator('td').nth(2)).toHaveText('₹100.00')
  await expect(page.locator('#printable-invoice')).toHaveClass(/paper-80/)
  for (const [layout, paperClass] of [['80mm', 'paper-80'], ['58mm', 'paper-58'], ['A4', 'paper-A4']]) {
    await page.getByLabel('Print layout').selectOption(layout)
    await expect(page.locator('#printable-invoice')).toHaveClass(new RegExp(paperClass))
    await expect(page.locator('#printable-invoice')).toContainText('VD/2026-27/000001')
    await expect(page.locator('#printable-invoice')).toContainText('Place of supply: Karnataka (29)')
    await expect(page.locator('#printable-invoice')).toContainText('GST rate: 18.00%')
  }
  const printPageMargin = await page.evaluate(() => {
    for (const sheet of Array.from(document.styleSheets)) {
      for (const rule of Array.from(sheet.cssRules)) {
        if (rule.type === 6) return (rule as CSSPageRule).style.margin
      }
    }
    return ''
  })
  expect(printPageMargin).toBe('0px')
  await page.getByLabel('Print layout').selectOption('58mm')
  await expect(page.locator('#printable-invoice')).toHaveClass(/paper-58/)
  await page.getByLabel('Print layout').selectOption('A4')
  await expect(page.locator('#printable-invoice')).toHaveClass(/paper-A4/)
  await page.getByRole('button', { name: 'Print invoice' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-print-requested', 'true')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('#printable-invoice')).toBeVisible()
  await expect(page.locator('#printable-invoice')).toHaveClass(/paper-A4/)
  expect(await page.locator('#root').evaluate((root) => getComputedStyle(root).display)).toBe('none')
  expect(await page.locator('#printable-invoice').evaluate((invoice) => invoice.parentElement === document.body)).toBe(true)
  expect(await page.locator('#printable-invoice').evaluate((invoice) => getComputedStyle(invoice).position)).toBe('static')
  await page.locator('#printable-invoice').screenshot({ path: testInfo.outputPath('print-layout.png') })
  await page.emulateMedia({ media: 'screen' })
  await page.getByLabel('Print layout').selectOption('A4')

  const payments = page.getByRole('region', { name: 'Payments' })
  await payments.getByLabel('Amount received *').fill('60.00')
  await payments.getByLabel('Method *').selectOption('upi')
  await payments.getByRole('button', { name: 'Record payment' }).click()
  await expect(payments.getByText('partially paid')).toBeVisible()
  await expect(payments.locator('.payment-entry')).toHaveCount(1)

  await payments.getByLabel('Amount received *').fill('59.00')
  await payments.getByRole('button', { name: 'Record payment' }).click()
  await expect(payments.getByRole('alert')).toContainText('Payment cannot exceed the remaining balance.')
  await expect(payments.locator('.payment-entry')).toHaveCount(1)

  await payments.getByLabel('Amount received *').fill('58.00')
  await payments.getByRole('button', { name: 'Record payment' }).click()
  await expect(payments.getByText('paid', { exact: true })).toBeVisible()
  await expect(payments.locator('.payment-entry')).toHaveCount(2)

  await payments.getByRole('button', { name: 'Reverse payment' }).first().click()
  await payments.getByLabel('Reversal reason *').fill('Corrected browser entry')
  await payments.getByRole('button', { name: 'Confirm full reversal' }).click()
  await expect(payments.getByText('partially paid')).toBeVisible()
  await expect(payments.getByText('Corrected browser entry')).toBeVisible()
  await expect(page.locator('#printable-invoice .print-payment')).toContainText('partially paid')

  await page.getByRole('button', { name: 'Cancel invoice' }).click()
  await page.getByLabel('Reason *').fill('Duplicate browser invoice')
  await page.getByRole('button', { name: 'Confirm cancellation' }).click()
  await expect(page.getByText(/Cancelled: Duplicate browser invoice/)).toBeVisible()
  await expect(payments.getByText('partially paid')).toBeVisible()

  await page.getByRole('link', { name: 'Dashboard' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await page.getByLabel('From').fill(invoiceDate)
  await page.getByRole('textbox', { name: 'To', exact: true }).fill(invoiceDate)
  await page.getByRole('button', { name: 'Apply dates' }).click()
  await expect(page.getByText('Cancelled invoice value (excluded)')).toBeVisible()
  await expect(page.getByText('₹118.00')).toBeVisible()
  await expect(page.getByText('Net collected')).toBeVisible()
  await expect(page.getByText('₹58.00')).toBeVisible()

  await page.getByRole('link', { name: 'Invoice history', exact: true }).click()
  await expect(page.getByText('Browser test customer')).toBeVisible()
  await page.getByText('Export invoices to CSV').click()
  await page.getByLabel('From date').fill(invoiceDate)
  await page.getByLabel('To date').fill(invoiceDate)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV' }).click()
  expect((await download).suggestedFilename()).toContain('.csv')
})

test('shop settings return to a saved summary after save and support canceling edits', async ({ page }, testInfo) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Shop settings' }).click()
  await expect(page.getByRole('heading', { name: 'Saved business profile' })).toBeVisible()
  const profileGrid = page.locator('.shop-summary-grid')
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 820 })
    const separators = await profileGrid.locator(':scope > div').evaluateAll((fields) => fields.map((field) => {
      const style = getComputedStyle(field)
      return { width: style.borderBottomWidth, style: style.borderBottomStyle, color: style.borderBottomColor, top: style.borderTopWidth }
    }))
    expect(separators.length).toBeGreaterThanOrEqual(5)
    expect(new Set(separators.map((separator) => `${separator.width}/${separator.style}/${separator.color}/${separator.top}`)).size).toBe(1)
    expect(separators[0]).toEqual({ width: '1px', style: 'solid', color: separators[0].color, top: '0px' })
    await page.screenshot({ path: testInfo.outputPath(`shop-summary-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.getByRole('button', { name: 'Edit shop settings' }).click()
  await page.getByLabel('Address').fill('15 E2E Market Road')
  await page.getByLabel('Phone').fill('9000012345')
  await page.getByRole('button', { name: 'Save shop settings' }).click()
  await expect(page.getByRole('status')).toContainText('Shop settings saved.')
  await expect(page.getByText('15 E2E Market Road')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save shop settings' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Edit shop settings' }).click()
  await page.getByLabel('Address').fill('Unsaved address')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByText('15 E2E Market Road')).toBeVisible()
  await expect(page.getByLabel('Address')).toHaveCount(0)
})

test('invoice history filters and export control stay compact and aligned responsively', async ({ page }, testInfo) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Invoice history', exact: true }).click()
  const toolbar = page.locator('.history-toolbar')
  const search = toolbar.getByLabel('Search by number or customer')
  const status = toolbar.getByLabel('Invoice status')
  const exportControl = toolbar.locator('.csv-export')
  await expect(toolbar).toBeVisible()

  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await expect(search).toBeVisible()
    await expect(status).toBeVisible()
    await expect(exportControl).toBeVisible()
    const metrics = await toolbar.evaluate((element) => {
      const searchBox = element.querySelector('input')!.getBoundingClientRect()
      const statusBox = element.querySelector('select')!.getBoundingClientRect()
      const exportBox = element.querySelector('.csv-export')!.getBoundingClientRect()
      return {
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        searchHeight: searchBox.height,
        statusHeight: statusBox.height,
        exportHeight: exportBox.height,
        exportPadding: getComputedStyle(element.querySelector('.csv-export')!).padding,
        exportMargin: getComputedStyle(element.querySelector('.csv-export')!).margin,
      }
    })
    expect(metrics.pageWidth, `page overflow at ${width}px`).toBeLessThanOrEqual(metrics.viewportWidth)
    expect(metrics.exportHeight, `oversized export control at ${width}px`).toBeLessThanOrEqual(metrics.searchHeight + 4)
    expect(metrics.exportPadding).toBe('0px')
    expect(metrics.exportMargin).toBe('0px')
    if (width > 760) expect(Math.abs(metrics.statusHeight - metrics.searchHeight)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: testInfo.outputPath(`invoice-history-${width}.png`) })
  }
})

test('invoice line items stay in a compact grid without causing page overflow', async ({ page }, testInfo) => {
  await signIn(page)
  await page.getByRole('link', { name: 'New invoice' }).click()
  const productsBeforeLines = await page.locator('.line-items-panel').evaluate((panel) => {
    const products = panel.querySelector('.catalogue-quick-pick')!
    const heading = panel.querySelector('#line-items-title')!
    return Boolean(products.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING)
  })
  expect(productsBeforeLines).toBe(true)
  await page.getByRole('button', { name: 'Add manual line' }).click()
  await expect(page.locator('.invoice-line-grid-header span')).toHaveCount(5)
  await expect(page.locator('.invoice-line-grid-header')).not.toContainText('Remove')
  const firstLine = page.locator('.invoice-line-grid-row').first()
  const actionPosition = await firstLine.evaluate((row) => ({
    fieldBottom: row.querySelectorAll('.line-grid-cell').item(4).getBoundingClientRect().bottom,
    actionTop: row.querySelector('.line-grid-action')?.getBoundingClientRect().top ?? 0,
  }))
  expect(actionPosition.actionTop).toBeGreaterThan(actionPosition.fieldBottom)
  await expect(firstLine.getByRole('button', { name: 'Remove line 1' })).toBeVisible()

  for (const width of [1176, 682, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(page.getByLabel('Description *, line 1')).toBeVisible()
    await expect(page.getByLabel('Quantity *').first()).toBeVisible()
    await expect(page.getByLabel('Unit price (₹) *').first()).toBeVisible()
    const itemGrid = page.getByRole('region', { name: 'Invoice line items' })
    await expect(itemGrid).toBeVisible()
    if (width < 681) {
      await expect(page.locator('.invoice-line-grid-header')).toBeHidden()
      await expect(page.locator('.line-grid-scroll-hint')).toBeHidden()
    } else {
      await expect(page.locator('.invoice-line-grid-header')).toBeVisible()
    }
    const gridMetrics = await itemGrid.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      rowHeight: element.querySelector('.invoice-line-grid-row')?.getBoundingClientRect().height ?? 0,
      widths: [...element.querySelector('.invoice-line-grid-row')!.querySelectorAll('.line-grid-cell')].map((cell) => cell.getBoundingClientRect().width),
      gap: (() => {
        const cells = element.querySelectorAll('.invoice-line-grid-row .line-grid-cell')
        return cells[4].getBoundingClientRect().left - cells[3].getBoundingClientRect().right
      })(),
      taxCategoryFill: getComputedStyle(element.querySelector('.tax-control select')!).backgroundColor,
      taxRateFill: getComputedStyle(element.querySelector('.tax-rate-control')!).backgroundColor,
      discount: (() => { const rect = element.querySelector('.line-discount-cell')!.getBoundingClientRect(); return { top: rect.top, width: rect.width } })(),
      tax: (() => { const rect = element.querySelector('.line-tax-cell')!.getBoundingClientRect(); return { top: rect.top, width: rect.width } })(),
      discountParts: (() => { const select = element.querySelector('.discount-control select')!.getBoundingClientRect(); const value = element.querySelector('.discount-value')!.getBoundingClientRect(); return { selectTop: select.top, valueTop: value.top, selectWidth: select.width, valueWidth: value.width } })(),
      taxParts: (() => { const select = element.querySelector('.tax-control select')!.getBoundingClientRect(); const rate = element.querySelector('.tax-rate-control')!.getBoundingClientRect(); return { selectTop: select.top, rateTop: rate.top, selectWidth: select.width, rateWidth: rate.width } })(),
    }))
    if (width < 681) {
      expect(gridMetrics.rowHeight, `mobile line card should stay readable at ${width}px`).toBeGreaterThan(110)
      expect(gridMetrics.scrollWidth).toBeLessThanOrEqual(gridMetrics.clientWidth + 1)
      expect(gridMetrics.widths.every((cellWidth) => cellWidth > 0)).toBe(true)
      expect(Math.abs(gridMetrics.discountParts.selectTop - gridMetrics.discountParts.valueTop)).toBeLessThanOrEqual(2)
      expect(Math.abs(gridMetrics.taxParts.selectTop - gridMetrics.taxParts.rateTop)).toBeLessThanOrEqual(2)
      expect(gridMetrics.discountParts.selectWidth + gridMetrics.discountParts.valueWidth).toBeLessThanOrEqual(gridMetrics.discount.width + 2)
      expect(gridMetrics.taxParts.selectWidth + gridMetrics.taxParts.rateWidth).toBeLessThanOrEqual(gridMetrics.tax.width + 2)
      if (width < 371) expect(gridMetrics.tax.top).toBeGreaterThan(gridMetrics.discount.top)
      else {
        expect(Math.abs(gridMetrics.discount.top - gridMetrics.tax.top)).toBeLessThanOrEqual(2)
        expect(Math.abs(gridMetrics.discount.width - gridMetrics.tax.width)).toBeLessThanOrEqual(2)
      }
      await page.locator('.line-items-panel').screenshot({ path: testInfo.outputPath(`invoice-line-form-${width}.png`) })
    } else {
      expect(gridMetrics.rowHeight, `desktop line grid should stay compact at ${width}px`).toBeLessThan(110)
      expect(gridMetrics.widths[0]).toBeLessThanOrEqual(260)
      expect(gridMetrics.widths[1]).toBeLessThanOrEqual(66)
      expect(gridMetrics.widths[2]).toBeLessThanOrEqual(96)
      expect(gridMetrics.gap).toBeGreaterThanOrEqual(14)
    }
    expect(gridMetrics.taxRateFill).not.toBe(gridMetrics.taxCategoryFill)
    if (width < 681) expect(gridMetrics.scrollWidth).toBeLessThanOrEqual(gridMetrics.clientWidth + 1)
    else if (width < 700) expect(gridMetrics.scrollWidth).toBeGreaterThan(gridMetrics.clientWidth)
    if (width > 1100) expect(gridMetrics.scrollWidth).toBeLessThanOrEqual(gridMetrics.clientWidth)
    const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(hasHorizontalOverflow, `unexpected page overflow at ${width}px`).toBe(false)
  }
})

test('catalogue defaults and manual invoice lines coexist and remain snapshot-safe', async ({ page, browser }, testInfo) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Items', exact: true }).click()
  await page.getByRole('button', { name: 'Add catalogue item' }).click()
  await page.getByLabel('Item name *').fill('Notebook A5')
  await page.getByLabel('Item code (optional)').fill('NOTE-A5')
  await page.getByLabel('Default selling price (₹) *').fill('50.0000')
  await page.getByLabel('Tax category *').selectOption('taxable')
  await page.getByLabel('GST rate').fill('18.00')
  const createdItemResponse = page.waitForResponse((response) => response.url().endsWith('/api/items/') && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Save item' }).click()
  const savedItem = await (await createdItemResponse).json() as { id: string }
  await expect(page.getByText('Item saved to your catalogue.')).toBeVisible()

  await page.getByRole('link', { name: 'New invoice' }).click()
  await page.getByLabel('Customer name *').fill('Catalogue workflow customer')
  await page.getByLabel('Place of supply *').selectOption('27')
  await page.getByLabel('Description *, line 1').fill('Manual wrapping paper')
  await page.getByLabel('Unit price (₹) *, line 1').fill('25.0000')
  await page.getByLabel('Tax category, line 1').selectOption('non_gst')
  await page.getByRole('button', { name: 'Add one Notebook A5' }).click()
  await expect(page.getByLabel('Description *, line 1')).toHaveValue('Manual wrapping paper')
  await expect(page.getByLabel('Description *, line 2')).toHaveCount(0)
  await expect(page.getByLabel('Notebook A5 quantity')).toHaveText('1')
  await page.getByRole('button', { name: 'Add one Notebook A5' }).click()
  await expect(page.getByLabel('Notebook A5 quantity')).toHaveText('2')
  await page.getByRole('button', { name: 'Remove one Notebook A5' }).click()
  await expect(page.getByLabel('Notebook A5 quantity')).toHaveText('1')
  await page.getByLabel('Discount type for Notebook A5').selectOption('amount')
  await page.getByLabel('Discount value for Notebook A5').fill('5.00')
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    const picker = page.locator('.catalogue-quick-item').filter({ hasText: 'Notebook A5' }).first()
    await expect(picker).toBeVisible()
    const layout = await picker.evaluate((element) => {
      const card = element.getBoundingClientRect()
      const details = element.querySelector('.catalogue-quick-details')!.getBoundingClientRect()
      const controls = element.querySelector('.catalogue-quick-controls')!.getBoundingClientRect()
      const discount = element.querySelector('.catalogue-discount-control')!.getBoundingClientRect()
      const quantity = element.querySelector('.catalogue-quantity-control')!.getBoundingClientRect()
      const fields = element.querySelector('.catalogue-discount-fields')!.getBoundingClientRect()
      return {
        columns: getComputedStyle(element.parentElement!).gridTemplateColumns.split(' ').length,
        card: { left: card.left, right: card.right },
        details: { right: details.right, bottom: details.bottom },
        controls: { left: controls.left, top: controls.top },
        discount: { left: discount.left, right: discount.right },
        quantity: { left: quantity.left, right: quantity.right },
        fields: { left: fields.left, right: fields.right, bottom: fields.bottom },
        quantityTop: quantity.top,
      }
    })
    expect(layout.columns).toBe(1)
    expect(layout.discount.left).toBeGreaterThanOrEqual(layout.card.left)
    expect(layout.quantity.right).toBeLessThanOrEqual(layout.card.right)
    if (width < 681) {
      expect(layout.details.bottom).toBeLessThanOrEqual(layout.controls.top)
      expect(layout.fields.bottom).toBeLessThanOrEqual(layout.quantityTop)
    } else {
      expect(layout.details.right).toBeLessThanOrEqual(layout.controls.left)
      expect(layout.fields.right).toBeLessThanOrEqual(layout.quantity.left)
    }
    await picker.screenshot({ path: testInfo.outputPath(`catalogue-picker-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('button', { name: 'Preview totals' }).click()
  await expect(page.getByLabel('Server calculated totals').getByText('₹78.10')).toBeVisible()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Review & finalize' })).toBeEnabled()
  const savedDraftId = new URL(page.url()).searchParams.get('draft')!
  const savedDraft = await page.evaluate(async (draftId) => (await (await fetch(`/api/invoices/${draftId}/`, { credentials: 'include' })).json()) as { lines: Array<{ catalogue_item_id?: string; quantity: string }> }, savedDraftId)
  expect(savedDraft.lines.find((line) => line.catalogue_item_id === savedItem.id)?.quantity).toBe('1.000')
  await page.reload()
  await expect(page.getByLabel('Notebook A5 quantity')).toHaveText('1.000')
  await expect(page.getByLabel('Discount type for Notebook A5')).toHaveValue('amount')
  await expect(page.getByLabel('Discount value for Notebook A5')).toHaveValue('5.00')
  await expect(page.getByLabel('Description *, line 2')).toHaveCount(0)
  await page.getByRole('button', { name: 'Review & finalize' }).click()
  await page.getByRole('button', { name: 'Confirm finalization' }).click()
  await expect(page.getByRole('heading', { name: /VD\/\d{4}-\d{2}\/\d{6}/ })).toBeVisible()
  const invoiceUrl = new URL(page.url())
  const invoiceId = invoiceUrl.pathname.split('/').filter(Boolean).at(-1)!

  await page.getByRole('link', { name: 'Items', exact: true }).click()
  await page.getByRole('button', { name: 'Edit' }).click()
  const price = page.getByLabel('Default selling price (₹) *')
  await price.fill('60.0000')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('status')).toContainText('Existing invoices are unchanged.')
  const foreignStatus = await page.evaluate(async ({ itemId }) => {
    const response = await fetch(`/api/items/${itemId}/`, { credentials: 'include' })
    return response.status
  }, { itemId: savedItem.id })

  await page.goto(`/invoices/${invoiceId}`)
  await expect(page.getByRole('cell', { name: 'Notebook A5' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Manual wrapping paper' })).toBeVisible()
  await expect(
    page.getByRole('region', { name: 'Server calculated totals' }).getByText('₹78.10', { exact: true }),
  ).toBeVisible()
  const printTotals = page.locator('#printable-invoice .print-totals')
  await expect(printTotals).not.toContainText('Taxable value')
  await expect(printTotals.locator('dt').filter({ hasText: 'Discount' })).toHaveCount(1)
  await expect(printTotals.locator('div').filter({ has: page.getByText('Discount', { exact: true }) })).toContainText('₹5.00')

  const outsiderContext = await browser.newContext()
  const outsiderPage = await outsiderContext.newPage()
  await signIn(outsiderPage, outsider)
  const otherOwnerStatus = await outsiderPage.evaluate(async ({ itemId }) => {
    const response = await fetch(`/api/items/${itemId}/`, { credentials: 'include' })
    return response.status
  }, { itemId: savedItem.id })
  expect(otherOwnerStatus).toBe(404)
  await outsiderContext.close()
  expect(foreignStatus).toBe(200)
})

test('primary app screens keep their actions inside the viewport at responsive widths', async ({ page }) => {
  await signIn(page)
  const accountName = page.locator('.account-menu > summary')
  await expect(accountName).toBeVisible()
  await expect(accountName).toHaveText('My Account')
  await accountName.click()
  await expect(page.locator('.account-menu-username')).toHaveText(owner.username)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await accountName.click()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden()
  await page.getByRole('link', { name: 'New invoice' }).click()
  await page.getByLabel('Customer name *').fill('Responsive test customer')
  await page.getByLabel('Place of supply *').selectOption('29')
  await page.getByLabel('Description *').fill('Responsive test item')
  await page.getByLabel('Unit price (₹) *').fill('100.00')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Review & finalize' })).toBeEnabled()
  await page.getByRole('button', { name: 'Review & finalize' }).click()
  await page.getByRole('button', { name: 'Confirm finalization' }).click()
  await expect(page.getByRole('heading', { name: /VD\/\d{4}-\d{2}\/\d{6}/ })).toBeVisible()
  const invoiceDetailsUrl = page.url()
  const screens = [
    { link: 'Dashboard', heading: 'Dashboard' },
    { link: 'Invoice history', heading: 'Invoice history' },
    { link: 'Items', heading: 'Items' },
    { link: 'Customers', heading: 'Customers' },
    { link: 'Shop settings', heading: 'Shop settings' },
    { link: 'New invoice', heading: 'Create invoice' },
  ]
  async function assertViewport(screenName: string, width: number) {
    await expect.poll(
      () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      { message: `horizontal overflow on ${screenName} at ${width}px`, intervals: [50, 100, 200], timeout: 2_000 },
    ).toBe(true)
    const layout = await page.evaluate(() => {
      const isInScroller = (element: Element) => Boolean(element.closest('.line-grid-scroll, .invoice-table-scroll'))
      const overflowingActions = [...document.querySelectorAll('main button, main a.button')]
        .filter((element) => {
          if (isInScroller(element)) return false
          const rect = element.getBoundingClientRect()
          return rect.width > 0 && (rect.left < -1 || rect.right > window.innerWidth + 1)
        }).length
      return {
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        bodyWidth: document.body.scrollWidth,
        layoutNodes: ['html', 'body', '#root', '.app-shell', '.sidebar', '.workspace-nav', '.workspace-body', '.topbar', '.workspace-canvas', '.content-wrap', '.history-toolbar', '.invoice-table-scroll', '.invoice-table']
          .map((selector) => document.querySelector(selector))
          .filter((element): element is Element => Boolean(element))
          .map((element) => ({ selector: element.matches('html, body, #root') ? element.tagName.toLowerCase() : String(element.className), rect: { left: Math.round(element.getBoundingClientRect().left), right: Math.round(element.getBoundingClientRect().right), width: Math.round(element.getBoundingClientRect().width) }, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, overflowX: getComputedStyle(element).overflowX })),
        overflowingActions,
        accountMenuInside: (() => { const rect = document.querySelector('.account-menu')?.getBoundingClientRect(); return Boolean(rect && rect.left >= -1 && rect.right <= window.innerWidth + 1) })(),
        accountMenuInBrandRow: (() => { const account = document.querySelector('.account-menu')?.getBoundingClientRect(); const brand = document.querySelector('.brand-lockup')?.getBoundingClientRect(); return Boolean(account && brand && Math.abs((account.top + account.bottom) / 2 - (brand.top + brand.bottom) / 2) <= 5) })(),
        activeNavMarkerDisplay: getComputedStyle(document.querySelector('.nav-link-marker')!).display,
        tabletNavSingleRow: (() => { const links = [...document.querySelectorAll('.workspace-nav .nav-link')].map((element) => element.getBoundingClientRect()); return links.length > 0 && Math.max(...links.map((rect) => rect.top)) - Math.min(...links.map((rect) => rect.top)) < 2 })(),
        internalOverflow: [...document.querySelectorAll('body *')]
          .filter((element) => element.scrollWidth > element.clientWidth + 1)
          .slice(-12)
          .map((element) => ({ tag: element.tagName, className: String(element.className), clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, overflowX: getComputedStyle(element).overflowX })),
        overflowElements: [...document.querySelectorAll('body *')]
          .filter((element) => {
            const rect = element.getBoundingClientRect()
            return rect.width > 0 && (rect.left < -1 || rect.right > window.innerWidth + 1 || rect.width > window.innerWidth + 1) && !isInScroller(element)
          })
          .slice(-8)
          .map((element) => ({ tag: element.tagName, className: String(element.className), left: Math.round(element.getBoundingClientRect().left), right: Math.round(element.getBoundingClientRect().right), width: Math.round(element.getBoundingClientRect().width) })),
      }
    })
    expect(layout.pageOverflow, `page overflow on ${screenName} at ${width}px: ${JSON.stringify({ documentWidth: layout.documentWidth, viewportWidth: layout.viewportWidth, bodyWidth: layout.bodyWidth, layoutNodes: layout.layoutNodes, overflowElements: layout.overflowElements, internalOverflow: layout.internalOverflow })}`).toBe(false)
    expect(layout.overflowingActions, `page action shifted offscreen on ${screenName} at ${width}px`).toBe(0)
    expect(layout.accountMenuInside, `account name should stay in the viewport on ${screenName} at ${width}px`).toBe(true)
    if (width <= 860) {
      expect(layout.accountMenuInBrandRow, `My Account should share the brand row on ${screenName} at ${width}px`).toBe(true)
      expect(layout.activeNavMarkerDisplay, `active navigation indicator should remain on mobile/tablet at ${width}px`).not.toBe('none')
    } else {
      expect(layout.activeNavMarkerDisplay, `active underline should be hidden on desktop at ${width}px`).toBe('none')
    }
    if (width > 680 && width <= 860) {
      expect(layout.tabletNavSingleRow, `tablet navigation should stay in one row on ${screenName} at ${width}px`).toBe(true)
    }
    if (width <= 680) {
      const mobileNavigation = await page.locator('.workspace-nav').evaluate((element) => {
        const links = [...element.querySelectorAll('.nav-link')]
        const bounds = links.map((link) => link.getBoundingClientRect())
        const nav = element.getBoundingClientRect()
        return {
          count: links.length,
          allInOneRow: Math.max(...bounds.map((rect) => rect.top)) - Math.min(...bounds.map((rect) => rect.top)) < 2,
          allTouchSized: bounds.every((rect) => rect.height >= 44),
          insideViewport: bounds.every((rect) => rect.left >= 0 && rect.right <= window.innerWidth),
          anchoredToBottom: nav.bottom >= window.innerHeight - 1,
        }
      })
      expect(mobileNavigation, `mobile navigation layout on ${screenName} at ${width}px`).toEqual({
        count: 6, allInOneRow: true, allTouchSized: true, insideViewport: true, anchoredToBottom: true,
      })
      if (screenName === 'Create invoice' && width <= 860) {
        const invoiceFlow = await page.evaluate(() => {
          const editor = document.querySelector('#invoice-editor')
          const summary = document.querySelector('.invoice-summary-column')
          const lineGrid = document.querySelector('.line-grid-scroll')
          const line = document.querySelector('.invoice-line-grid-row')
          const lineRect = line?.getBoundingClientRect()
          return Boolean(editor && summary && lineGrid && lineRect && summary.getBoundingClientRect().top >= editor.getBoundingClientRect().bottom - 1 && lineRect.left >= 0 && lineRect.right <= window.innerWidth && lineGrid.scrollWidth <= lineGrid.clientWidth + 1)
        })
        expect(invoiceFlow, `invoice fields should fit as cards and actions follow the editor at ${width}px`).toBe(true)
        await expect(page.locator('.line-grid-scroll-hint')).toBeHidden()
        const accountTop = await page.locator('.account-menu').evaluate((element) => element.getBoundingClientRect().top)
        const brandTop = await page.locator('.brand-lockup').evaluate((element) => element.getBoundingClientRect().top)
        await page.evaluate(() => window.scrollTo(0, Math.min(420, document.documentElement.scrollHeight)))
        const accountTopAfterScroll = await page.locator('.account-menu').evaluate((element) => element.getBoundingClientRect().top)
        const brandTopAfterScroll = await page.locator('.brand-lockup').evaluate((element) => element.getBoundingClientRect().top)
        expect(Math.abs(accountTopAfterScroll - accountTop), `My Account should remain fixed while scrolling at ${width}px`).toBeLessThanOrEqual(1)
        expect(Math.abs(brandTopAfterScroll - brandTop), `VyaparDesk brand should remain visible while scrolling at ${width}px`).toBeLessThanOrEqual(1)
        await page.evaluate(() => window.scrollTo(0, 0))
      }
    }
  }

  for (const width of [320, 390, 682, 768, 823, 860, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    for (const screen of screens) {
      await page.getByRole('link', { name: screen.link, exact: true }).click()
      await expect(page.getByRole('heading', { level: 1, name: screen.heading })).toBeVisible()
      await expect(page.locator('.nav-link.is-active')).toHaveCount(1)
      await expect(page.locator('.nav-link.is-active')).toHaveAttribute('aria-current', 'page')
      await expect(page.locator('.nav-link.is-active .nav-link-marker')).toHaveCount(1)
      await assertViewport(screen.heading, width)
    }
    await page.goto(invoiceDetailsUrl)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('.nav-link.is-active .nav-link-marker')).toHaveCount(1)
    await assertViewport('Invoice details', width)
  }

  await page.locator('.account-menu > summary').click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible()
  for (const width of [320, 390, 682, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const loginLayout = await page.evaluate(() => ({
      noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      formInside: (() => { const rect = document.querySelector('.login-panel')?.getBoundingClientRect(); return Boolean(rect && rect.left >= -1 && rect.right <= window.innerWidth + 1) })(),
    }))
    expect(loginLayout.noOverflow, `login page should not overflow at ${width}px`).toBe(true)
    expect(loginLayout.formInside, `login form should stay visible at ${width}px`).toBe(true)
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  }
})
