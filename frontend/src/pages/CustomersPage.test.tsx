import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../App'
import { AuthProvider } from '../auth'

type Customer = { id: string; name: string; phone: string; email: string; address: string; city: string; state: string; place_of_supply: string; pin_code: string; gstin: string; is_active: boolean }
const owner = { id: 1, username: 'owner', email: '', first_name: '', last_name: '' }
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
function response(body: unknown, status = 200): Response { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) } as Response }
function renderCustomers() { return render(<MemoryRouter initialEntries={['/customers']}><AuthProvider><AppRoutes /></AuthProvider></MemoryRouter>) }
function blankCustomer(name: string, is_active = true): Customer { return { id, name, phone: '9876543210', email: 'buyer@example.test', address: '', city: '', state: '', place_of_supply: '', pin_code: '', gstin: '', is_active } }

describe('Customer management', () => {
  beforeEach(() => { document.cookie = 'csrftoken=test-token; path=/' })

  it('searches, creates, edits, deactivates and reactivates a customer', async () => {
    const actor = userEvent.setup()
    const customers: Customer[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/me/')) return response(owner)
      if (url.endsWith('/auth/csrf/')) return response({ detail: 'ok' })
      if (url.includes('/customers/?')) {
        const params = new URL(url, window.location.origin).searchParams
        const filtered = customers.filter((customer) => (params.get('active') === 'all' || String(customer.is_active) === params.get('active')) && (!params.get('search') || customer.name.toLowerCase().includes(params.get('search')!.toLowerCase())))
        return response({ count: filtered.length, next_offset: null, results: filtered })
      }
      if (url.endsWith('/customers/') && init?.method === 'POST') {
        const saved = { ...blankCustomer(''), ...JSON.parse(String(init.body)), id }
        customers.push(saved)
        return response(saved, 201)
      }
      if (url.endsWith(`/customers/${id}/`) && init?.method === 'PATCH') {
        Object.assign(customers[0], JSON.parse(String(init.body)))
        return response(customers[0])
      }
      if (url.endsWith(`/customers/${id}/deactivate/`)) { customers[0].is_active = false; return response(customers[0]) }
      if (url.endsWith(`/customers/${id}/activate/`)) { customers[0].is_active = true; return response(customers[0]) }
      throw new Error(`Unexpected ${init?.method ?? 'GET'} ${url}`)
    }))

    renderCustomers()
    await actor.click(await screen.findByRole('button', { name: 'Add customer' }))
    await actor.type(screen.getByLabelText('Full name *'), 'Asha Traders')
    await actor.type(screen.getByLabelText('Phone'), '9876543210')
    await actor.type(screen.getByLabelText('Email'), 'buyer@example.test')
    await actor.selectOptions(screen.getByLabelText('Default place of supply'), '08')
    await actor.click(screen.getByRole('button', { name: 'Save customer' }))
    expect(await screen.findByText('Asha Traders')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Customer saved.')

    await actor.clear(screen.getByLabelText('Search customers'))
    await actor.type(screen.getByLabelText('Search customers'), 'Asha')
    expect(await screen.findByText('Asha Traders')).toBeInTheDocument()
    await actor.click(screen.getByRole('button', { name: 'Edit' }))
    await actor.clear(screen.getByLabelText('Full name *'))
    await actor.type(screen.getByLabelText('Full name *'), 'Asha Traders Ltd')
    await actor.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Asha Traders Ltd')).toBeInTheDocument()

    await actor.click(screen.getByRole('button', { name: 'Deactivate' }))
    const dialog = screen.getByRole('dialog')
    await actor.click(within(dialog).getByRole('button', { name: 'Deactivate customer' }))
    await actor.selectOptions(screen.getByLabelText('Show'), 'false')
    expect(await screen.findByText('Asha Traders Ltd')).toBeInTheDocument()
    await actor.click(screen.getByRole('button', { name: 'Reactivate' }))
    await actor.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reactivate customer' }))
    await actor.selectOptions(screen.getByLabelText('Show'), 'true')
    expect(await screen.findByText('Asha Traders Ltd')).toBeInTheDocument()
  })

  it('shows network and empty states without exposing an unhandled failure', async () => {
    const actor = userEvent.setup()
    let failing = true
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/auth/me/')) return response(owner)
      if (url.includes('/customers/?')) return failing ? response({ detail: 'Customer list unavailable.' }, 503) : response({ count: 0, next_offset: null, results: [] })
      throw new Error(`Unexpected request ${url}`)
    }))
    renderCustomers()
    expect(await screen.findByRole('alert')).toHaveTextContent('Customer list unavailable.')
    expect(screen.queryByText('Your customer list is empty')).not.toBeInTheDocument()
    failing = false
    await actor.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Your customer list is empty' })).toBeInTheDocument()
  })
})
