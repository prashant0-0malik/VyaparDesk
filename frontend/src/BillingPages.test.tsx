import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from './App'
import { AuthProvider } from './auth'

const user = { id: 1, username: 'owner', email: '', first_name: '', last_name: '' }
const invoiceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const now = new Date()
const input = { invoice_date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, pricing_mode: 'tax_exclusive', customer_name: 'Customer', customer_address: '', customer_phone: '', customer_gstin: '', lines: [{ description: 'Tea', quantity: '1.000', unit_price: '100.00', discount_type: 'none', discount_value: '0.00', tax_category: 'taxable', tax_rate: '18.00' }] }
const saved = { ...input, id: invoiceId, status: 'draft', invoice_number: null, customer: { name: 'Customer', address: '', phone: '', gstin: '' }, totals: { subtotal: '100.00', discount_total: '0.00', taxable_total: '100.00', cgst_total: '9.00', sgst_total: '9.00', utgst_total: '0.00', igst_total: '0.00', tax_total: '18.00', grand_total: '118.00' }, lines: [{ ...input.lines[0], line_total: '118.00' }], tax_breakdown: [] }
const paymentSummary = { invoice_id: invoiceId, grand_total: '118.00', paid_total: '0.00', balance_due: '118.00', payment_status: 'unpaid', payments: [] }
function response(body: unknown, status = 200): Response { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) } as Response }
function renderAt(path: string) { return render(<MemoryRouter initialEntries={[path]}><AuthProvider><AppRoutes /></AuthProvider></MemoryRouter>) }
function csrf() { document.cookie = 'csrftoken=test-token; path=/' }

