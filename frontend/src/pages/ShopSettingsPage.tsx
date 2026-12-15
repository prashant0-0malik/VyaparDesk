import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest, getCsrfToken } from '../api'
import { Workspace } from './BillingPages'

type ShopSettings = {
  shop_name: string
  address: string
  phone: string
  email: string
  is_gst_registered: boolean
  gstin: string
}

const emptyShop: ShopSettings = {
  shop_name: '',
  address: '',
  phone: '',
  email: '',
  is_gst_registered: false,
  gstin: '',
}

function messageFor(error: unknown) {
  if (error instanceof Error) return error.message
  return 'Something went wrong. Please try again.'
}

export function ShopSettingsPage() {
  const [form, setForm] = useState<ShopSettings>(emptyShop)
  const [savedForm, setSavedForm] = useState<ShopSettings>(emptyShop)
  const [configured, setConfigured] = useState(false)
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  async function loadSettings() {
    setLoading(true)
    setError(null)
    try {
      const result = await apiRequest<{ configured: boolean; shop: ShopSettings | null }>(
        'shop/settings/',
      )
      const shop = result.shop ?? emptyShop
      setForm(shop)
      setSavedForm(shop)
      setConfigured(result.configured)
      setEditing(!result.configured)
    } catch (loadError) {
      setError(messageFor(loadError))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadSettings()
  }, [])

  function update<K extends keyof ShopSettings>(key: K, value: ShopSettings[K]) {
    setForm((previous) => ({ ...previous, [key]: value }))
    setSuccess(false)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    setSuccess(false)
    try {
      const csrfToken = await getCsrfToken()
      const result = await apiRequest<{ configured: boolean; shop: ShopSettings }>(
        'shop/settings/',
        {
          method: 'PUT',
          headers: { 'X-CSRFToken': csrfToken },
          body: JSON.stringify(form),
        },
      )
      setForm(result.shop)
      setSavedForm(result.shop)
      setConfigured(true)
      setEditing(false)
      setSuccess(true)
    } catch (saveError) {
      setError(messageFor(saveError))
    } finally {
      setSaving(false)
    }
  }

  function cancelEdit() {
    setForm(savedForm)
    setEditing(false)
    setError(null)
    setSuccess(false)
  }

  return (
    <Workspace title="Shop settings" description="Manage the business details saved with finalized invoices.">
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        {success && <p className="notice notice-success" role="status">Shop settings saved.</p>}

        {loading ? (
          <div className="card loading-card" aria-live="polite">Loading shop settings…</div>
        ) : error && !form.shop_name ? (
          <div className="card loading-card">
            <button type="button" className="button button-secondary" onClick={() => void loadSettings()}>
              Try again
            </button>
          </div>
        ) : configured && !editing ? (
          <section className="card shop-summary" aria-labelledby="shop-summary-title">
            <div className="section-heading">
              <div>
                <h2 id="shop-summary-title">Saved business profile</h2>
                <p className="muted">These details appear on your invoices.</p>
              </div>
              <button className="button button-secondary" type="button" onClick={() => { setEditing(true); setSuccess(false) }}>
                Edit shop settings
              </button>
            </div>
            <dl className="shop-summary-grid">
              <div><dt>Shop name</dt><dd>{form.shop_name}</dd></div>
              <div><dt>Address</dt><dd>{form.address || '—'}</dd></div>
              <div><dt>Phone</dt><dd>{form.phone || '—'}</dd></div>
              <div><dt>Email</dt><dd>{form.email || '—'}</dd></div>
              <div><dt>GST registration</dt><dd>{form.is_gst_registered ? 'Registered' : 'Not registered'}</dd></div>
              {form.is_gst_registered && <div><dt>GSTIN</dt><dd>{form.gstin || '—'}</dd></div>}
            </dl>
          </section>
        ) : (
          <form className="card settings-form" onSubmit={save} aria-busy={saving}>
            <div className="form-section">
              <div className="form-section-intro"><h2>Business details</h2><p>These details identify your shop on printed invoices.</p></div>
              <div className="settings-panel"><div className="form-grid">
                <label className="field field-wide">
                  <span>Shop name <b aria-hidden="true">*</b></span>
                  <input
                    name="shop_name"
                    autoComplete="organization"
                    maxLength={160}
                    required
                    value={form.shop_name}
                    onChange={(event) => update('shop_name', event.target.value)}
                  />
                </label>
                <label className="field field-wide">
                  <span>Address</span>
                  <textarea
                    name="address"
                    autoComplete="street-address"
                    maxLength={500}
                    rows={3}
                    value={form.address}
                    onChange={(event) => update('address', event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Phone</span>
                  <input
                    name="phone"
                    autoComplete="tel"
                    maxLength={20}
                    type="tel"
                    value={form.phone}
                    onChange={(event) => update('phone', event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Email</span>
                  <input
                    name="email"
                    autoComplete="email"
                    maxLength={254}
                    type="email"
                    value={form.email}
                    onChange={(event) => update('email', event.target.value)}
                  />
                </label>
              </div></div>
            </div>

            <div className="form-section form-section-separated">
              <div className="form-section-intro"><h2>GST registration</h2><p>Registration details are saved separately from tax calculations.</p></div>
              <div className="settings-panel gst-settings-panel">
              <label className="checkbox-field">
                <input
                  name="is_gst_registered"
                  type="checkbox"
                  checked={form.is_gst_registered}
                  onChange={(event) => update('is_gst_registered', event.target.checked)}
                />
                <span>This shop is registered under GST</span>
              </label>
              {form.is_gst_registered && (
                <label className="field gstin-field">
                  <span>GSTIN <b aria-hidden="true">*</b></span>
                  <input
                    name="gstin"
                    autoComplete="off"
                    maxLength={15}
                    minLength={15}
                    required
                    value={form.gstin}
                    onChange={(event) => update('gstin', event.target.value.toUpperCase())}
                  />
                  <small>Enter the 15-character GSTIN. This checks its format only; it does not verify registration with a government service.</small>
                </label>
              )}
              </div>
            </div>

            <div className="form-footer">
              <p className="muted">Changes apply to new invoices. Finalized invoices keep their saved details.</p>
              <div className="form-actions">
                {configured && <button className="button button-secondary" type="button" onClick={cancelEdit} disabled={saving}>Cancel</button>}
                <button className="button button-primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save shop settings'}
                </button>
              </div>
            </div>
          </form>
        )}
    </Workspace>
  )
}

