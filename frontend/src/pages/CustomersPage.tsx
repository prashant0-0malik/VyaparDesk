import { useDialogFocus } from '../useDialogFocus'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, apiRequest, getCsrfToken } from '../api'
import { Workspace } from './BillingPages'
import { gstStates } from '../gstStates'

type Customer = {
  id: string; name: string; phone: string; email: string; address: string; city: string
  state: string; place_of_supply: string; pin_code: string; gstin: string; is_active: boolean
}
type CustomerPage = { count: number; next_offset: number | null; results: Customer[] }
type CustomerForm = Omit<Customer, 'id' | 'is_active'>
const emptyForm = (): CustomerForm => ({ name: '', phone: '', email: '', address: '', city: '', state: '', place_of_supply: '', pin_code: '', gstin: '' })

function errorsFrom(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [error instanceof Error ? error.message : 'The request could not be completed.']
  const messages: string[] = []
  const visit = (value: unknown, path = '') => {
    if (typeof value === 'string') messages.push(path ? `${path}: ${value}` : value)
    else if (Array.isArray(value)) value.forEach((item) => visit(item, path))
    else if (value && typeof value === 'object') Object.entries(value).forEach(([key, item]) => visit(item, path ? `${path}.${key}` : key))
  }
  visit(error.payload)
  return messages.length ? messages : [error.message]
}

