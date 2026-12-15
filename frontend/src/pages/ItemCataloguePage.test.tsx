import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { AuthProvider } from '../auth'

const user = { id: 1, username: 'owner', email: '', first_name: '', last_name: '' }
type Item = { id: string; name: string; sku: string; unit_price: string; tax_category: string; tax_rate: string; is_active: boolean }
function response(body: unknown, status = 200): Response { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) } as Response }
function renderItems() { return render(<MemoryRouter initialEntries={['/items']}><AuthProvider><AppRoutes /></AuthProvider></MemoryRouter>) }

describe('Shop item catalogue', () => {
  beforeEach(() => { document.cookie = 'csrftoken=test-token; path=/' })

  it('creates, edits, deactivates, and reactivates a shop item', async () => {
    const actor = userEvent.setup()
    const saved: Item[] = []
    let writes = 0
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.endsWith('/shop/settings/')) return response({ configured: true, shop: { is_gst_registered: true } })
      if (target.includes('/items/?')) {
        const params = new URL(target, window.location.origin).searchParams
        const status = params.get('active')
        const search = params.get('search')?.toLowerCase() ?? ''
        const list = saved.filter((item) => (status === 'all' || String(item.is_active) === status) && (!search || `${item.name} ${item.sku}`.toLowerCase().includes(search)))
        return response({ count: list.length, next_offset: null, results: list })
      }
      if (target.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (target.endsWith('/items/') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Omit<Item, 'id'>
        const item = { ...body, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }
        saved.push(item); writes += 1
        return response(item, 201)
      }
      if (target.includes('/items/') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Partial<Item>
        const item = saved[0]
        Object.assign(item, body); writes += 1
        return response(item)
      }
      throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${target}`)
    }))

    renderItems()
    await actor.click(await screen.findByRole('button', { name: 'Add catalogue item' }))
    await actor.type(screen.getByLabelText('Item name *'), 'Notebook A5')
    await actor.type(screen.getByLabelText('Item code (optional)'), 'NOTE-A5')
    await actor.type(screen.getByLabelText('Default selling price (₹) *'), '50.0000')
    await actor.selectOptions(screen.getByLabelText('Tax category *'), 'taxable')
    const save = screen.getByRole('button', { name: 'Save item' })
    await actor.click(save)
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(await screen.findByText('Notebook A5')).toBeInTheDocument()
    expect(screen.getByText('Item saved to your catalogue.')).toBeInTheDocument()

    await actor.click(screen.getByRole('button', { name: 'Edit' }))
    const priceField = screen.getByLabelText('Default selling price (₹) *')
    await actor.clear(priceField)
    await actor.type(priceField, '60.0000')
    await actor.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(saved[0].unit_price).toBe('60.0000'))

    await actor.click(screen.getByRole('button', { name: 'Remove from catalogue' }))
    const deactivateDialog = screen.getByRole('dialog')
    expect(within(deactivateDialog).getByText(/Past drafts and finalized invoices keep their saved details/)).toBeInTheDocument()
    await actor.click(within(deactivateDialog).getByRole('button', { name: 'Remove item' }))
    await waitFor(() => expect(saved[0].is_active).toBe(false))
    expect(screen.queryByText('Notebook A5')).not.toBeInTheDocument()

    await actor.selectOptions(screen.getByLabelText('Show'), 'false')
    expect(await screen.findByText('Notebook A5')).toBeInTheDocument()
    await actor.click(screen.getByRole('button', { name: 'Restore to catalogue' }))
    await actor.click(screen.getByRole('button', { name: 'Restore item' }))
    await waitFor(() => expect(saved[0].is_active).toBe(true))
    expect(writes).toBe(4)
  })

  it('keeps loading and API error states visible and offers retry', async () => {
    const actor = userEvent.setup()
    let fail = true
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/shop/settings/')) return response({ configured: true, shop: { is_gst_registered: true } })
      if (target.includes('/items/?')) return fail ? response({ detail: 'Catalogue unavailable.' }, 503) : response({ count: 0, next_offset: null, results: [] })
      throw new Error(`Unexpected request ${target}`)
    }))
    renderItems()
    expect(await screen.findByRole('alert')).toHaveTextContent('Catalogue unavailable.')
    fail = false
    await actor.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Your catalogue is empty' })).toBeInTheDocument()
  })

  it('does not guess an unregistered shop item tax category and hides GST-charging choices', async () => {
    const actor = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url)
      if (target.endsWith('/auth/me/')) return response(user)
      if (target.endsWith('/shop/settings/')) return response({ configured: true, shop: { is_gst_registered: false } })
      if (target.includes('/items/?')) return response({ count: 0, next_offset: null, results: [] })
      throw new Error(`Unexpected request ${target}`)
    }))
    renderItems()
    await actor.click(await screen.findByRole('button', { name: 'Add catalogue item' }))
    const category = screen.getByLabelText('Tax category *')
    expect(category).toHaveValue('')
    expect(within(category).queryByRole('option', { name: 'Taxable' })).not.toBeInTheDocument()
    expect(within(category).queryByRole('option', { name: 'Zero rated' })).not.toBeInTheDocument()
    expect(within(category).getByRole('option', { name: 'Non-GST' })).toBeInTheDocument()
    expect(screen.getByText(/Choose the appropriate exempt, nil-rated, or non-GST category/)).toBeInTheDocument()
  })
})