describe('Phase 4 billing workflow', () => {
  beforeEach(() => csrf())

  it('shows a history load failure without claiming that there are no invoices', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => String(url).endsWith('/auth/me/') ? response(user) : response({ detail: 'History temporarily unavailable.' }, 503)))
    renderAt('/invoices')
    expect(await screen.findByRole('alert')).toHaveTextContent('History temporarily unavailable.')
    expect(screen.queryByText('No invoices yet')).not.toBeInTheDocument()
  })

  it('dismisses customer search on outside click, tabbing away and Escape, and distinguishes failure from empty results', async () => {
    const actor = userEvent.setup()
    let failing = false
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.includes('/customers/?')) return failing ? response({ detail: 'Unavailable' }, 503) : response({ count: 0, results: [] })
      if (target.includes('/items/?')) return response({ count: 0, results: [] })
      if (target.endsWith('/shop/settings/')) return response({ shop: { is_gst_registered: true } })
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/billing')
    const search = await screen.findByLabelText('Search saved customers')
    await actor.click(search)
    expect(await screen.findByText(/No saved customers yet/)).toBeInTheDocument()
    await actor.click(screen.getByLabelText('Customer name *'))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await actor.click(search)
    await actor.keyboard('{Escape}')
    expect(search).toHaveFocus()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await actor.click(screen.getByLabelText('Customer name *'))
    await actor.click(search)
    await actor.tab()
    await actor.tab()
    await actor.tab()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    failing = true
    await actor.click(search)
    expect(await screen.findByText(/Could not load customers/)).toBeInTheDocument()
    expect(screen.queryByText(/No saved customers yet/)).not.toBeInTheDocument()
  })

  it('searches saved customers and copies their details onto the invoice payload', async () => {
    const actor = userEvent.setup()
    const customer = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Asha Traders', phone: '9876543210', email: 'asha@example.test', address: '12 Market Road', city: 'Jaipur', state: 'Rajasthan', place_of_supply: '08', pin_code: '302001', gstin: '08AABCU9603R1ZM' }
    let previewBody: Record<string, unknown> | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.includes('/customers/?')) return response({ count: 1, next_offset: null, results: [customer] })
      if (target.endsWith('/invoices/preview/')) { previewBody = JSON.parse(String(init?.body)); return response(saved) }
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/billing')
    await actor.type(await screen.findByLabelText('Search saved customers'), 'Asha')
    await actor.click(await screen.findByRole('option', { name: /Asha Traders/ }))
    expect(screen.getByLabelText('Customer name *')).toHaveValue('Asha Traders')
    expect(screen.getByLabelText('Customer address')).toHaveValue('12 Market Road')
    expect(screen.getByLabelText('Customer email')).toHaveValue('asha@example.test')
    expect(screen.getByLabelText('Place of supply *')).toHaveValue('08')
    expect(screen.getByLabelText('State')).toHaveValue('Rajasthan')
    await actor.type(screen.getByLabelText('Description *, line 1'), 'Tea')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 1'), '100.00')
    await actor.selectOptions(screen.getByLabelText('Place of supply *'), '27')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    await waitFor(() => expect(previewBody).toBeDefined())
    expect(previewBody).toEqual(expect.objectContaining({ customer_id: customer.id, customer_name: customer.name, customer_gstin: customer.gstin, customer_pin_code: customer.pin_code }))
  })

  it('can add a customer from invoice creation, then change the saved customer while retaining editable invoice details', async () => {
    const actor = userEvent.setup()
    const customer = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Walk-in saved', phone: '', email: '', address: '', city: '', state: '', place_of_supply: '29', pin_code: '', gstin: '' }
    let customerWrite: Record<string, unknown> | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.includes('/customers/?')) return response({ count: 0, next_offset: null, results: [] })
      if (target.endsWith('/customers/') && init?.method === 'POST') { customerWrite = JSON.parse(String(init.body)); return response(customer, 201) }
      if (target.endsWith('/invoices/preview/')) return response(saved)
      throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${target}`)
    }))
    renderAt('/billing')
    await actor.type(await screen.findByLabelText('Search saved customers'), 'Walk-in saved')
    await actor.click(await screen.findByRole('button', { name: '+ Add new customer' }))
    expect(screen.getByLabelText('Full name *')).toHaveValue('Walk-in saved')
    await actor.type(screen.getByLabelText('Phone'), '9876543210')
    await actor.selectOptions(screen.getByLabelText('Default place of supply'), '29')
    await actor.click(screen.getByRole('button', { name: 'Save and select' }))
    expect(await screen.findByLabelText('Customer name *')).toHaveValue('Walk-in saved')
    expect(customerWrite).toEqual(expect.objectContaining({ name: 'Walk-in saved', phone: '9876543210', place_of_supply: '29' }))
    expect(screen.getByLabelText('Place of supply *')).toHaveValue('29')
    expect(screen.getByRole('status')).toHaveTextContent('Saved customer details are copied here. Edits below apply to this invoice only.')
    await actor.clear(screen.getByLabelText('Customer name *'))
    await actor.type(screen.getByLabelText('Customer name *'), 'Invoice-only name')
    await actor.click(screen.getByRole('button', { name: 'Change customer' }))
    expect(screen.getByLabelText('Customer name *')).toHaveValue('Invoice-only name')
    expect(screen.getByLabelText('Search saved customers')).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Use manual details' })).not.toBeInTheDocument()
    await actor.type(screen.getByLabelText('Description *, line 1'), 'Tea')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 1'), '100.00')
    await actor.selectOptions(screen.getByLabelText('Place of supply *'), '27')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
  })

  it('saves a draft, previews server totals, confirms once, and finalizes with an idempotency key', async () => {
    const actor = userEvent.setup()
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url); calls.push({ url: target, init })
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.endsWith('/invoices/preview/')) return response(saved)
      if (target.endsWith('/invoices/') && init?.method === 'POST') return response(saved, 201)
      if (target.endsWith(`/invoices/${invoiceId}/`) && init?.method === 'PUT') return response(saved)
      if (target.endsWith(`/invoices/${invoiceId}/finalize/`)) return response({ ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001' })
      if (target.endsWith(`/invoices/${invoiceId}/payments/`)) return response(paymentSummary)
      if (target.endsWith(`/invoices/${invoiceId}/`)) return response({ ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', finalized_snapshot: { ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', shop: { shop_name: 'Test Shop', address: '', phone: '', email: '', is_gst_registered: true, gstin: '27AAPFU0939F1ZV' } } })
      throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${target}`)
    }))
    renderAt('/billing')
    expect(await screen.findByLabelText('Place of supply *')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Invoice line items' })).toBeInTheDocument()
    const firstLine = screen.getByRole('group', { name: 'Line 1' })
    expect(firstLine).toBeInTheDocument()
    expect(within(firstLine).getByText('Qty')).toBeInTheDocument()
    expect(within(firstLine).getByText('Rate (₹)')).toBeInTheDocument()
    expect(within(firstLine).getByText('Discount')).toBeInTheDocument()
    expect(within(firstLine).getByRole('textbox', { name: 'Quantity *, line 1' })).toHaveAttribute('name', 'lines.0.quantity')
    expect(screen.queryByLabelText('Pricing mode')).not.toBeInTheDocument()
    await actor.type(await screen.findByLabelText('Customer name *'), 'Customer')
    expect(await screen.findByLabelText('Place of supply *')).toBeInTheDocument()
    await actor.type(screen.getByLabelText('Description *, line 1'), 'Tea')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 1'), '100.00')
    await actor.selectOptions(screen.getByLabelText('Place of supply *'), '27')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    const previewRequest = (fetch as ReturnType<typeof vi.fn>).mock.calls.find(([url]) => String(url).endsWith('/invoices/preview/'))
    expect(JSON.parse(String(previewRequest?.[1]?.body)).place_of_supply).toBe('27')
    expect(JSON.parse(String(previewRequest?.[1]?.body)).pricing_mode).toBe('tax_exclusive')
    expect(await screen.findAllByText('₹118.00')).not.toHaveLength(0)
    await actor.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/invoices/') && call.init?.method === 'POST')).toBe(true))
    await actor.click(await screen.findByRole('button', { name: 'Review & finalize' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await actor.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm finalization' }))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/finalize/'))).toBe(true))
    const finalizeCall = calls.find((call) => call.url.endsWith('/finalize/'))
    expect(new Headers(finalizeCall?.init?.headers).get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
    expect(calls.filter((call) => call.url.endsWith('/finalize/'))).toHaveLength(1)
    expect((await screen.findAllByText('VD/2026-27/000001')).length).toBeGreaterThan(0)
  })

  it('shows backend validation errors without fabricating totals', async () => {
    const actor = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.includes('/items/?')) return response({ count: 0, next_offset: null, results: [] })
      if (target.endsWith('/invoices/preview/')) return response({ lines: ['Unit price must be a decimal string.'] }, 400)
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/billing')
    await actor.type(await screen.findByLabelText('Customer name *'), 'Customer')
    await actor.type(screen.getByLabelText('Description *, line 1'), 'Tea')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 1'), 'nope')
    await actor.selectOptions(screen.getByLabelText('Place of supply *'), '27')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('lines[1]: Unit price must be a decimal string.')
    expect(screen.queryByLabelText('Server calculated totals')).not.toBeInTheDocument()
  })

  it('submits fixed discounts using the backend amount type', async () => {
    const actor = userEvent.setup()
    let previewBody: { lines: Array<{ discount_type: string; discount_value: string }> } | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.endsWith('/invoices/preview/')) {
        previewBody = JSON.parse(String(init?.body))
        return response(saved)
      }
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/billing')
    await actor.type(await screen.findByLabelText('Customer name *'), 'Customer')
    await actor.type(screen.getByLabelText('Description *, line 1'), 'Tea')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 1'), '100.00')
    await actor.selectOptions(screen.getByLabelText('Place of supply *'), '27')
    await actor.selectOptions(screen.getByLabelText('Discount'), 'amount')
    await actor.clear(screen.getByLabelText('Discount value'))
    await actor.type(screen.getByLabelText('Discount value'), '10.00')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    await waitFor(() => expect(previewBody?.lines[0]).toEqual(expect.objectContaining({ discount_type: 'amount', discount_value: '10.00' })))
  })

  it('keeps catalogue products out of manual rows while submitting mixed invoice lines', async () => {
    const actor = userEvent.setup()
    let invoiceBody: Record<string, unknown> | undefined
    const catalogItem = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Notebook A5', sku: 'NOTE-A5', unit_price: '50.0000', tax_category: 'taxable', tax_rate: '18.00', is_active: true }
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.includes('/items/?')) return response({ count: 1, next_offset: null, results: [catalogItem] })
      if (target.endsWith('/invoices/preview/')) {
        invoiceBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return response(saved)
      }
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/billing')
    await actor.type(await screen.findByLabelText('Customer name *'), 'Customer')
    await actor.selectOptions(screen.getByLabelText('Place of supply *'), '27')
    await actor.click(await screen.findByRole('button', { name: 'Add one Notebook A5' }))
    expect(screen.queryByLabelText('Description *, line 1')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Notebook A5 quantity')).toHaveTextContent('1')
    await actor.click(screen.getByRole('button', { name: 'Add one Notebook A5' }))
    expect(screen.getByLabelText('Notebook A5 quantity')).toHaveTextContent('2')
    await actor.click(screen.getByRole('button', { name: 'Remove one Notebook A5' }))
    expect(screen.getByLabelText('Notebook A5 quantity')).toHaveTextContent('1')
    await actor.selectOptions(screen.getByLabelText('Discount type for Notebook A5'), 'amount')
    await actor.clear(screen.getByLabelText('Discount value for Notebook A5'))
    await actor.type(screen.getByLabelText('Discount value for Notebook A5'), '5.00')
    await actor.click(screen.getByRole('button', { name: 'Add manual line' }))
    await actor.type(screen.getByLabelText('Description *, line 2'), 'Manual marker')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 2'), '25.00')
    expect(screen.getByText('Manual item')).toBeInTheDocument()
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    await waitFor(() => expect(invoiceBody).toBeDefined())
    expect(invoiceBody?.lines).toEqual([
      expect.objectContaining({ catalogue_item_id: catalogItem.id, description: 'Notebook A5', unit_price: '50.0000', tax_category: 'taxable', tax_rate: '18.00', discount_type: 'amount', discount_value: '5.00' }),
      expect.objectContaining({ description: 'Manual marker', unit_price: '25.00' }),
    ])
  })

  it('requires an explicit place of supply even when a customer GSTIN is present', async () => {
    const actor = userEvent.setup()
    let previewBody: Record<string, unknown> | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.endsWith('/invoices/preview/')) {
        previewBody = JSON.parse(String(init?.body))
        return response(saved)
      }
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/billing')
    await actor.type(await screen.findByLabelText('Customer name *'), 'Customer')
    await actor.type(screen.getByLabelText('Customer GSTIN'), '29AAPFU0939F1ZV')
    expect(await screen.findByLabelText('Place of supply *')).toBeInTheDocument()
    expect(screen.queryByLabelText('Pricing mode')).not.toBeInTheDocument()
    await actor.type(screen.getByLabelText('Description *, line 1'), 'Tea')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 1'), '100.00')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    expect(previewBody).toBeUndefined()
    await actor.selectOptions(screen.getByLabelText('Place of supply *'), '29')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    await waitFor(() => expect(previewBody).toBeDefined())
    expect(previewBody?.place_of_supply).toBe('29')
    expect(previewBody?.pricing_mode).toBe('tax_exclusive')
  })

  it('filters invoice history and exposes finalized detail as read-only', async () => {
    const actor = userEvent.setup()
    const discountedLine = { ...saved.lines[0], tax_category: 'non_gst', discount_type: 'percent', discount_value: '10.00', discount_amount: '10.00' }
    const breakdown = [{ tax_category: 'non_gst', tax_rate: '0.00', taxable_value: '90.00', cgst_amount: '0.00', sgst_amount: '0.00', utgst_amount: '0.00', igst_amount: '0.00' }]
    const customer = { ...saved.customer, address: '42 Market Road', phone: '9876543210' }
    const finalized = { ...saved, customer, lines: [discountedLine], tax_breakdown: breakdown, status: 'finalized', invoice_number: 'VD/2026-27/000001', finalized_snapshot: { ...saved, customer, lines: [discountedLine], tax_breakdown: breakdown, status: 'finalized', invoice_number: 'VD/2026-27/000001', shop: { shop_name: 'Test Shop', address: '', phone: '', email: '', is_gst_registered: true, gstin: '27AAPFU0939F1ZV' } } }
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/invoices/')) return response([finalized])
      if (target.endsWith('/invoices/?status=finalized')) return response([finalized])
      if (target.endsWith(`/invoices/${invoiceId}/payments/`)) return response(paymentSummary)
      if (target.endsWith(`/invoices/${invoiceId}/`)) return response(finalized)
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/invoices')
    expect(await screen.findByText('VD/2026-27/000001')).toBeInTheDocument()
    await actor.type(screen.getByLabelText('Search by number or customer'), 'missing')
    expect(await screen.findByRole('heading', { name: 'No invoices found' })).toBeInTheDocument()
    await actor.clear(screen.getByLabelText('Search by number or customer'))
    await actor.click(await screen.findByRole('link', { name: /VD\/2026-27\/000001/ }))
    expect(await screen.findByText('finalized', { selector: 'span' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Edit draft' })).not.toBeInTheDocument()
    expect(screen.getAllByText('₹118.00').length).toBeGreaterThan(0)
    expect(screen.getByRole('columnheader', { name: 'Discount' })).toBeInTheDocument()
    expect(screen.getByText('₹10.00')).toBeInTheDocument()
    expect(screen.queryByText('10% (₹10.00)')).not.toBeInTheDocument()
    expect(screen.getByText('Address:', { selector: 'strong' }).parentElement).toHaveTextContent('42 Market Road')
    expect(screen.getByText('Phone:', { selector: 'strong' }).parentElement).toHaveTextContent('9876543210')
    expect(screen.queryByText(/Place of supply/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Tax breakdown' })).not.toBeInTheDocument()
  })

  it('prints invoice number, interstate place-of-supply name/code, and GST rate identically in every paper layout', async () => {
    const interstateLine = { ...saved.lines[0], tax_category: 'taxable', tax_rate: '18.00', taxable_value: '100.00' }
    const snapshot = {
      ...saved,
      status: 'finalized',
      invoice_number: 'VD/2026-27/000001',
      place_of_supply: '29',
      lines: [interstateLine],
      finalized_snapshot: {
        ...saved,
        status: 'finalized',
        invoice_number: 'VD/2026-27/000001',
        place_of_supply: '29',
        lines: [interstateLine],
        shop: { shop_name: 'Test Shop', address: '1 Seller Road', phone: '', email: '', is_gst_registered: true, gstin: '27AAPFU0939F1ZV' },
      },
    }
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith(`/invoices/${invoiceId}/payments/`)) return response(paymentSummary)
      if (target.endsWith(`/invoices/${invoiceId}/`)) return response(snapshot)
      throw new Error(`Unexpected request ${target}`)
    }))
    const actor = userEvent.setup()
    renderAt(`/invoices/${invoiceId}`)
    expect(await screen.findByText('VD/2026-27/000001', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('Place of supply:', { selector: 'strong' }).parentElement).toHaveTextContent('Karnataka (29)')
    expect(screen.getByText('GST rate: 18.00%')).toBeInTheDocument()
    const layout = screen.getByLabelText('Print layout')
    for (const [option, className] of [['A4', 'paper-A4'], ['80mm', 'paper-80'], ['58mm', 'paper-58']]) {
      await actor.selectOptions(layout, option)
      expect(document.querySelector('#printable-invoice')).toHaveClass(className)
      expect(document.querySelector('#printable-invoice')).toHaveTextContent('Place of supply: Karnataka (29)')
      expect(document.querySelector('#printable-invoice')).toHaveTextContent('VD/2026-27/000001')
      expect(document.querySelector('#printable-invoice')).toHaveTextContent('GST rate: 18.00%')
    }
  })

  it('keeps snapshot printing available when payment status cannot be loaded', async () => {
    const finalized = { ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', finalized_snapshot: { ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', shop: { shop_name: 'Test Shop', address: '', phone: '', email: '', is_gst_registered: true, gstin: '27AAPFU0939F1ZV' } } }
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith(`/invoices/${invoiceId}/payments/`)) return response({ detail: 'Temporarily unavailable.' }, 503)
      if (target.endsWith(`/invoices/${invoiceId}/`)) return response(finalized)
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt(`/invoices/${invoiceId}`)
    const printButton = await screen.findByRole('button', { name: 'Print invoice' })
    expect(printButton).toBeEnabled()
    expect(await screen.findByText('Payment status unavailable.')).toBeInTheDocument()
  })

  it('requires a cancellation reason and sends cancellation without refund behavior', async () => {
    const actor = userEvent.setup()
    const finalized = { ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', finalized_snapshot: { ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', shop: { shop_name: 'Test Shop', address: '', phone: '', email: '', is_gst_registered: true, gstin: '27AAPFU0939F1ZV' } } }
    const cancelled = { ...finalized, status: 'cancelled', cancellation: { reason: 'Duplicate entry', replacement_invoice: null } }
    let cancelBody: unknown
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.endsWith(`/invoices/${invoiceId}/payments/`)) return response(paymentSummary)
      if (target.endsWith('/invoices/?status=finalized')) return response([finalized])
      if (target.endsWith(`/invoices/${invoiceId}/cancel/`)) { cancelBody = JSON.parse(String(init?.body)); return response(cancelled) }
      if (target.endsWith(`/invoices/${invoiceId}/`)) return response(finalized)
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt(`/invoices/${invoiceId}`)
    await actor.click(await screen.findByRole('button', { name: 'Cancel invoice' }))
    const submit = await screen.findByRole('button', { name: 'Confirm cancellation' })
    expect(screen.getByLabelText('Reason *')).toBeRequired()
    await actor.click(submit)
    expect(cancelBody).toBeUndefined()
    await actor.type(screen.getByLabelText('Reason *'), 'Duplicate entry')
    await actor.click(submit)
    expect(await screen.findByText(/Cancelled: Duplicate entry/)).toBeInTheDocument()
    expect(cancelBody).toEqual({ reason: 'Duplicate entry' })
  })
})