export function CustomersPage() {
  const [rows, setRows] = useState<Customer[]>([])
  const [count, setCount] = useState(0)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<'true' | 'false' | 'all'>('true')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [form, setForm] = useState<CustomerForm>(emptyForm)
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [confirming, setConfirming] = useState<Customer | null>(null)
  const customerDialog = useDialogFocus(dialog, () => { if (!saving) setDialog(false) })
  const customerStatusDialog = useDialogFocus(Boolean(confirming), () => { if (!changing) setConfirming(null) })
  const saveLock = useRef(false)
  const changeLock = useRef(false)
  const serial = useRef(0)

  async function load(offset = 0, append = false) {
    const requestId = ++serial.current
    setLoading(true); setError('')
    try {
      const params = new URLSearchParams({ active, limit: '50', offset: String(offset) })
      if (query.trim()) params.set('search', query.trim())
      const result = await apiRequest<CustomerPage>(`customers/?${params}`)
      if (requestId !== serial.current) return
      setRows((current) => append ? [...current, ...result.results] : result.results)
      setCount(result.count); setNextOffset(result.next_offset)
    } catch (reason) {
      if (requestId === serial.current) setError(errorsFrom(reason).join(' '))
    } finally { if (requestId === serial.current) setLoading(false) }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 220)
    return () => window.clearTimeout(timer)
  }, [query, active])

  function openNew() { setEditing(null); setForm(emptyForm()); setFormErrors([]); setDialog(true) }
  function openEdit(customer: Customer) {
    setEditing(customer)
    setForm({ name: customer.name, phone: customer.phone, email: customer.email, address: customer.address, city: customer.city, state: customer.state, place_of_supply: customer.place_of_supply, pin_code: customer.pin_code, gstin: customer.gstin })
    setFormErrors([]); setDialog(true)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saveLock.current) return
    saveLock.current = true; setSaving(true); setFormErrors([])
    try {
      const csrf = await getCsrfToken()
      await apiRequest<Customer>(editing ? `customers/${editing.id}/` : 'customers/', {
        method: editing ? 'PATCH' : 'POST', headers: { 'X-CSRFToken': csrf },
        body: JSON.stringify({ ...form, name: form.name.trim(), gstin: form.gstin.trim().toUpperCase() }),
      })
      setDialog(false); setNotice(editing ? 'Customer details saved. Existing invoices remain unchanged.' : 'Customer saved. You can select them on an invoice.')
      await load()
    } catch (reason) { setFormErrors(errorsFrom(reason)) }
    finally { saveLock.current = false; setSaving(false) }
  }

  async function changeStatus() {
    if (!confirming || changeLock.current) return
    changeLock.current = true; setChanging(true); setError('')
    try {
      const csrf = await getCsrfToken()
      const action = confirming.is_active ? 'deactivate' : 'activate'
      await apiRequest<Customer>(`customers/${confirming.id}/${action}/`, { method: 'POST', headers: { 'X-CSRFToken': csrf } })
      setNotice(confirming.is_active ? 'Customer deactivated. Existing invoices retain their customer details.' : 'Customer reactivated and available for new invoices.')
      setConfirming(null); await load()
    } catch (reason) { setError(errorsFrom(reason).join(' ')); setConfirming(null) }
    finally { changeLock.current = false; setChanging(false) }
  }

  return <Workspace title="Customers" description="Keep customer contact details ready for your next invoice." actions={<button className="button button-primary" type="button" onClick={openNew}>Add customer</button>}>
    {notice && <p className="notice notice-success" role="status">{notice}</p>}
    {error && <p className="notice notice-error" role="alert">{error} <button className="text-button" type="button" onClick={() => void load()}>Try again</button></p>}
    <section className="catalogue-toolbar customer-toolbar" aria-label="Customer filters">
      <label className="field catalogue-search"><span>Search customers</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, phone, email or GSTIN…" /></label>
      <label className="field catalogue-status"><span>Show</span><select value={active} onChange={(event) => setActive(event.target.value as typeof active)}><option value="true">Active customers</option><option value="false">Inactive customers</option><option value="all">All customers</option></select></label>
      <p className="catalogue-count" aria-live="polite">{count} {count === 1 ? 'customer' : 'customers'}</p>
    </section>
    {loading ? <div className="loading-line" role="status">Loading customers…</div> : error && rows.length === 0 ? null : rows.length === 0 ? <div className="empty-state customer-empty-state"><h2>{query ? 'No matching customers' : active === 'false' ? 'No inactive customers' : 'Your customer list is empty'}</h2><p>{query ? 'Try a different name or contact detail.' : 'Save a customer once, then select them when creating an invoice.'}</p>{!query && active !== 'false' && <button className="button button-secondary" type="button" onClick={openNew}>Add your first customer</button>}</div> : <div className="catalogue-table-scroll"><table className="catalogue-table customer-table"><thead><tr><th scope="col">Customer</th><th scope="col">Phone / email</th><th scope="col">Address</th><th scope="col">GSTIN</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>{rows.map((customer) => <tr key={customer.id}>
      <td data-label="Customer"><strong>{customer.name}</strong></td>
      <td data-label="Phone / email">{customer.phone || '—'}{customer.email && <small className="customer-table-secondary">{customer.email}</small>}</td>
      <td data-label="Address">{[customer.address, customer.city, customer.state, customer.pin_code].filter(Boolean).join(', ') || '—'}</td>
      <td data-label="GSTIN">{customer.gstin || '—'}</td>
      <td data-label="Status"><span className={`status-pill ${customer.is_active ? 'status-finalized' : 'status-cancelled'}`}>{customer.is_active ? 'Active' : 'Inactive'}</span></td>
      <td data-label="Actions" className="catalogue-actions"><button className="text-button" type="button" onClick={() => openEdit(customer)}>Edit</button><button className="text-button" type="button" onClick={() => setConfirming(customer)}>{customer.is_active ? 'Deactivate' : 'Reactivate'}</button></td>
    </tr>)}</tbody></table></div>}
    {!loading && nextOffset !== null && <div className="catalogue-load-more"><button className="button button-secondary" type="button" onClick={() => void load(nextOffset, true)}>Load more customers</button></div>}
    {dialog && <div className="modal-backdrop"><section ref={customerDialog} className="card catalogue-dialog customer-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-form-title"><div className="detail-panel-heading"><div><h2 id="customer-form-title">{editing ? 'Edit customer' : 'New customer'}</h2><p className="muted">Invoice details are copied when you select this customer.</p></div><button className="text-button" type="button" onClick={() => setDialog(false)} disabled={saving}>Close</button></div>
      <form className="customer-form" onSubmit={(event) => void save(event)} aria-busy={saving}>
        <label className="field customer-form-wide"><span>Full name *</span><input required maxLength={160} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="field"><span>Phone</span><input type="tel" autoComplete="tel" maxLength={20} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
        <label className="field"><span>Email</span><input type="email" autoComplete="email" maxLength={254} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <label className="field customer-form-wide"><span>Address</span><textarea rows={2} maxLength={500} autoComplete="street-address" value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></label>
        <label className="field"><span>City</span><input maxLength={120} autoComplete="address-level2" value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} /></label>
        <label className="field"><span>State</span><input maxLength={120} autoComplete="address-level1" value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value })} /></label>
        <label className="field"><span>Default place of supply</span><select aria-label="Default place of supply" value={form.place_of_supply} onChange={(event) => setForm({ ...form, place_of_supply: event.target.value })}><option value="">Choose when known</option>{gstStates.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select><small>Used as the invoice default. You can change it on each invoice.</small></label>
        <label className="field"><span>PIN code</span><input inputMode="numeric" pattern="[0-9]{6}" title="Enter a six-digit PIN code" autoComplete="postal-code" maxLength={6} value={form.pin_code} onChange={(event) => setForm({ ...form, pin_code: event.target.value })} /></label>
        <label className="field"><span>GSTIN (optional)</span><input autoComplete="off" spellCheck={false} maxLength={15} value={form.gstin} onChange={(event) => setForm({ ...form, gstin: event.target.value.toUpperCase() })} /></label>
        {formErrors.length > 0 && <div role="alert" className="notice notice-error customer-form-errors"><strong>Check these details:</strong><ul>{formErrors.map((message, i) => <li key={`${i}-${message}`}>{message}</li>)}</ul></div>}
        <div className="dialog-actions customer-form-actions"><button className="button button-secondary" type="button" onClick={() => setDialog(false)} disabled={saving}>Cancel</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save customer'}</button></div>
      </form>
    </section></div>}
    {confirming && <div className="modal-backdrop"><section ref={customerStatusDialog} className="card confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-status-title"><h2 id="customer-status-title">{confirming.is_active ? 'Deactivate this customer?' : 'Reactivate this customer?'}</h2><p>{confirming.is_active ? `${confirming.name} will no longer appear for new invoice selection. Existing invoices are unchanged.` : `${confirming.name} will be available for new invoices again.`}</p><div className="dialog-actions"><button className="button button-secondary" type="button" onClick={() => setConfirming(null)} disabled={changing}>Cancel</button><button className="button button-primary" type="button" onClick={() => void changeStatus()} disabled={changing}>{changing ? 'Updating…' : confirming.is_active ? 'Deactivate customer' : 'Reactivate customer'}</button></div></section></div>}
  </Workspace>
}
