import { useDialogFocus } from '../useDialogFocus'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, apiRequest, getCsrfToken } from '../api'
import { formatRupees } from '../formatting'
import { Workspace } from './BillingPages'

type CatalogueItem = {
  id: string
  name: string
  sku: string
  unit_price: string
  tax_category: string
  tax_rate: string
  is_active: boolean
}
type CataloguePageData = { count: number; next_offset: number | null; results: CatalogueItem[] }
type ShopSettingsResponse = { configured: boolean; shop: { is_gst_registered: boolean } | null }
type ItemForm = Omit<CatalogueItem, 'id'>

const blankForm = (): ItemForm => ({
  name: '', sku: '', unit_price: '', tax_category: '', tax_rate: '0.00', is_active: true,
})
const categories = [
  ['taxable', 'Taxable'], ['exempt', 'Exempt'], ['nil_rated', 'Nil rated'],
  ['non_gst', 'Non-GST'], ['zero_rated', 'Zero rated'],
]

function errorMessages(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [error instanceof Error ? error.message : 'The request could not be completed.']
  const messages: string[] = []
  const visit = (value: unknown, path = '') => {
    if (typeof value === 'string') messages.push(path ? `${path}: ${value}` : value)
    else if (Array.isArray(value)) value.forEach((entry) => visit(entry, path))
    else if (value && typeof value === 'object') Object.entries(value).forEach(([key, entry]) => visit(entry, path ? `${path}.${key}` : key))
  }
  visit(error.payload)
  return messages.length ? messages : [error.message]
}