describe('Quick billing POS workflow', () => {
  beforeEach(() => csrf())

  it('searches catalogue items, adds a manual line alongside them, and submits both to server preview', async () => {
    const actor = userEvent.setup()
    const product = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Notebook', sku: 'NB-1', unit_price: '50.00', tax_category: 'non_gst', tax_rate: '0.00', is_active: true }
    let previewBody: Record<string, unknown> | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.includes('/items/?')) return response({ count: 1, next_offset: null, results: [product] })
      if (target.endsWith('/invoices/preview/')) { previewBody = JSON.parse(String(init?.body)); return response(saved) }
      throw new Error(`Unexpected request ${target}`)
    }))
    renderAt('/quick-billing')
    await actor.type(await screen.findByLabelText('Search products'), 'Notebook')
    await actor.click(await screen.findByRole('button', { name: 'Add Notebook to sale' }))
    expect(screen.getByRole('heading', { name: 'Cart 1' })).toBeInTheDocument()
    expect(screen.getAllByText('Notebook')).toHaveLength(2)
    await actor.clear(screen.getByLabelText('Quantity for Notebook'))
    await actor.type(screen.getByLabelText('Quantity for Notebook'), '2')
    await actor.clear(screen.getByLabelText('Rate for Notebook'))
    await actor.type(screen.getByLabelText('Rate for Notebook'), '45.00')
    await actor.selectOptions(screen.getByLabelText('Discount type for Notebook'), 'percent')
    await actor.clear(screen.getByLabelText('Discount value for Notebook'))
    await actor.type(screen.getByLabelText('Discount value for Notebook'), '10')
    await actor.click(screen.getByRole('button', { name: 'Add one-off item' }))
    await actor.type(screen.getByLabelText('Description *, line 2'), 'Gift wrap')
    await actor.type(screen.getByLabelText('Unit price (₹) *, line 2'), '10.00')
    await actor.selectOptions(screen.getByLabelText('Tax category, line 2'), 'non_gst')
    await actor.type(screen.getByLabelText('Customer name *'), 'Walk-in customer')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    await waitFor(() => expect(previewBody).toBeDefined())
    const submittedLines = previewBody?.lines as Array<Record<string, unknown>>
    expect(submittedLines).toHaveLength(2)
    expect(submittedLines[0]).toEqual(expect.objectContaining({ description: 'Notebook', quantity: '2', unit_price: '45.00', discount_type: 'percent', discount_value: '10', catalogue_item_id: product.id, catalogue_price_override: true }))
    expect(submittedLines[1]).toEqual(expect.objectContaining({ description: 'Gift wrap' }))
    expect(submittedLines[1]).not.toHaveProperty('catalogue_item_id')
    expect(await screen.findAllByText('₹118.00')).not.toHaveLength(0)
  })

  it('reviews, finalizes once, and records an optional partial payment through existing APIs', async () => {
    const actor = userEvent.setup()
    const product = { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Notebook', sku: '', unit_price: '50.00', tax_category: 'non_gst', tax_rate: '0.00', is_active: true }
    const finalized = { ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', finalized_snapshot: { ...saved, status: 'finalized', invoice_number: 'VD/2026-27/000001', shop: { shop_name: 'Test Shop', address: '', phone: '', email: '', is_gst_registered: false, gstin: '' } } }
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url); calls.push({ url: target, init })
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.includes('/items/?')) return response({ count: 1, next_offset: null, results: [product] })
      if (target.endsWith('/invoices/preview/')) return response(saved)
      if (target.endsWith('/invoices/') && init?.method === 'POST') return response(saved, 201)
      if (target.endsWith(`/invoices/${invoiceId}/`) && init?.method === 'PUT') return response(saved)
      if (target.endsWith(`/invoices/${invoiceId}/finalize/`)) return response(finalized)
      if (target.endsWith(`/invoices/${invoiceId}/payments/`) && init?.method === 'POST') return response({ ...paymentSummary, paid_total: '50.00', balance_due: '68.00', payment_status: 'partially_paid' }, 201)
      if (target.endsWith(`/invoices/${invoiceId}/payments/`)) return response(paymentSummary)
      if (target.endsWith(`/invoices/${invoiceId}/`)) return response(finalized)
      throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${target}`)
    }))
    renderAt('/quick-billing')
    await actor.click(await screen.findByRole('button', { name: 'Add Notebook to sale' }))
    await actor.type(screen.getByLabelText('Customer name *'), 'Walk-in customer')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    await screen.findAllByText('₹118.00')
    await actor.type(screen.getByLabelText('Amount received (leave blank for unpaid)'), '50.00')
    await actor.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/invoices/') && call.init?.method === 'POST')).toBe(true))
    await actor.click(await screen.findByRole('button', { name: 'Review sale & finalize' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('₹50.00')).toBeInTheDocument()
    await actor.click(within(dialog).getByRole('button', { name: 'Confirm sale' }))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/finalize/'))).toBe(true))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/payments/') && call.init?.method === 'POST')).toBe(true))
    expect(await screen.findByText('Invoice finalized and payment recorded. Status: partially paid.')).toBeInTheDocument()
    expect(calls.filter((call) => call.url.endsWith('/finalize/'))).toHaveLength(1)
    const paymentCall = calls.find((call) => call.url.endsWith('/payments/') && call.init?.method === 'POST')
    expect(JSON.parse(String(paymentCall?.init?.body))).toEqual({ amount: '50.00', method: 'cash', reference: '' })
  })

  it('rejects a checkout payment above the backend preview total before finalization', async () => {
    const actor = userEvent.setup()
    const product = { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', name: 'Notebook', sku: '', unit_price: '50.00', tax_category: 'non_gst', tax_rate: '0.00', is_active: true }
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.includes('/items/?')) return response({ count: 1, next_offset: null, results: [product] })
      if (target.endsWith('/invoices/preview/')) return response(saved)
      if (target.endsWith('/invoices/') && init?.method === 'POST') return response(saved, 201)
      throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${target}`)
    }))
    renderAt('/quick-billing')
    await actor.click(await screen.findByRole('button', { name: 'Add Notebook to sale' }))
    await actor.type(screen.getByLabelText('Customer name *'), 'Walk-in customer')
    await actor.click(screen.getByRole('button', { name: 'Preview totals' }))
    await screen.findAllByText('₹118.00')
    await actor.type(screen.getByLabelText('Amount received (leave blank for unpaid)'), '118.01')
    await actor.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Review sale & finalize' })).toBeEnabled())
    await actor.click(screen.getByRole('button', { name: 'Review sale & finalize' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Payment cannot exceed the invoice total.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
