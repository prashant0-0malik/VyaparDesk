import { useDialogFocus } from '../useDialogFocus'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { apiRequest, ApiError, getCsrfToken } from '../api'
import { useAuth } from '../auth'
import { PaymentPanel, PrintControls, type PrintableSnapshot } from './Phase5Panels'
import { gstStates, placeOfSupplyLabel } from '../gstStates'
import { formatDate, formatDecimal, formatRupees } from '../formatting'

type Line = { description: string; quantity: string; unit_price: string; discount_type: string; discount_value: string; tax_category: string; tax_rate: string; origin?: 'catalogue' | 'manual' | 'saved'; catalogueId?: string; cataloguePriceOverride?: boolean }
type CatalogueItemOption = { id: string; name: string; sku: string; unit_price: string; tax_category: string; tax_rate: string; is_active: boolean }
type CatalogueSearchResult = { count: number; next_offset: number | null; results: CatalogueItemOption[] }
type CustomerOption = { id: string; name: string; phone: string; email: string; address: string; city: string; state: string; place_of_supply: string; pin_code: string; gstin: string }
type CustomerSearchResult = { count: number; next_offset: number | null; results: CustomerOption[] }
type QuickCustomerForm = Omit<CustomerOption, 'id'>
type InvoiceInput = { invoice_date: string; place_of_supply: string; pricing_mode: string; customer_id: string | null; customer_name: string; customer_address: string; customer_phone: string; customer_email: string; customer_city: string; customer_state: string; customer_pin_code: string; customer_gstin: string; lines: Line[] }
type Invoice = Omit<InvoiceInput, 'lines'> & { place_of_supply: string; id: string; status: 'draft' | 'finalized' | 'cancelled'; invoice_number: string | null; customer: { id: string | null; name: string; address: string; phone: string; email: string; city: string; state: string; pin_code: string; gstin: string }; lines: Array<Line & { line_total?: string; catalogue_item_id?: string }>; totals: Record<string, string>; tax_breakdown: Array<Record<string, string>>; cancellation: { reason: string; replacement_invoice: string | null } | null; finalized_snapshot: Record<string, unknown> | null }
type Calculated = { lines: Array<Record<string, unknown>>; totals: Record<string, string>; tax_breakdown: Array<Record<string, string>> }

const emptyLine = (): Line => ({ description: '', quantity: '1', unit_price: '', discount_type: 'none', discount_value: '0.00', tax_category: 'taxable', tax_rate: '18.00', origin: 'manual' })
const datePart = (value: number) => value < 10 ? `0${value}` : String(value)
const today = () => { const date = new Date(); return `${date.getFullYear()}-${datePart(date.getMonth() + 1)}-${datePart(date.getDate())}` }
const emptyInput = (): InvoiceInput => ({ invoice_date: today(), place_of_supply: '', pricing_mode: 'tax_exclusive', customer_id: null, customer_name: '', customer_address: '', customer_phone: '', customer_email: '', customer_city: '', customer_state: '', customer_pin_code: '', customer_gstin: '', lines: [emptyLine()] })
const totalLabels: Record<string, string> = { subtotal: 'Subtotal', discount_total: 'Discount', taxable_total: 'Taxable value', cgst_total: 'CGST', sgst_total: 'SGST', utgst_total: 'UTGST', igst_total: 'IGST', tax_total: 'Tax total', grand_total: 'Grand total' }

