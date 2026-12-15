import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from './App'
import { AuthProvider } from './auth'

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response
}

function renderRoute(path = '/settings') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  )
}

function setCsrfCookie() {
  document.cookie = 'csrftoken=test-csrf-token; path=/'
}

const emptyDashboardSummary = {
  start_date: null,
  end_date: null,
  invoice_counts: { total: 0, drafts: 0, finalized: 0, cancelled: 0 },
  invoice_values: { finalized: '0.00', cancelled_excluded_from_finalized: '0.00' },
  net_amount_collected: '0.00',
}

describe('Phase 2 account screens', () => {
  beforeEach(() => setCsrfCookie())

  it('protects shop settings and sends unauthenticated users to login', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ detail: 'Authentication credentials were not provided.' }, 403)))

    renderRoute('/settings')

    expect(await screen.findByRole('heading', { name: 'Sign in to your account' })).toBeInTheDocument()
  })

  it('opens the dashboard at the home route and puts it first in navigation', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/auth/me/')) return response({ id: 1, username: 'owner', email: '', first_name: '', last_name: '' })
      if (url.endsWith('/shop/settings/')) return response({ configured: true, shop: { shop_name: 'Corner Store' } })
      if (url.includes('/dashboard/summary/')) return response(emptyDashboardSummary)
      throw new Error(`Unexpected request: GET ${url}`)
    }))

    renderRoute('/')

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    const navigation = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(navigation).getAllByRole('link').map((link) => link.getAttribute('aria-label'))).toEqual([
      'Dashboard', 'Quick billing', 'New invoice', 'Invoice history', 'Items', 'Customers', 'Shop settings',
    ])
    expect(within(navigation).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  })

  it('logs in with CSRF, loads settings, and saves the shop profile', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.endsWith('/auth/me/')) return response({ detail: 'Sign in required.' }, 403)
      if (url.endsWith('/auth/csrf/')) return response({ detail: 'CSRF cookie set.' })
      if (url.endsWith('/auth/login/')) {
        const headers = new Headers(init?.headers)
        expect(headers.get('X-CSRFToken')).toBe('test-csrf-token')
        return response({ user: { id: 1, username: 'owner', email: '', first_name: '', last_name: '' } })
      }
      if (url.endsWith('/shop/settings/') && method === 'GET') {
        return response({ configured: false, shop: null })
      }
      if (url.endsWith('/shop/settings/') && method === 'PUT') {
        return response({ configured: true, shop: JSON.parse(String(init?.body)) })
      }
      throw new Error(`Unexpected request: ${method} ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/login')
    await user.type(await screen.findByLabelText('Username'), 'owner')
    await user.type(screen.getByLabelText('Password'), 'secret-password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Shop settings' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Dashboard' })).not.toBeInTheDocument()
    const shopName = await screen.findByLabelText(/Shop name/)
    await user.type(shopName, 'Corner Store')
    await user.click(screen.getByRole('button', { name: 'Save shop settings' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Shop settings saved.')
    expect(await screen.findByRole('heading', { name: 'Saved business profile' })).toBeInTheDocument()
    expect(screen.getByText('Corner Store')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save shop settings' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit shop settings' })).toBeInTheDocument()
    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(([url, init]) =>
        String(url).endsWith('/shop/settings/') && init?.method === 'PUT',
      )
      expect(putCall).toBeDefined()
      expect(JSON.parse(String(putCall?.[1]?.body)).shop_name).toBe('Corner Store')
    })
  })

  it('shows saved shop details, saves edits back to summary, and discards edits on cancel', async () => {
    const user = userEvent.setup()
    let shop = {
      shop_name: 'Market Store',
      address: '12 Market Road',
      phone: '9876543210',
      email: 'market@example.test',
      is_gst_registered: false,
      gstin: '',
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/me/')) return response({ id: 1, username: 'owner', email: '', first_name: '', last_name: '' })
      if (url.endsWith('/auth/csrf/')) return response({ detail: 'CSRF cookie set.' })
      if (url.endsWith('/shop/settings/') && (init?.method ?? 'GET') === 'GET') return response({ configured: true, shop })
      if (url.endsWith('/shop/settings/') && init?.method === 'PUT') {
        shop = JSON.parse(String(init.body)) as typeof shop
        return response({ configured: true, shop })
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/settings')
    expect(await screen.findByRole('heading', { name: 'Saved business profile' })).toBeInTheDocument()
    expect(screen.getByText('12 Market Road')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Edit shop settings' }))
    await user.clear(screen.getByLabelText('Address'))
    await user.type(screen.getByLabelText('Address'), 'Temporary address')
    await user.click(screen.getByRole('button', { name: /^Cancel$/ }))
    expect(screen.getByText('12 Market Road')).toBeInTheDocument()
    expect(screen.queryByLabelText('Address')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Edit shop settings' }))
    await user.clear(screen.getByLabelText('Phone'))
    await user.type(screen.getByLabelText('Phone'), '9123456780')
    await user.click(screen.getByRole('button', { name: 'Save shop settings' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Shop settings saved.')
    expect(await screen.findByRole('heading', { name: 'Saved business profile' })).toBeInTheDocument()
    expect(screen.getByText('9123456780')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save shop settings' })).not.toBeInTheDocument()
  })

  it('shows server validation errors for GSTIN settings', async () => {
    const user = userEvent.setup()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.endsWith('/auth/me/')) {
        return response({ id: 1, username: 'owner', email: '', first_name: '', last_name: '' })
      }
      if (url.endsWith('/shop/settings/') && method === 'GET') {
        return response({ configured: false, shop: null })
      }
      if (url.endsWith('/auth/csrf/')) return response({ detail: 'CSRF cookie set.' })
      if (url.endsWith('/shop/settings/') && method === 'PUT') {
        return response({ gstin: ['Enter a GSTIN in the 15-character format.'] }, 400)
      }
      throw new Error(`Unexpected request: ${method} ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/settings')
    await user.type(await screen.findByLabelText(/Shop name/), 'Registered Shop')
    await user.click(screen.getByLabelText('This shop is registered under GST'))
    await user.type(screen.getByLabelText(/GSTIN/), 'INVALIDGSTIN000')
    await user.click(screen.getByRole('button', { name: 'Save shop settings' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter a GSTIN in the 15-character format.',
    )
  })

  it('requires a shop name before submitting', async () => {
    const putRequests: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/me/')) {
        return response({ id: 1, username: 'owner', email: '', first_name: '', last_name: '' })
      }
      if (url.endsWith('/shop/settings/')) {
        if (init?.method === 'PUT') {
          putRequests.push(url)
        }
        return response({ configured: false, shop: null })
      }
      return response({ detail: 'CSRF cookie set.' })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/settings')
    const submit = await screen.findByRole('button', { name: 'Save shop settings' })
    fireEvent.click(submit)

    expect(screen.getByLabelText(/Shop name/)).toBeInvalid()
    expect(putRequests).toHaveLength(0)
  })
})