export function ItemCataloguePage() {
  const [items, setItems] = useState<CatalogueItem[]>([])
  const [count, setCount] = useState(0)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'true' | 'false' | 'all'>('true')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [settingsLoading, setSettingsLoading] = useState(true)
  const [gstRegistered, setGstRegistered] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<CatalogueItem | null>(null)
  const [form, setForm] = useState<ItemForm>(blankForm)
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [confirming, setConfirming] = useState<CatalogueItem | null>(null)
  const [changingStatus, setChangingStatus] = useState(false)
  const itemDialog = useDialogFocus(formOpen, () => { if (!saving) setFormOpen(false) })
  const itemStatusDialog = useDialogFocus(Boolean(confirming), () => { if (!changingStatus) setConfirming(null) })
  const savingRef = useRef(false)
  const statusChangeRef = useRef(false)
  const requestSerial = useRef(0)

  async function load(offset = 0, append = false) {
    const requestId = ++requestSerial.current
    if (append) setLoadingMore(true)
    else { setLoading(true); setError('') }
    try {
      const params = new URLSearchParams({ active: status, limit: '50', offset: String(offset) })
      if (query.trim()) params.set('search', query.trim())
      const page = await apiRequest<CataloguePageData>(`items/?${params.toString()}`)
      if (requestId !== requestSerial.current) return
      setItems((current) => append ? [...current, ...page.results] : page.results)
      setCount(page.count)
      setNextOffset(page.next_offset)
    } catch (reason) {
      if (requestId !== requestSerial.current) return
      setError(errorMessages(reason).join(' '))
    } finally {
      if (requestId === requestSerial.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 220)
    return () => window.clearTimeout(timer)
  }, [query, status])

  useEffect(() => {
    apiRequest<ShopSettingsResponse>('shop/settings/')
      .then((result) => setGstRegistered(Boolean(result.shop?.is_gst_registered)))
      .catch((reason) => setError(errorMessages(reason).join(' ')))
      .finally(() => setSettingsLoading(false))
  }, [])

  function openCreate() {
    if (settingsLoading) return
    setEditing(null); setForm(blankForm()); setFormErrors([]); setFormOpen(true)
  }
  function openEdit(item: CatalogueItem) {
    setEditing(item)
    setForm({ name: item.name, sku: item.sku, unit_price: item.unit_price, tax_category: item.tax_category, tax_rate: item.tax_rate, is_active: item.is_active })
    setFormErrors([]); setFormOpen(true)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true); setFormErrors([]); setNotice('')
    try {
      const csrf = await getCsrfToken()
      const saved = await apiRequest<CatalogueItem>(editing ? `items/${editing.id}/` : 'items/', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'X-CSRFToken': csrf },
        body: JSON.stringify({ ...form, sku: form.sku.trim(), name: form.name.trim() }),
      })
      setFormOpen(false)
      setNotice(editing ? 'Item details updated. Existing invoices are unchanged.' : 'Item saved to your catalogue.')
      await load()
      if (saved.is_active && status === 'false') setStatus('all')
    } catch (reason) { setFormErrors(errorMessages(reason)) }
    finally { savingRef.current = false; setSaving(false) }
  }

  async function changeStatus() {
    if (!confirming || statusChangeRef.current) return
    statusChangeRef.current = true
    setChangingStatus(true); setError('')
    try {
      const csrf = await getCsrfToken()
      await apiRequest<CatalogueItem>(`items/${confirming.id}/`, {
        method: 'PATCH', headers: { 'X-CSRFToken': csrf },
        body: JSON.stringify({ is_active: !confirming.is_active }),
      })
      setNotice(confirming.is_active ? 'Item deactivated. Existing invoices are unchanged.' : 'Item reactivated and available for future invoices.')
      setConfirming(null)
      await load()
    } catch (reason) { setError(errorMessages(reason).join(' ')); setConfirming(null) }
    finally { statusChangeRef.current = false; setChangingStatus(false) }
  }

  const availableCategories = categories.filter(([value]) =>
    gstRegistered || !['taxable', 'zero_rated'].includes(value) || (editing && value === form.tax_category),
  )

  return <Workspace title="Items" description="Save your usual selling details for quick invoice entry." actions={<button className="button button-primary" type="button" disabled={settingsLoading} onClick={openCreate}>Add catalogue item</button>}>
    {notice && <p className="notice notice-success" role="status">{notice}</p>}
    {error && <p className="notice notice-error" role="alert">{error} <button className="text-button" type="button" onClick={() => void load()}>Try again</button></p>}
    <section className="catalogue-toolbar" aria-label="Catalogue filters">
      <label className="field catalogue-search"><span>Search items</span><input type="search" name="catalogue_search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or item code…" /></label>
      <label className="field catalogue-status"><span>Show</span><select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="true">Active items</option><option value="false">Inactive items</option><option value="all">All items</option></select></label>
      <p className="catalogue-count" aria-live="polite">{count} {count === 1 ? 'item' : 'items'}</p>
    </section>

    {loading ? <div className="loading-line" aria-live="polite">Loading catalogue…</div> : error && items.length === 0 ? null : items.length === 0 ? <div className="empty-state"><h2>{query ? 'No matching items' : status === 'false' ? 'No inactive items' : 'Your catalogue is empty'}</h2><p>{query ? 'Try another name or item code.' : 'Save the items you sell often. Manual invoice lines remain available at any time.'}</p>{!query && status !== 'false' && <button className="button button-secondary" type="button" onClick={openCreate}>Add your first item</button>}</div> : <div className="catalogue-table-scroll"><table className="catalogue-table"><thead><tr><th scope="col">Item</th><th scope="col">Item code</th><th scope="col" className="numeric-cell">Default price</th><th scope="col">Tax category</th><th scope="col" className="numeric-cell">GST rate</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>{items.map((item) => <tr key={item.id}>
      <td data-label="Item"><strong>{item.name}</strong></td><td data-label="Item code">{item.sku || '—'}</td><td data-label="Default price" className="numeric-cell">{formatRupees(item.unit_price)}</td><td data-label="Tax category">{item.tax_category.replaceAll('_', ' ')}</td><td data-label="GST rate" className="numeric-cell">{item.tax_category === 'taxable' ? `${item.tax_rate}%` : '—'}</td><td data-label="Status"><span className={`status-pill ${item.is_active ? 'status-finalized' : 'status-cancelled'}`}>{item.is_active ? 'Active' : 'Inactive'}</span></td><td data-label="Actions" className="catalogue-actions"><button className="text-button" type="button" onClick={() => openEdit(item)}>Edit</button><button className="text-button" type="button" onClick={() => setConfirming(item)}>{item.is_active ? 'Remove from catalogue' : 'Restore to catalogue'}</button></td>
    </tr>)}</tbody></table></div>}
    {!loading && nextOffset !== null && <div className="catalogue-load-more"><button className="button button-secondary" type="button" disabled={loadingMore} onClick={() => void load(nextOffset, true)}>{loadingMore ? 'Loading…' : 'Load more items'}</button></div>}

    {formOpen && <div className="modal-backdrop"><section ref={itemDialog} className="card catalogue-dialog" role="dialog" aria-modal="true" aria-labelledby="catalogue-form-title"><div className="detail-panel-heading"><div><h2 id="catalogue-form-title">{editing ? 'Edit catalogue item' : 'Add catalogue item'}</h2><p className="muted">These are defaults for future invoice lines. Existing invoices keep their saved values.</p></div><button className="text-button" type="button" aria-label="Close item form" onClick={() => setFormOpen(false)} disabled={saving}>Close</button></div>
      <form className="catalogue-form" onSubmit={(event) => void save(event)} aria-busy={saving}>
        <label className="field"><span>Item name *</span><input name="item_name" required maxLength={240} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="field"><span>Item code (optional)</span><input name="item_sku" maxLength={80} value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} /></label>
        <label className="field"><span>Default selling price (₹) *</span><input name="item_unit_price" required inputMode="decimal" value={form.unit_price} onChange={(event) => setForm({ ...form, unit_price: event.target.value })} /></label>
        <label className="field"><span>Tax category *</span><select name="item_tax_category" required value={form.tax_category} onChange={(event) => setForm({ ...form, tax_category: event.target.value, tax_rate: event.target.value === 'taxable' ? (form.tax_rate === '0.00' ? '18.00' : form.tax_rate) : '0.00' })}><option value="">Select a category</option>{availableCategories.map(([value, label]) => <option key={value} value={value} disabled={!gstRegistered && ['taxable', 'zero_rated'].includes(value)}>{label}</option>)}</select></label>
        <label className="field"><span>GST rate</span><div className="catalogue-rate"><input name="item_tax_rate" inputMode="decimal" disabled={form.tax_category !== 'taxable'} value={form.tax_rate} onChange={(event) => setForm({ ...form, tax_rate: event.target.value })} /><span>%</span></div></label>
        {!gstRegistered && <p className="catalogue-tax-note">This shop is not GST-registered. Choose the appropriate exempt, nil-rated, or non-GST category; GST-charging categories are unavailable.</p>}
        {formErrors.length > 0 && <div role="alert" className="notice notice-error catalogue-form-errors"><strong>Check these details:</strong><ul>{formErrors.map((message, index) => <li key={`${index}-${message}`}>{message}</li>)}</ul></div>}
        <div className="dialog-actions catalogue-form-actions"><button className="button button-secondary" type="button" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save item'}</button></div>
      </form>
    </section></div>}

    {confirming && <div className="modal-backdrop"><section ref={itemStatusDialog} className="card confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="catalogue-status-title"><h2 id="catalogue-status-title">{confirming.is_active ? 'Remove this item from the catalogue?' : 'Restore this item to the catalogue?'}</h2><p>{confirming.is_active ? `${confirming.name} will no longer appear in invoice product selection. Past drafts and finalized invoices keep their saved details.` : `${confirming.name} will become available for future invoices again.`}</p><div className="dialog-actions"><button className="button button-secondary" type="button" onClick={() => setConfirming(null)} disabled={changingStatus}>Keep as is</button><button className="button button-primary" type="button" onClick={() => void changeStatus()} disabled={changingStatus}>{changingStatus ? 'Updating…' : confirming.is_active ? 'Remove item' : 'Restore item'}</button></div></section></div>}
  </Workspace>
}