function apiMessage(error: unknown) { return error instanceof Error ? error.message : 'The request could not be completed.' }
function errorLines(error: unknown) {
  if (!(error instanceof ApiError)) return [apiMessage(error)]
  const flatten = (value: unknown, path = ''): string[] => {
    if (typeof value === 'string') return [path ? `${path}: ${value}` : value]
    if (Array.isArray(value)) return value.flatMap((entry, index) => flatten(entry, path ? `${path}[${index + 1}]` : ''))
    if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, entry]) => flatten(entry, path ? `${path}.${key}` : key))
    return []
  }
  const values = flatten(error.payload)
  return values.length ? values : [error.message]
}
function money(value?: string) { return value === undefined ? '—' : formatRupees(value) }
function quantityStep(value: string, step: 1 | -1): string | null {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(value.trim())
  if (!match) return step > 0 ? '1' : null
  const milliunits = BigInt(match[1]) * 1000n + BigInt((match[2] ?? '').padEnd(3, '0') || '0')
  const next = milliunits + BigInt(step) * 1000n
  if (next <= 0n || next > 999999999n) return null
  const whole = (next / 1000n).toString()
  const fraction = (next % 1000n).toString().padStart(3, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole
}
function amountPaise(value: string): bigint | null {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!match) return null
  return BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0')
}
function rupeesFromPaise(value: bigint): string {
  return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`
}

const navigation = [
  { label: 'Dashboard', href: '/dashboard', icon: 'chart' },
  { label: 'Quick billing', href: '/quick-billing', icon: 'pos' },
  { label: 'New invoice', href: '/billing', icon: 'plus' },
  { label: 'Invoice history', href: '/invoices', icon: 'receipt' },
  { label: 'Items', href: '/items', icon: 'items' },
  { label: 'Customers', href: '/customers', icon: 'customers' },
  { label: 'Shop settings', href: '/settings', icon: 'settings' },
] as const

function NavigationIcon({ name }: { name: (typeof navigation)[number]['icon'] }) {
  const paths: Record<(typeof navigation)[number]['icon'], React.ReactNode> = {
    pos: <><path d="M4 6h16v12H4z" /><path d="M7 10h10M7 14h5" /><path d="M8 3v3M16 3v3" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    receipt: <><path d="M5 3h14v18l-3-2-4 2-4-2-3 2z" /><path d="M8 8h8M8 12h8M8 16h3" /></>,
    items: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
    customers: <><circle cx="9" cy="8" r="3" /><path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.8M17 14a5 5 0 0 1 3.5 5" /></>,
    chart: <><path d="M4 19V5M4 19h16" /><path d="m7 15 4-4 3 2 5-6" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.2.9-1.2 2.1-1.4-.5a7.4 7.4 0 0 1-1.5.9l-.2 1.5h-2.5l-.3-1.5a7.4 7.4 0 0 1-1.5-.9l-1.4.5-1.2-2.1 1.2-.9a7 7 0 0 1 0-1.8l-1.2-.9 1.2-2.1 1.4.5a7.4 7.4 0 0 1 1.5-.9l.3-1.5h2.5l.2 1.5a7.4 7.4 0 0 1 1.5.9l1.4-.5 1.2 2.1-1.2.9a7 7 0 0 1 0 1.8z" transform="translate(-1 -1) scale(1.08)" /></>,
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

export function Workspace({ children, title, description, actions }: { children: React.ReactNode; title: string; description?: string; actions?: React.ReactNode }) {
  const { user, setUser } = useAuth()
  const location = useLocation()
  const accountRef = useRef<HTMLDetailsElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const close = (event: PointerEvent | FocusEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) accountRef.current.open = false
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && accountRef.current?.open) {
        accountRef.current.open = false
        accountRef.current.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  async function logout() {
    try { const token = await getCsrfToken(); await apiRequest<void>('auth/logout/', { method: 'POST', headers: { 'X-CSRFToken': token } }); setUser(null) }
    catch (e) { setError(apiMessage(e)) }
  }
  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <aside className="sidebar" aria-label="VyaparDesk workspace">
      <Link className="brand-lockup" to="/dashboard" aria-label="VyaparDesk home" translate="no"><span className="brand-mark" aria-hidden="true"><span>V</span></span><span className="brand-copy"><strong>VyaparDesk</strong><small>Retail billing</small></span></Link>
      <nav className="workspace-nav" aria-label="Main navigation">
        <span className="nav-section-label">Workspace</span>
        {navigation.map((item) => {
          const active = item.href === '/invoices' ? location.pathname.startsWith('/invoices') : location.pathname === item.href
          const mobileLabel = item.label === 'Invoice history' ? 'History' : item.label === 'Shop settings' ? 'Settings' : item.label === 'New invoice' ? 'Invoice' : item.label === 'Quick billing' ? 'Quick bill' : item.label
          return <Link key={item.href} to={item.href} className={`nav-link${active ? ' is-active' : ''}`} aria-label={item.label} aria-current={active ? 'page' : undefined}><NavigationIcon name={item.icon} /><span className="nav-label-full">{item.label}</span><span className="nav-label-mobile" aria-hidden="true">{mobileLabel}</span>{active && <span className="nav-link-marker" aria-hidden="true" />}</Link>
        })}
      </nav>
      <div className="sidebar-foot"><span className="sidebar-foot-mark" aria-hidden="true">₹</span><span><strong>Billing workspace</strong><small>Single-shop account</small></span></div>
    </aside>
    <div className="workspace-body">
      <header className="topbar"><div className="topbar-context"><span className="context-mark" aria-hidden="true">V</span><span>Billing workspace</span></div><div className="account-actions"><details ref={accountRef} className="account-menu"><summary className="account-name" aria-label="My Account">My Account</summary><div className="account-menu-popover"><span className="account-menu-username">{user?.username}</span><button className="button button-secondary signout-button" type="button" onClick={() => void logout()}>Sign out</button></div></details></div></header>
      <main id="main-content" className="workspace-canvas"><section className="content-wrap billing-wrap"><div className="page-heading"><div><h1>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{actions && <div className="page-heading-actions">{actions}</div>}</div>{error && <p className="notice notice-error" role="alert">{error}</p>}{children}</section></main>
    </div>
  </div>
}

function inputFromInvoice(invoice: Invoice): InvoiceInput {
  return { invoice_date: invoice.invoice_date, place_of_supply: invoice.place_of_supply, pricing_mode: invoice.pricing_mode, customer_id: invoice.customer.id, customer_name: invoice.customer.name, customer_address: invoice.customer.address, customer_phone: invoice.customer.phone, customer_email: invoice.customer.email, customer_city: invoice.customer.city, customer_state: invoice.customer.state, customer_pin_code: invoice.customer.pin_code, customer_gstin: invoice.customer.gstin, lines: invoice.lines.map(({ description, quantity, unit_price, discount_type, discount_value, tax_category, tax_rate, catalogue_item_id }) => ({ description, quantity, unit_price, discount_type, discount_value, tax_category, tax_rate, origin: catalogue_item_id ? 'catalogue' : 'saved', catalogueId: catalogue_item_id ?? undefined, cataloguePriceOverride: catalogue_item_id ? true : undefined })) }
}

function invoicePayload(form: InvoiceInput) {
  return {
    ...form,
    customer_id: form.customer_id || null,
    lines: form.lines.map(({ description, quantity, unit_price, discount_type, discount_value, tax_category, tax_rate, catalogueId, cataloguePriceOverride }) => ({
      description, quantity, unit_price, discount_type, discount_value, tax_category, tax_rate,
      ...(catalogueId ? { catalogue_item_id: catalogueId, ...(cataloguePriceOverride ? { catalogue_price_override: true } : {}) } : {}),
    })),
  }
}

export function BillingPage({ quickMode = false }: { quickMode?: boolean }) {
  const [params] = useSearchParams()
  const [form, setForm] = useState<InvoiceInput>(emptyInput)
  const [invoiceId, setInvoiceId] = useState<string | null>(null)
  const [status, setStatus] = useState<'draft' | 'finalized' | 'cancelled'>('draft')
  const [calculated, setCalculated] = useState<Calculated | null>(null)
  const [loading, setLoading] = useState(Boolean(params.get('draft')))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string[]>([])
  const [confirm, setConfirm] = useState(false)
  const [done, setDone] = useState(false)
  const [catalogueItems, setCatalogueItems] = useState<CatalogueItemOption[]>([])
  const [catalogueLoading, setCatalogueLoading] = useState(false)
  const [catalogueNextOffset, setCatalogueNextOffset] = useState<number | null>(null)
  const [catalogueLoadingMore, setCatalogueLoadingMore] = useState(false)
  const [catalogueError, setCatalogueError] = useState('')
  const [catalogueQuery, setCatalogueQuery] = useState('')
  const catalogueSearchInputRef = useRef<HTMLInputElement>(null)
  const catalogueSearchSerial = useRef(0)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [paymentReference, setPaymentReference] = useState('')
  const [customerQuery, setCustomerQuery] = useState('')
  const [customerResults, setCustomerResults] = useState<CustomerOption[]>([])
  const [customerLoading, setCustomerLoading] = useState(false)
  const [customerMenuOpen, setCustomerMenuOpen] = useState(false)
  const customerPickerRef = useRef<HTMLDivElement>(null)
  const customerSearchInputRef = useRef<HTMLInputElement>(null)
  const [customerSearchError, setCustomerSearchError] = useState('')
  useEffect(() => {
    if (!customerMenuOpen) return
    const close = (event: PointerEvent) => {
      if (!customerPickerRef.current?.contains(event.target as Node)) setCustomerMenuOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [customerMenuOpen])
  useEffect(() => {
    if (customerMenuOpen && !form.customer_id) customerSearchInputRef.current?.focus()
  }, [customerMenuOpen, form.customer_id])
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false)
  const [quickCustomerSaving, setQuickCustomerSaving] = useState(false)
  const [quickCustomerError, setQuickCustomerError] = useState('')
  const [quickCustomer, setQuickCustomer] = useState<QuickCustomerForm>({ name: '', phone: '', email: '', address: '', city: '', state: '', place_of_supply: '', pin_code: '', gstin: '' })
  const finalizeDialog = useDialogFocus(confirm, () => { if (!saving) setConfirm(false) })
  const quickDialog = useDialogFocus(quickCustomerOpen, () => { if (!quickCustomerSaving) setQuickCustomerOpen(false) })
  const finalizing = useRef(false)
  const customerSearchSerial = useRef(0)
  const navigate = useNavigate()
  const checkoutRef = useRef<HTMLElement>(null)
  const previewSerial = useRef(0)

  useEffect(() => {
    const id = params.get('draft'); if (!id) return
    apiRequest<Invoice>(`invoices/${id}/`).then((data) => { if (data.status !== 'draft') throw new Error('Only draft invoices can be edited.'); setForm(inputFromInvoice(data)); setInvoiceId(data.id); setCalculated(data); setStatus(data.status) }).catch((e) => setError([apiMessage(e)])).finally(() => setLoading(false))
  }, [params])

  async function loadCatalogue(offset = 0, append = false, searchTerm = catalogueQuery) {
    const requestId = ++catalogueSearchSerial.current
    if (append) setCatalogueLoadingMore(true)
    else setCatalogueLoading(true)
    try {
      const query = new URLSearchParams({ active: 'true', limit: '20', offset: String(offset) })
      if (searchTerm.trim()) query.set('search', searchTerm.trim())
      const result = await apiRequest<CatalogueSearchResult>(`items/?${query.toString()}`)
      if (requestId !== catalogueSearchSerial.current) return
      setCatalogueItems((current) => append ? [...current, ...result.results] : result.results)
      setCatalogueNextOffset(result.next_offset)
      setCatalogueError('')
    } catch (reason) {
      if (requestId !== catalogueSearchSerial.current) return
      setCatalogueError(apiMessage(reason))
    } finally {
      if (requestId === catalogueSearchSerial.current) {
        setCatalogueLoading(false)
        setCatalogueLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    if (quickMode) return
    void loadCatalogue(0, false, '')
  }, [quickMode])

  useEffect(() => {
    if (!quickMode) return
    setCatalogueLoading(true)
    const timer = window.setTimeout(() => void loadCatalogue(0, false, catalogueQuery), catalogueQuery.trim() ? 180 : 0)
    return () => { window.clearTimeout(timer); catalogueSearchSerial.current += 1 }
  }, [quickMode, catalogueQuery])

  useEffect(() => {
    if (!customerMenuOpen) return
    setCustomerLoading(true)
    setCustomerSearchError('')
    const timer = window.setTimeout(async () => {
      const requestId = ++customerSearchSerial.current
      setCustomerLoading(true)
      try {
        const query = new URLSearchParams({ active: 'true', limit: '20', offset: '0' })
        if (customerQuery.trim()) query.set('search', customerQuery.trim())
        const result = await apiRequest<CustomerSearchResult>(`customers/?${query.toString()}`)
        if (requestId !== customerSearchSerial.current) return
        setCustomerResults(result.results)
      } catch (reason) {
        if (requestId !== customerSearchSerial.current) return
        setCustomerResults([])
        setCustomerSearchError(apiMessage(reason))
      } finally { if (requestId === customerSearchSerial.current) setCustomerLoading(false) }
    }, 220)
    return () => { window.clearTimeout(timer); customerSearchSerial.current += 1 }
  }, [customerQuery, customerMenuOpen])

  function update<K extends keyof InvoiceInput>(key: K, value: InvoiceInput[K]) { previewSerial.current += 1; setForm((old) => ({ ...old, [key]: value })); setCalculated(null); setError([]) }
  function changeCustomer() {
    update('customer_id', null)
    setCustomerQuery('')
    setCustomerMenuOpen(true)
    window.requestAnimationFrame(() => customerSearchInputRef.current?.focus())
  }
  function selectCustomer(customer: CustomerOption) {
    previewSerial.current += 1
    setForm((old) => ({ ...old, customer_id: customer.id, customer_name: customer.name, customer_address: customer.address, customer_phone: customer.phone, customer_email: customer.email, customer_city: customer.city, customer_state: customer.state, customer_pin_code: customer.pin_code, customer_gstin: customer.gstin, place_of_supply: customer.place_of_supply || old.place_of_supply }))
    setCustomerQuery(''); setCustomerMenuOpen(false); setCalculated(null); setError([])
  }
  async function createCustomerFromInvoice(event: FormEvent) {
    event.preventDefault()
    if (quickCustomerSaving) return
    setQuickCustomerSaving(true); setQuickCustomerError('')
    try {
      const token = await getCsrfToken()
      const customer = await apiRequest<CustomerOption>('customers/', { method: 'POST', headers: { 'X-CSRFToken': token }, body: JSON.stringify({ ...quickCustomer, name: quickCustomer.name.trim(), gstin: quickCustomer.gstin.trim().toUpperCase() }) })
      selectCustomer(customer); setQuickCustomerOpen(false)
      setQuickCustomer({ name: '', phone: '', email: '', address: '', city: '', state: '', place_of_supply: '', pin_code: '', gstin: '' })
    } catch (reason) { setQuickCustomerError(apiMessage(reason)) }
    finally { setQuickCustomerSaving(false) }
  }
  function updateLine(index: number, key: keyof Line, value: string) { previewSerial.current += 1; setForm((old) => ({ ...old, lines: old.lines.map((line, i) => i === index ? { ...line, [key]: value } : line) })); setCalculated(null); setError([]) }
  function updateCatalogueRate(index: number, value: string) { previewSerial.current += 1; setForm((old) => ({ ...old, lines: old.lines.map((line, i) => i === index ? { ...line, unit_price: value, cataloguePriceOverride: true } : line) })); setCalculated(null); setError([]) }
  function addCatalogueItem(item: CatalogueItemOption) {
    const existingIndex = form.lines.findIndex((line) => line.catalogueId === item.id)
    if (existingIndex >= 0) {
      const line = form.lines[existingIndex]
      const nextQuantity = quantityStep(line.quantity, 1)
      if (nextQuantity) updateLine(existingIndex, 'quantity', nextQuantity)
      return
    }
    const selected: Line = { description: item.name, quantity: '1', unit_price: item.unit_price, discount_type: 'none', discount_value: '0.00', tax_category: item.tax_category, tax_rate: item.tax_rate, origin: 'catalogue', catalogueId: item.id }
    const hasOnlyBlankStarter = form.lines.length === 1 && !form.lines[0].description.trim() && !form.lines[0].unit_price.trim()
    update('lines', hasOnlyBlankStarter ? [selected] : [...form.lines, selected])
  }
  function removeCatalogueUnit(item: CatalogueItemOption) {
    const index = form.lines.findIndex((line) => line.catalogueId === item.id)
    if (index < 0) return
    const nextQuantity = quantityStep(form.lines[index].quantity, -1)
    if (!nextQuantity) {
      const remaining = form.lines.filter((_, lineIndex) => lineIndex !== index)
      update('lines', remaining.length ? remaining : [emptyLine()])
    }
    else updateLine(index, 'quantity', nextQuantity)
  }
  const needsPlaceOfSupply = form.lines.some((line) => line.tax_category === 'taxable')
  async function preview() { if (needsPlaceOfSupply && !form.place_of_supply) { setError(['Select the place of supply for taxable lines.']); return }; const request = ++previewSerial.current; setSaving(true); setError([]); try { const result = await apiRequest<Calculated>('invoices/preview/', { method: 'POST', headers: { 'X-CSRFToken': await getCsrfToken() }, body: JSON.stringify(invoicePayload(form)) }); if (request === previewSerial.current) setCalculated(result) } catch (e) { if (request === previewSerial.current) setError(errorLines(e)) } finally { if (request === previewSerial.current) setSaving(false) } }
  async function saveDraft(event?: FormEvent) { event?.preventDefault(); if (needsPlaceOfSupply && !form.place_of_supply) { setError(['Select the place of supply for taxable lines.']); return null }; setSaving(true); setError([]); try { const token = await getCsrfToken(); const saved = await apiRequest<Invoice>(invoiceId ? `invoices/${invoiceId}/` : 'invoices/', { method: invoiceId ? 'PUT' : 'POST', headers: { 'X-CSRFToken': token }, body: JSON.stringify(invoicePayload(form)) }); setInvoiceId(saved.id); setStatus(saved.status); setCalculated(saved); window.history.replaceState(null, '', `/billing?draft=${saved.id}`); return saved } catch (e) { setError(errorLines(e)) } finally { setSaving(false) } }
  async function finalize() {
    if (saving || finalizing.current || !invoiceId) return
    finalizing.current = true
    setSaving(true); setError([])
    try {
      const token = await getCsrfToken()
      const keyName = `vyapardesk-finalize-${invoiceId}`
      let key = sessionStorage.getItem(keyName)
      if (!key) { key = crypto.randomUUID(); sessionStorage.setItem(keyName, key) }
      const result = await apiRequest<Invoice>(`invoices/${invoiceId}/finalize/`, { method: 'POST', headers: { 'X-CSRFToken': token, 'Idempotency-Key': key } })
      sessionStorage.removeItem(keyName); setDone(true); setConfirm(false)
      let checkoutNotice = 'Invoice finalized. No payment was recorded.'
      if (quickMode && (amountPaise(paymentAmount) ?? 0n) > 0n) {
        try {
          const paymentToken = await getCsrfToken()
          const payment = await apiRequest<{ payment_status: string }>(`invoices/${result.id}/payments/`, {
            method: 'POST', headers: { 'X-CSRFToken': paymentToken },
            body: JSON.stringify({ amount: paymentAmount.trim(), method: paymentMethod, reference: paymentReference.trim() }),
          })
          checkoutNotice = `Invoice finalized and payment recorded. Status: ${payment.payment_status.replace('_', ' ')}.`
        } catch (paymentError) {
          checkoutNotice = `Invoice finalized, but payment was not confirmed: ${apiMessage(paymentError)} Open Payments on the invoice and check its status before trying again.`
        }
      }
      navigate(`/invoices/${result.id}`, { replace: true, state: quickMode ? { checkoutNotice } : undefined })
    } catch (e) { setError(errorLines(e)) } finally { finalizing.current = false; setSaving(false) }
  }
  async function requestFinalize() {
    if (quickMode && paymentAmount.trim()) {
      const entered = amountPaise(paymentAmount)
      const total = amountPaise(calculated?.totals.grand_total ?? '')
      if (entered === null) { setError(['Enter a payment amount with up to two decimal places.']); return }
      if (total === null) { setError(['Preview the invoice totals before checking out.']); return }
      if (entered > total) { setError(['Payment cannot exceed the invoice total.']); return }
    }
    const saved = await saveDraft()
    if (saved) {
      if (quickMode && paymentAmount.trim()) {
        const entered = amountPaise(paymentAmount)
        const savedTotal = amountPaise(saved.totals.grand_total ?? '')
        if (entered === null || savedTotal === null || entered > savedTotal) {
          setError(['The saved invoice total changed. Review the server-calculated total and payment amount before finalizing.'])
          return
        }
      }
      setConfirm(true)
    }
  }
  useEffect(() => {
    if (!quickMode) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      const typing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      if ((event.key === 'F2' || event.key === '/') && !typing) {
        event.preventDefault()
        catalogueSearchInputRef.current?.focus()
      } else if (event.key === 'F4') {
        event.preventDefault()
        checkoutRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        document.getElementById('pos-payment-amount')?.focus()
      } else if (event.key === 'Escape' && document.activeElement === catalogueSearchInputRef.current) {
        catalogueSearchInputRef.current?.blur()
      } else if (event.key === 'Enter' && event.ctrlKey && !typing) {
        event.preventDefault()
        void requestFinalize()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [quickMode, requestFinalize])
  const immutable = status !== 'draft'
  const manualLineEntries = form.lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.origin !== 'catalogue')
  const checkoutTotal = amountPaise(calculated?.totals.grand_total ?? '')
  const checkoutPayment = paymentAmount.trim() ? amountPaise(paymentAmount) : 0n
  const checkoutDue = checkoutTotal !== null && checkoutPayment !== null && checkoutPayment <= checkoutTotal
    ? money(rupeesFromPaise(checkoutTotal - checkoutPayment))
    : null
  const customerPicker = <div className="field field-wide customer-picker" ref={customerPickerRef} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setCustomerMenuOpen(false) }} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); customerPickerRef.current?.querySelector('input')?.focus(); setCustomerMenuOpen(false) }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!customerMenuOpen) { setCustomerMenuOpen(true); return }
      const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.customer-picker-results button'))
      const current = options.indexOf(document.activeElement as HTMLButtonElement)
      const next = event.key === 'ArrowDown' ? Math.min(current + 1, options.length - 1) : Math.max(current - 1, 0)
      options[next]?.focus()
    }
  }}>
    <span>{form.customer_id ? 'Customer' : 'Find saved customer (optional)'}</span>
    {form.customer_id ? <div className="customer-selected-summary" role="status"><div className="customer-selected-copy"><strong>{form.customer_name}</strong><p>Saved customer details are copied here. Edits below apply to this invoice only.</p></div><button className="button button-secondary" type="button" onClick={changeCustomer}>Change customer</button></div> : <><div className="customer-picker-row"><input ref={customerSearchInputRef} type="search" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={customerMenuOpen} aria-controls="invoice-customer-options" aria-label="Search saved customers" placeholder="Search saved customers…" value={customerQuery} onClick={() => setCustomerMenuOpen(true)} onFocus={() => setCustomerMenuOpen(true)} onChange={(event) => { setCustomerQuery(event.target.value); setCustomerMenuOpen(true) }} /></div><small className="customer-linked-note">Select a saved customer to fill these fields, or enter customer details below.</small></>}
    {customerMenuOpen && <div className="customer-picker-results" id="invoice-customer-options" role="listbox" aria-label="Saved customers">{customerLoading ? <p role="status">Searching customers…</p> : customerSearchError ? <p role="alert">Could not load customers. Close and reopen search to retry.</p> : customerResults.length ? customerResults.map((customer) => <button type="button" role="option" aria-selected={form.customer_id === customer.id} key={customer.id} onClick={() => selectCustomer(customer)}><strong>{customer.name}</strong><span>{[customer.phone, customer.email, customer.gstin].filter(Boolean).join(' · ') || 'No contact details'}</span></button>) : <p>{customerQuery ? 'No matching active customer.' : 'No saved customers yet. You can enter details manually.'}</p>}<button className="customer-picker-add" type="button" onClick={() => { setCustomerMenuOpen(false); setQuickCustomerOpen(true); setQuickCustomer((current) => ({ ...current, name: customerQuery.trim() })) }}>+ Add new customer</button></div>}
  </div>
  if (loading) return <Workspace title="Loading draft"><div className="card loading-card" aria-live="polite">Loading invoice…</div></Workspace>
  return <Workspace title={quickMode ? (invoiceId ? 'Resume quick bill' : 'Quick billing') : (invoiceId ? 'Edit draft invoice' : 'Create invoice')} description={quickMode ? 'Find products, build the cart, and check out using server-calculated totals.' : 'Add the customer and item details. Invoice totals are calculated by the server.'}>
    {error.length > 0 && <div className="notice notice-error" role="alert"><strong>Check the invoice details:</strong><ul>{error.map((item, i) => <li key={`${i}-${item}`}>{item}</li>)}</ul></div>}
    {done && <p role="status" className="notice notice-success">Invoice finalized.</p>}
    {immutable && <p className="notice notice-error" role="status">This invoice is {status} and cannot be edited.</p>}
    <div className={`billing-workspace${quickMode ? ' pos-workspace' : ''}`}>
      <form id="invoice-editor" className={`invoice-form${quickMode ? ' pos-invoice-form' : ''}`} onSubmit={saveDraft} aria-busy={saving}>
        <fieldset disabled={saving || immutable}>
          {quickMode ? <section className="form-panel pos-customer-panel" aria-labelledby="invoice-customer-title">
            <div className="form-panel-heading"><div><h2 id="invoice-customer-title">Customer & invoice</h2><p className="muted">Find a saved customer or enter a name to bill.</p></div></div>
            <div className="pos-customer-fields">
              <label className="field"><span>Invoice date *</span><input name="invoice_date" type="date" required max={today()} value={form.invoice_date} onChange={(e) => update('invoice_date', e.target.value)} /></label>
              {customerPicker}
              <label className="field"><span>Customer name *</span><input name="customer_name" autoComplete="organization" required maxLength={160} value={form.customer_name} onChange={(e) => update('customer_name', e.target.value)} /></label>
              <label className="field"><span>Phone</span><input name="customer_phone" autoComplete="tel" type="tel" value={form.customer_phone} onChange={(e) => update('customer_phone', e.target.value)} /></label>
              <label className="field"><span>Customer GSTIN</span><input name="customer_gstin" autoComplete="off" spellCheck={false} maxLength={15} value={form.customer_gstin} onChange={(e) => update('customer_gstin', e.target.value.toUpperCase())} /></label>
              {needsPlaceOfSupply && <label className="field"><span id="pos-place-of-supply-label">Place of supply *</span><select name="place_of_supply" aria-labelledby="pos-place-of-supply-label" required value={form.place_of_supply} onChange={(e) => update('place_of_supply', e.target.value)}><option value="">Select state or territory</option>{gstStates.map(({ code }) => <option key={code} value={code}>{placeOfSupplyLabel(code)}</option>)}</select></label>}
              <details className="pos-customer-details"><summary>Address and contact details</summary><div className="pos-customer-extra">
                <label className="field"><span>Email</span><input name="customer_email" autoComplete="email" type="email" maxLength={254} value={form.customer_email} onChange={(e) => update('customer_email', e.target.value)} /></label>
                <label className="field"><span>City</span><input name="customer_city" autoComplete="address-level2" maxLength={120} value={form.customer_city} onChange={(e) => update('customer_city', e.target.value)} /></label>
                <label className="field"><span>State</span><input name="customer_state" autoComplete="address-level1" maxLength={120} value={form.customer_state} onChange={(e) => update('customer_state', e.target.value)} /></label>
                <label className="field"><span>PIN code</span><input name="customer_pin_code" inputMode="numeric" pattern="[0-9]{6}" title="Enter a six-digit PIN code" autoComplete="postal-code" maxLength={6} value={form.customer_pin_code} onChange={(e) => update('customer_pin_code', e.target.value)} /></label>
                <label className="field field-wide"><span>Billing address</span><textarea name="customer_address" autoComplete="street-address" rows={2} maxLength={500} value={form.customer_address} onChange={(e) => update('customer_address', e.target.value)} /></label>
              </div></details>
            </div>
          </section> : <section className="form-panel" aria-labelledby="invoice-customer-title"><div className="form-panel-heading"><div><h2 id="invoice-customer-title">Invoice and customer</h2><p className="muted">Select a saved customer or enter details manually. Invoice details stay fixed to this invoice.</p></div></div><div className="invoice-meta-grid">
            <label className="field"><span>Invoice date *</span><input name="invoice_date" type="date" required max={today()} value={form.invoice_date} onChange={(e) => update('invoice_date', e.target.value)} /></label>
            {customerPicker}
            <label className="field"><span>Customer name *</span><input name="customer_name" autoComplete="organization" required maxLength={160} value={form.customer_name} onChange={(e) => update('customer_name', e.target.value)} /></label>
            <label className="field"><span>Customer phone</span><input name="customer_phone" autoComplete="tel" type="tel" value={form.customer_phone} onChange={(e) => update('customer_phone', e.target.value)} /></label>
            <label className="field"><span>Customer email</span><input name="customer_email" autoComplete="email" type="email" maxLength={254} value={form.customer_email} onChange={(e) => update('customer_email', e.target.value)} /></label>
            <label className="field"><span>Customer GSTIN</span><input name="customer_gstin" autoComplete="off" spellCheck={false} maxLength={15} value={form.customer_gstin} onChange={(e) => update('customer_gstin', e.target.value.toUpperCase())} /></label>
            <label className="field"><span>City</span><input name="customer_city" autoComplete="address-level2" maxLength={120} value={form.customer_city} onChange={(e) => update('customer_city', e.target.value)} /></label>
            <label className="field"><span>State</span><input name="customer_state" autoComplete="address-level1" maxLength={120} value={form.customer_state} onChange={(e) => update('customer_state', e.target.value)} /></label>
            <label className="field"><span>PIN code</span><input name="customer_pin_code" inputMode="numeric" pattern="[0-9]{6}" title="Enter a six-digit PIN code" autoComplete="postal-code" maxLength={6} value={form.customer_pin_code} onChange={(e) => update('customer_pin_code', e.target.value)} /></label>
            {needsPlaceOfSupply && <label className="field"><span id="place-of-supply-label">Place of supply *</span><select name="place_of_supply" aria-labelledby="place-of-supply-label" required value={form.place_of_supply} onChange={(e) => update('place_of_supply', e.target.value)}><option value="">Select state or territory</option>{gstStates.map(({ code }) => <option key={code} value={code}>{placeOfSupplyLabel(code)}</option>)}</select><small>Choose the transaction's place of supply. The recipient GSTIN state alone may not identify it.</small></label>}
            <label className="field field-wide"><span>Customer address</span><textarea name="customer_address" autoComplete="street-address" rows={2} maxLength={500} value={form.customer_address} onChange={(e) => update('customer_address', e.target.value)} /></label>
          </div></section>}
          <section className={`form-panel line-items-panel${quickMode ? ' pos-line-items-panel' : ''}`} aria-labelledby="line-items-title">
            {quickMode ? <>
              <section className="pos-product-browser" aria-labelledby="pos-products-title">
                <div className="pos-section-heading"><div><span className="pos-overline">PRODUCTS</span><h2 id="pos-products-title">Add items to this sale</h2></div><span className="pos-key-hint"><kbd>F2</kbd> Search</span></div>
                <label className="field pos-product-search"><span className="sr-only">Search products by name or item code</span><span className="pos-search-icon" aria-hidden="true">⌕</span><input ref={catalogueSearchInputRef} type="search" aria-label="Search products" placeholder="Search products by name or item code…" value={catalogueQuery} onChange={(event) => setCatalogueQuery(event.target.value)} /><kbd>/</kbd></label>
                {catalogueError && <p className="notice notice-error" role="alert">{catalogueError} <button type="button" className="text-button" onClick={() => void loadCatalogue(0, false, catalogueQuery)}>Try again</button></p>}
                {catalogueLoading ? <p className="pos-search-state" role="status">Searching saved products…</p> : catalogueItems.length ? <div className="pos-product-results" aria-label="Product search results">{catalogueItems.map((item) => <article className="pos-product-card" key={item.id}><div className="pos-product-copy"><strong>{item.name}</strong>{item.sku && <small>Code {item.sku}</small>}<span>{money(item.unit_price)} <i aria-hidden="true">·</i> {item.tax_category === 'taxable' ? `${item.tax_rate}% GST` : item.tax_category.replaceAll('_', ' ')}</span></div><button type="button" className="button button-secondary pos-add-product" onClick={() => addCatalogueItem(item)} aria-label={`Add ${item.name} to sale`}><span aria-hidden="true">+</span><span>Add</span></button></article>)}</div> : <p className="pos-search-state">{catalogueQuery ? 'No active products match that search.' : 'No active catalogue products yet. Add a manual item below.'}</p>}
                {!catalogueLoading && catalogueNextOffset !== null && <button type="button" className="button button-secondary pos-load-more" disabled={catalogueLoadingMore} onClick={() => void loadCatalogue(catalogueNextOffset, true, catalogueQuery)}>{catalogueLoadingMore ? 'Loading…' : 'Load more products'}</button>}
                <details className="pos-keyboard-help"><summary>Keyboard shortcuts</summary><div><span><kbd>/</kbd> or <kbd>F2</kbd> Search items</span><span><kbd>F4</kbd> Focus payment</span><span><kbd>Ctrl</kbd> + <kbd>Enter</kbd> Review checkout</span><span><kbd>Esc</kbd> Unfocus search</span></div></details>
              </section>
              <section className="pos-cart-panel" aria-labelledby="pos-cart-title"><div className="pos-section-heading"><div><span className="pos-overline">CURRENT SALE</span><h2 id="pos-cart-title">Cart <span className="pos-cart-count">{form.lines.filter((line) => line.description.trim() && line.quantity.trim() !== '0').length}</span></h2></div></div>
                {form.lines.some((line) => line.origin === 'catalogue') ? <ul className="pos-cart-list">{form.lines.map((line, index) => line.origin === 'catalogue' ? <li className="pos-cart-line" key={`${line.catalogueId ?? line.description}-${index}`}>
                  <div className="pos-cart-item-heading"><div><strong>{line.description}</strong><span>{line.tax_category === 'taxable' ? `${line.tax_rate}% GST` : line.tax_category.replaceAll('_', ' ')}</span></div><button type="button" className="text-button pos-remove-cart-line" aria-label={`Remove ${line.description} from cart`} onClick={() => update('lines', form.lines.filter((_, lineIndex) => lineIndex !== index))}>Remove</button></div>
                  <div className="pos-cart-line-controls">
                    <div className="catalogue-quantity-control"><button type="button" aria-label={`Remove one ${line.description}`} onClick={() => { const next = quantityStep(line.quantity, -1); if (!next) update('lines', form.lines.filter((_, lineIndex) => lineIndex !== index)); else updateLine(index, 'quantity', next) }}>−</button><label><span className="sr-only">Quantity for {line.description}</span><input inputMode="decimal" value={line.quantity} onChange={(event) => updateLine(index, 'quantity', event.target.value)} /></label><button type="button" aria-label={`Add one ${line.description}`} onClick={() => { const next = quantityStep(line.quantity, 1); if (next) updateLine(index, 'quantity', next) }}>+</button></div>
                    <label className="pos-cart-rate"><span>Rate (₹)</span><input aria-label={`Rate for ${line.description}`} inputMode="decimal" value={line.unit_price} onChange={(event) => updateCatalogueRate(index, event.target.value)} /></label>
                    <div className="catalogue-discount-fields"><label><span className="sr-only">Discount type for {line.description}</span><select aria-label={`Discount type for ${line.description}`} value={line.discount_type} onChange={(event) => updateLine(index, 'discount_type', event.target.value)}><option value="none">No discount</option><option value="amount">Fixed</option><option value="percent">Percent</option></select></label><label className="catalogue-discount-value"><span className="sr-only">Discount amount or percentage for {line.description}</span><input aria-label={`Discount value for ${line.description}`} inputMode="decimal" value={line.discount_value} disabled={line.discount_type === 'none'} onChange={(event) => updateLine(index, 'discount_value', event.target.value)} /><span aria-hidden="true">{line.discount_type === 'percent' ? '%' : '₹'}</span></label></div>
                    <small className="pos-saved-rate-note">{line.cataloguePriceOverride ? 'Custom invoice rate; catalogue price is unchanged.' : 'Starts at the current catalogue price. You can change it for this invoice.'}</small>
                  </div>
                </li> : null)}</ul> : <div className="pos-cart-empty"><span aria-hidden="true">＋</span><p>Your sale is empty</p><small>Search for a saved product above, or add a manual item below.</small></div>}
              </section>
            </> : <section className="catalogue-quick-pick" aria-label="Available catalogue items">
              <h3>Available products</h3>
              {catalogueLoading && <p className="catalogue-search-state" role="status">Loading products…</p>}
              {catalogueError && <p className="notice notice-error catalogue-search-error" role="alert">{catalogueError} <button type="button" className="text-button" onClick={() => void loadCatalogue()}>Try again</button></p>}
              {!catalogueLoading && !catalogueError && catalogueItems.length === 0 && <p className="catalogue-search-state">No active saved products yet. You can still add a manual line.</p>}
              {catalogueItems.length > 0 && <ul className="catalogue-quick-list">{catalogueItems.map((item) => {
                const lineIndex = form.lines.findIndex((entry) => entry.catalogueId === item.id)
                const line = lineIndex >= 0 ? form.lines[lineIndex] : undefined
                const quantity = line?.quantity ?? '0'
                return <li className="catalogue-quick-item" key={item.id}>
                  <div className="catalogue-quick-details"><strong>{item.name}</strong>{item.sku && <small>{item.sku}</small>}<span>{money(item.unit_price)} · {item.tax_category === 'taxable' ? `${item.tax_rate}% GST` : item.tax_category.replaceAll('_', ' ')}</span></div>
                  <div className={`catalogue-quick-controls${line ? ' has-selection' : ''}`}>
                    {line && <div className="catalogue-discount-control" role="group" aria-label={`Invoice discount for ${item.name}`}>
                      <span className="catalogue-discount-label">Discount</span>
                      <div className="catalogue-discount-fields">
                        <select aria-label={`Discount type for ${item.name}`} value={line.discount_type} onChange={(event) => updateLine(lineIndex, 'discount_type', event.target.value)}><option value="none">No discount</option><option value="amount">Fixed amount</option><option value="percent">Percentage</option></select>
                        <span className="catalogue-discount-value"><input aria-label={`Discount value for ${item.name}`} inputMode="decimal" value={line.discount_value} disabled={line.discount_type === 'none'} onChange={(event) => updateLine(lineIndex, 'discount_value', event.target.value)} /><span aria-hidden="true">{line.discount_type === 'percent' ? '%' : '₹'}</span></span>
                      </div>
                    </div>}
                    <div className="catalogue-quantity-control"><button type="button" aria-label={`Remove one ${item.name}`} disabled={!line} onClick={() => removeCatalogueUnit(item)}>-</button><output aria-label={`${item.name} quantity`}>{quantity}</output><button type="button" aria-label={`Add one ${item.name}`} onClick={() => addCatalogueItem(item)}>+</button></div>
                  </div>
                </li>
              })}</ul>}
              {!catalogueLoading && catalogueNextOffset !== null && <button type="button" className="text-button catalogue-load-more" disabled={catalogueLoadingMore} onClick={() => void loadCatalogue(catalogueNextOffset, true)}>{catalogueLoadingMore ? 'Loading…' : 'Load more products'}</button>}
            </section>}
            <div className="section-heading pos-manual-heading"><div className="form-panel-heading"><div><h2 id="line-items-title">{quickMode ? 'One-off items' : 'Manual line items'}</h2><p className="muted">{quickMode ? 'For products not saved in your catalogue.' : 'Catalogue products stay above. Add a manual line for anything not saved there.'}</p></div></div><button type="button" className="button button-secondary add-line-button" onClick={() => update('lines', [...form.lines, emptyLine()])}><span aria-hidden="true">+</span> {quickMode ? 'Add one-off item' : 'Add manual line'}</button></div>
            <p className="line-grid-scroll-hint">Swipe horizontally to reach every item field.</p>
            <div className="line-grid-scroll" role="region" aria-label="Invoice line items" tabIndex={0}>
              {manualLineEntries.length > 0 && <div className="invoice-line-grid invoice-line-grid-header" aria-hidden="true"><span>Item</span><span>Qty</span><span>Rate</span><span>Discount</span><span>Tax category / rate</span></div>}
              {manualLineEntries.length === 0 && <p className="manual-lines-empty">No manual items added. Products selected above are included in the invoice totals.</p>}
              {manualLineEntries.map(({ line, index }) => <fieldset className="invoice-line-grid invoice-line-grid-row" key={index}><legend className="sr-only">Line {index + 1}</legend>
                <label className="field line-grid-cell"><span className="line-grid-label">Description * <span className={`line-origin-pill line-origin-${line.origin ?? 'manual'}`}>{line.origin === 'catalogue' ? 'Saved item' : line.origin === 'saved' ? 'Saved invoice line' : 'Manual item'}</span></span><input name={`lines.${index}.description`} aria-label={`Description *, line ${index + 1}`} required maxLength={240} placeholder="Item description" value={line.description} onChange={(e) => updateLine(index, 'description', e.target.value)} /></label>
                <label className="field line-grid-cell"><span className="line-grid-label">Qty</span><input name={`lines.${index}.quantity`} aria-label={`Quantity *, line ${index + 1}`} required inputMode="decimal" value={line.quantity} onChange={(e) => updateLine(index, 'quantity', e.target.value)} /></label>
                <label className="field line-grid-cell"><span className="line-grid-label">Rate (₹)</span><input name={`lines.${index}.unit_price`} aria-label={`Unit price (₹) *, line ${index + 1}`} required inputMode="decimal" value={line.unit_price} onChange={(e) => updateLine(index, 'unit_price', e.target.value)} /></label>
                <div className="field line-grid-cell line-discount-cell"><span className="line-grid-label">Discount</span><div className="discount-control"><select name={`lines.${index}.discount_type`} aria-label="Discount" value={line.discount_type} onChange={(e) => updateLine(index, 'discount_type', e.target.value)}><option value="none">None</option><option value="amount">Fixed</option><option value="percent">Percent</option></select><label className="discount-value"><span className="sr-only">Discount value</span><input name={`lines.${index}.discount_value`} aria-label="Discount value" inputMode="decimal" value={line.discount_value} disabled={line.discount_type === 'none'} onChange={(e) => updateLine(index, 'discount_value', e.target.value)} /><span aria-hidden="true">{line.discount_type === 'percent' ? '%' : '₹'}</span></label></div></div>
                <div className="field line-grid-cell line-tax-cell"><span className="line-grid-label">Tax category and rate</span><div className="tax-control"><select name={`lines.${index}.tax_category`} aria-label={`Tax category, line ${index + 1}`} value={line.tax_category} onChange={(e) => { const category = e.target.value; updateLine(index, 'tax_category', category); if (category !== 'taxable') updateLine(index, 'tax_rate', '0.00') }}><option value="taxable">Taxable</option><option value="exempt">Exempt</option><option value="nil_rated">Nil rated</option><option value="non_gst">Non-GST</option><option value="zero_rated">Zero rated</option></select><label className="tax-rate-control"><span className="sr-only">Tax rate, line {index + 1}</span><input name={`lines.${index}.tax_rate`} aria-label={`Tax rate, line ${index + 1}`} inputMode="decimal" value={line.tax_rate} disabled={line.tax_category !== 'taxable'} onChange={(e) => updateLine(index, 'tax_rate', e.target.value)} /><span aria-hidden="true">%</span></label></div></div>
                {form.lines.length > 1 && <div className="line-grid-action"><button type="button" className="remove-line-button" aria-label={`Remove line ${index + 1}`} onClick={() => update('lines', form.lines.filter((_, i) => i !== index))}><span aria-hidden="true">×</span> Remove line</button></div>}
              </fieldset>)}
            </div>
          </section>
        </fieldset>
      </form>
      <aside ref={checkoutRef} className={`invoice-summary-column${quickMode ? ' pos-checkout-column' : ''}`} aria-label="Invoice summary and actions">
        {calculated ? <Totals calculated={calculated} /> : <section className="summary-prompt"><span className="summary-prompt-mark" aria-hidden="true">₹</span><h2>Totals appear here</h2><p>Preview to see the server-calculated subtotal, discounts, taxes, and amount due.</p></section>}
        <div className="invoice-action-panel"><button type="button" className="button button-secondary" disabled={saving || immutable} onClick={() => void preview()}>{saving ? 'Updating…' : 'Preview totals'}</button><button type="submit" form="invoice-editor" className="button button-secondary" disabled={saving || immutable}>{saving ? 'Saving…' : 'Save draft'}</button>
          {quickMode ? <section className="pos-checkout-form" aria-labelledby="pos-checkout-title"><div className="pos-checkout-heading"><div><span className="pos-overline">CHECKOUT</span><h2 id="pos-checkout-title">Payment</h2></div><kbd>F4</kbd></div><label className="field"><span>Amount received <small>(leave blank for unpaid)</small></span><input id="pos-payment-amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={paymentAmount} disabled={saving || immutable} onChange={(event) => setPaymentAmount(event.target.value)} /></label><label className="field"><span>Payment method</span><select value={paymentMethod} disabled={saving || immutable} onChange={(event) => setPaymentMethod(event.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="other">Other</option></select></label><label className="field"><span>Reference <small>(optional)</small></span><input maxLength={120} autoComplete="off" value={paymentReference} disabled={saving || immutable} onChange={(event) => setPaymentReference(event.target.value)} /></label>{calculated && checkoutDue && <div className="pos-checkout-due"><span>Due after this payment</span><strong>{checkoutDue}</strong></div>}<button type="button" className="button button-primary pos-complete-sale" disabled={saving || immutable || !invoiceId || !calculated} onClick={() => void requestFinalize()}>{saving ? 'Processing…' : 'Review sale & finalize'}</button><p>Review and confirm before a number is assigned. The invoice is then locked.</p></section> : <><button type="button" className="button button-primary" disabled={saving || immutable || !invoiceId} onClick={() => void requestFinalize()}>{saving ? 'Working…' : 'Review & finalize'}</button><p>Finalization assigns a number and locks the invoice for editing.</p></>}
        </div>
      </aside>
    </div>
    {confirm && <div className="modal-backdrop"><section ref={finalizeDialog} className="card confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title"><h2 id="confirm-title">{quickMode ? 'Complete this sale?' : 'Finalize this invoice?'}</h2><p>This assigns an invoice number and locks the saved invoice. Check the customer details and server-calculated totals before confirming.</p><Totals calculated={calculated ?? { totals: {}, lines: [], tax_breakdown: [] }} compact />{quickMode && <div className="pos-confirm-payment"><span>Payment to record</span><strong>{paymentAmount.trim() ? money(paymentAmount) : 'None — leave invoice unpaid'}</strong><span>Method</span><strong>{paymentAmount.trim() ? paymentMethod.toUpperCase() : '—'}</strong></div>}<div className="dialog-actions"><button className="button button-secondary" onClick={() => setConfirm(false)} disabled={saving}>Go back</button><button className="button button-primary" onClick={() => void finalize()} disabled={saving}>{saving ? 'Finalizing…' : quickMode ? 'Confirm sale' : 'Confirm finalization'}</button></div></section></div>}
    {quickCustomerOpen && <div className="modal-backdrop"><section ref={quickDialog} className="card catalogue-dialog customer-dialog" role="dialog" aria-modal="true" aria-labelledby="quick-customer-title">
      <div className="detail-panel-heading"><div><h2 id="quick-customer-title">Add new customer</h2><p className="muted">Save the profile and use its copied details on this invoice.</p></div><button className="text-button" type="button" onClick={() => setQuickCustomerOpen(false)} disabled={quickCustomerSaving}>Close</button></div>
      <form className="customer-form" onSubmit={(event) => void createCustomerFromInvoice(event)} aria-busy={quickCustomerSaving}>
        <label className="field customer-form-wide"><span>Full name *</span><input required maxLength={160} value={quickCustomer.name} onChange={(event) => setQuickCustomer({ ...quickCustomer, name: event.target.value })} /></label>
        <label className="field"><span>Phone</span><input type="tel" autoComplete="tel" maxLength={20} value={quickCustomer.phone} onChange={(event) => setQuickCustomer({ ...quickCustomer, phone: event.target.value })} /></label>
        <label className="field"><span>Email</span><input type="email" autoComplete="email" maxLength={254} value={quickCustomer.email} onChange={(event) => setQuickCustomer({ ...quickCustomer, email: event.target.value })} /></label>
        <label className="field customer-form-wide"><span>Billing address</span><textarea rows={2} maxLength={500} value={quickCustomer.address} onChange={(event) => setQuickCustomer({ ...quickCustomer, address: event.target.value })} /></label>
        <label className="field"><span>City</span><input maxLength={120} value={quickCustomer.city} onChange={(event) => setQuickCustomer({ ...quickCustomer, city: event.target.value })} /></label>
        <label className="field"><span>State</span><input maxLength={120} value={quickCustomer.state} onChange={(event) => setQuickCustomer({ ...quickCustomer, state: event.target.value })} /></label>
        <label className="field"><span>Default place of supply</span><select aria-label="Default place of supply" value={quickCustomer.place_of_supply} onChange={(event) => setQuickCustomer({ ...quickCustomer, place_of_supply: event.target.value })}><option value="">Choose when known</option>{gstStates.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select><small>Used as the invoice default. You can change it on each invoice.</small></label>
        <label className="field"><span>PIN code</span><input inputMode="numeric" pattern="[0-9]{6}" title="Enter a six-digit PIN code" maxLength={6} value={quickCustomer.pin_code} onChange={(event) => setQuickCustomer({ ...quickCustomer, pin_code: event.target.value })} /></label>
        <label className="field"><span>GSTIN (optional)</span><input maxLength={15} value={quickCustomer.gstin} onChange={(event) => setQuickCustomer({ ...quickCustomer, gstin: event.target.value.toUpperCase() })} /></label>
        {quickCustomerError && <p className="notice notice-error customer-form-errors" role="alert">{quickCustomerError}</p>}
        <div className="dialog-actions customer-form-actions"><button className="button button-secondary" type="button" onClick={() => setQuickCustomerOpen(false)} disabled={quickCustomerSaving}>Cancel</button><button className="button button-primary" type="submit" disabled={quickCustomerSaving}>{quickCustomerSaving ? 'Saving…' : 'Save and select'}</button></div>
      </form>
    </section></div>}
  </Workspace>
}

export function QuickBillingPage() {
  return <BillingPage quickMode />
}

function Totals({ calculated, compact = false }: { calculated: Pick<Calculated, 'totals' | 'tax_breakdown'>; compact?: boolean }) {
  return <section className={`card totals-card${compact ? ' totals-compact' : ''}`} aria-label="Server calculated totals"><h2>Invoice totals</h2><p className="muted">Calculated by VyaparDesk</p><dl>{Object.entries(totalLabels).filter(([key]) => key in calculated.totals).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(calculated.totals[key])}</dd></div>)}</dl></section>
}

export function InvoiceHistoryPage() {
  const [items, setItems] = useState<Invoice[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [filter, setFilter] = useState(''); const [query, setQuery] = useState('')
  const historyRequest = useRef(0)
  async function load() {
    const request = ++historyRequest.current
    setLoading(true); setError('')
    try {
      const suffix = filter ? `?status=${filter}` : ''
      const result = await apiRequest<Invoice[]>(`invoices/${suffix}`)
      if (request === historyRequest.current) setItems(result)
    } catch (e) { if (request === historyRequest.current) setError(apiMessage(e)) }
    finally { if (request === historyRequest.current) setLoading(false) }
  }
  useEffect(() => { void load() }, [filter])
  const visible = useMemo(() => items.filter((invoice) => `${invoice.invoice_number ?? ''} ${invoice.customer.name}`.toLowerCase().includes(query.toLowerCase())), [items, query])
  return <Workspace title="Invoice history" description="Find a saved draft or review a finalized invoice." actions={<Link className="button button-primary" to="/billing">Create invoice</Link>}>
    <div className="history-toolbar"><label className="field history-search"><span>Search by number or customer</span><input name="invoice_search" aria-label="Search by number or customer" type="search" placeholder="Number or customer…" value={query} onChange={(e) => setQuery(e.target.value)} /></label><label className="field"><span>Invoice status</span><select name="invoice_status" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">All statuses</option><option value="draft">Draft</option><option value="finalized">Finalized</option><option value="cancelled">Cancelled</option></select></label><details className="csv-export"><summary>Export invoices to CSV</summary><CsvExportForm /></details></div>
    {error && <p className="notice notice-error" role="alert">{error} <button type="button" className="text-button" onClick={() => void load()}>Try again</button></p>}
    {!loading && !error && <p className="result-count" aria-live="polite">{visible.length} {visible.length === 1 ? 'invoice' : 'invoices'}</p>}
    {loading ? <div className="loading-line" aria-live="polite">Loading invoices…</div> : error ? null : visible.length === 0 ? <div className="empty-state"><div className="empty-mark" aria-hidden="true">↗</div><h2>{query || filter ? 'No invoices found' : 'No invoices yet'}</h2><p>{query || filter ? 'Try a different number, customer, or status.' : 'Your saved drafts and finalized invoices will appear here.'}</p>{!query && !filter && <Link className="button button-primary" to="/billing">Create the first invoice</Link>}</div> : <div className="invoice-table-scroll"><table className="invoice-table"><thead><tr><th scope="col">Invoice</th><th scope="col">Customer</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col" className="numeric-cell">Total</th><th scope="col"><span className="sr-only">Open invoice</span></th></tr></thead><tbody>{visible.map((invoice) => <tr key={invoice.id}><td data-label="Invoice"><Link className="invoice-number-link" to={`/invoices/${invoice.id}`}>{invoice.invoice_number ?? 'Draft invoice'}</Link></td><td data-label="Customer"><Link className="invoice-customer-link" to={`/invoices/${invoice.id}`}>{invoice.customer.name}</Link></td><td data-label="Date">{formatDate(invoice.invoice_date)}</td><td data-label="Status"><span className={`status-pill status-${invoice.status}`}>{invoice.status}</span></td><td data-label="Total" className="numeric-cell">{money(invoice.totals.grand_total)}</td><td className="invoice-open-cell"><Link to={`/invoices/${invoice.id}`} aria-label="Open details for this invoice" className="row-open-link">Open <span aria-hidden="true">→</span></Link></td></tr>)}</tbody></table></div>}
  </Workspace>
}

function CsvExportForm() {
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function exportCsv(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const response = await fetch(`/api/invoices/export.csv?start_date=${start}&end_date=${end}`, { credentials: 'include' })
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { detail?: string }
        throw new Error(body.detail ?? `Export failed (${response.status}).`)
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = `vyapardesk-invoices-${start}-to-${end}.csv`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setError(apiMessage(e)) }
    finally { setBusy(false) }
  }
  return <div className="csv-export-body"><form className="csv-export-form" onSubmit={exportCsv}><label className="field"><span>From date</span><input name="export_start_date" required type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label><label className="field"><span>To date</span><input name="export_end_date" required type="date" min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} /></label><button className="button button-secondary" disabled={busy}>{busy ? 'Preparing…' : 'Download CSV'}</button></form>{error && <p role="alert" className="notice notice-error">{error}</p>}</div>
}

export function InvoiceDetailPage() {
  const { invoiceId = '' } = useParams(); const location = useLocation(); const checkoutNotice = (location.state as { checkoutNotice?: string } | null)?.checkoutNotice; const [invoice, setInvoice] = useState<Invoice | null>(null); const [loading, setLoading] = useState(true); const [error, setError] = useState('')
  useEffect(() => { apiRequest<Invoice>(`invoices/${invoiceId}/`).then(setInvoice).catch((e) => setError(apiMessage(e))).finally(() => setLoading(false)) }, [invoiceId])
  const data = invoice?.finalized_snapshot as unknown as PrintableSnapshot | undefined
  const shown = invoice?.status === 'draft' ? invoice : data ?? invoice
  return <Workspace title={invoice?.invoice_number ?? 'Invoice details'} description={shown ? `${shown.customer.name} · ${formatDate(shown.invoice_date)}` : 'Saved invoice record'} actions={invoice?.status === 'draft' ? <Link className="button button-primary" to={`/billing?draft=${invoice.id}`}>Edit draft</Link> : undefined}>
    <Link className="back-link" to="/invoices"><span aria-hidden="true">←</span> Invoice history</Link>
    {checkoutNotice && <p className={`notice ${checkoutNotice.includes('not confirmed') ? 'notice-error' : 'notice-success'}`} role="status">{checkoutNotice}</p>}
    {loading ? <div className="loading-line" aria-live="polite">Loading invoice…</div> : error ? <p role="alert" className="notice notice-error">{error}</p> : invoice && shown ? <div className="invoice-detail-layout">
      <div className="invoice-detail-main">
        <section className="detail-customer-panel"><div className="detail-panel-heading"><div><span className="detail-overline">Billed to</span><h2>{shown.customer.name}</h2></div><span className={`status-pill status-${invoice.status}`}>{invoice.status}</span></div><div className="customer-facts">{shown.customer.address && <p>{shown.customer.address}</p>}{[shown.customer.city, shown.customer.state, shown.customer.pin_code].filter(Boolean).length > 0 && <p>{[shown.customer.city, shown.customer.state, shown.customer.pin_code].filter(Boolean).join(', ')}</p>}{shown.customer.phone && <p>{shown.customer.phone}</p>}{shown.customer.email && <p>{shown.customer.email}</p>}{shown.customer.gstin && <p>GSTIN: {shown.customer.gstin}</p>}</div>{shown.pricing_mode && <p className="detail-note">Pricing: {shown.pricing_mode === 'tax_inclusive' ? 'Tax inclusive' : 'Tax exclusive'}</p>}</section>
        <section className="detail-lines-panel" aria-labelledby="detail-lines-title"><div className="detail-panel-heading"><div><span className="detail-overline">Invoice contents</span><h2 id="detail-lines-title">Line items</h2></div><span className="item-count">{shown.lines.length} {shown.lines.length === 1 ? 'item' : 'items'}</span></div><div className="invoice-table-scroll"><table className="detail-lines-table"><thead><tr><th scope="col">Description</th><th scope="col" className="numeric-cell">Qty</th><th scope="col" className="numeric-cell">Rate</th><th scope="col">Tax category</th><th scope="col" className="numeric-cell">Tax rate</th><th scope="col" className="numeric-cell">Line total</th></tr></thead><tbody>{shown.lines.map((line, i) => <tr key={i}><td data-label="Description">{line.description}</td><td data-label="Qty" className="numeric-cell">{formatDecimal(line.quantity)}</td><td data-label="Rate" className="numeric-cell">{money(line.unit_price)}</td><td data-label="Tax category">{line.tax_category.replaceAll('_', ' ')}</td><td data-label="Tax rate" className="numeric-cell">{formatDecimal(line.tax_rate)}%</td><td data-label="Line total" className="numeric-cell">{money(line.line_total)}</td></tr>)}</tbody></table></div></section>
        <PaymentPanel invoiceId={invoice.id} invoiceStatus={invoice.status} />
      </div>
      <aside className="invoice-detail-aside" aria-label="Invoice totals and actions">
        <div className="detail-status-panel"><span className="detail-overline">Invoice status</span><strong className={`status-title status-title-${invoice.status}`}>{invoice.status}</strong><span>{formatDate(shown.invoice_date)}</span>{invoice.invoice_number && <code>{invoice.invoice_number}</code>}</div>
        <Totals calculated={{ totals: shown.totals, tax_breakdown: invoice.tax_breakdown }} />
        {invoice.finalized_snapshot && <PrintControls snapshot={data!} cancellation={invoice.cancellation} />}
        {invoice.status === 'finalized' && <CancellationForm invoice={invoice} onCancelled={setInvoice} />}
        {invoice.cancellation && <section className="cancellation-summary"><h2>Cancellation record</h2><p role="status">Cancelled: {invoice.cancellation.reason}</p>{invoice.cancellation.replacement_invoice && <Link to={`/invoices/${invoice.cancellation.replacement_invoice}`}>Open replacement invoice <span aria-hidden="true">→</span></Link>}</section>}
      </aside>
    </div> : null}
  </Workspace>
}

function CancellationForm({ invoice, onCancelled }: { invoice: Invoice; onCancelled: (invoice: Invoice) => void }) {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState(''); const [replacement, setReplacement] = useState(''); const [options, setOptions] = useState<Invoice[]>([]); const [error, setError] = useState(''); const [saving, setSaving] = useState(false)
  useEffect(() => { if (open) void apiRequest<Invoice[]>('invoices/?status=finalized').then((list) => setOptions(list.filter((entry) => entry.id !== invoice.id))).catch((e) => setError(apiMessage(e))) }, [open, invoice.id])
  async function cancel(event: FormEvent) { event.preventDefault(); setSaving(true); setError(''); try { const token = await getCsrfToken(); const body: { reason: string; replacement_invoice?: string } = { reason }; if (replacement) body.replacement_invoice = replacement; onCancelled(await apiRequest<Invoice>(`invoices/${invoice.id}/cancel/`, { method: 'POST', headers: { 'X-CSRFToken': token }, body: JSON.stringify(body) })); setOpen(false) } catch (e) { setError(apiMessage(e)) } finally { setSaving(false) } }
  return <section className="card cancellation-card"><div className="section-heading"><div><h2>Cancellation</h2><p className="muted">Cancellation does not create a refund.</p></div>{!open && <button className="button button-secondary" onClick={() => setOpen(true)}>Cancel invoice</button>}</div>{open && <form className="form-grid" onSubmit={cancel}><label className="field field-wide"><span>Reason *</span><textarea name="reason" required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label><label className="field field-wide"><span>Replacement invoice (optional)</span><select name="replacement_invoice" value={replacement} onChange={(e) => setReplacement(e.target.value)}><option value="">No replacement</option>{options.map((item) => <option key={item.id} value={item.id}>{item.invoice_number} · {item.customer.name}</option>)}</select></label>{error && <p role="alert" className="notice notice-error field-wide">{error}</p>}<div className="field-wide dialog-actions"><button type="button" className="button button-secondary" onClick={() => setOpen(false)} disabled={saving}>Keep invoice</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Cancelling…' : 'Confirm cancellation'}</button></div></form>}</section>
}
