import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiRequest } from '../api'
import { formatDate, formatRupees } from '../formatting'
import { Workspace } from './BillingPages'

type Summary = {
  start_date: string | null
  end_date: string | null
  invoice_counts: { total: number; drafts: number; finalized: number; cancelled: number }
  invoice_values: { finalized: string; cancelled_excluded_from_finalized: string }
  net_amount_collected: string
}
function today() { const value = new Date(); return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}` }
function monthStart() { const value = new Date(); return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-01` }

export function DashboardPage() {
  const navigate = useNavigate()
  const [start, setStart] = useState(monthStart)
  const [end, setEnd] = useState(today)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [shopConfigured, setShopConfigured] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  async function load() {
    setLoading(true); setError('')
    try {
      if (shopConfigured === null) {
        const settings = await apiRequest<{ configured: boolean }>('shop/settings/')
        setShopConfigured(settings.configured)
        if (!settings.configured) {
          navigate('/settings', { replace: true })
          return
        }
      }
      setSummary(await apiRequest<Summary>(`dashboard/summary/?start_date=${start}&end_date=${end}`))
    }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load dashboard.') }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])
  return <Workspace title="Dashboard" description="A clear view of invoice activity and money collected." actions={<Link className="button button-primary" to="/billing">Create invoice</Link>}>
    {shopConfigured === null ? (
      loading
        ? <p className="loading-line" aria-live="polite">Checking your shop setup…</p>
        : error && <div className="notice notice-error" role="alert"><span>{error}</span><button className="text-button" type="button" onClick={() => void load()}>Try again</button></div>
    ) : <>
    <form className="dashboard-filters" onSubmit={(event) => { event.preventDefault(); void load() }} aria-busy={loading}>
      <div className="filter-intro"><strong>Reporting period</strong><span>Choose invoice and collection dates</span></div>
      <label className="field"><span>From</span><input name="start_date" required type="date" max={end} value={start} onChange={(e) => setStart(e.target.value)} /></label>
      <label className="field"><span>To</span><input name="end_date" required type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      <button className="button button-secondary" type="submit" disabled={loading}>{loading ? 'Updating…' : 'Apply dates'}</button>
    </form>
    {error && <div className="notice notice-error" role="alert"><span>{error}</span><button className="text-button" type="button" onClick={() => void load()}>Try again</button></div>}
    {loading && <p className="loading-line" aria-live="polite">Updating summary…</p>}
    {summary && <>
      <section className="overview-section" aria-labelledby="count-title">
        <div className="section-heading"><div><h2 id="count-title">Invoice activity</h2><p className="muted">Grouped by invoice date · {summary.start_date ? formatDate(summary.start_date) : '—'} to {summary.end_date ? formatDate(summary.end_date) : '—'}</p></div><Link className="inline-link" to="/invoices">View invoice history <span aria-hidden="true">→</span></Link></div>
        <div className="metric-rail">
          <div className="metric-cell metric-cell-total"><span>All invoices</span><strong>{summary.invoice_counts.total}</strong></div>
          <div className="metric-cell"><span>Drafts</span><strong>{summary.invoice_counts.drafts}</strong></div>
          <div className="metric-cell"><span>Finalized</span><strong>{summary.invoice_counts.finalized}</strong></div>
          <div className="metric-cell"><span>Cancelled</span><strong>{summary.invoice_counts.cancelled}</strong></div>
        </div>
      </section>
      <section className="overview-section finance-overview" aria-label="Invoice value and collections">
        <article className="finance-panel invoice-value-panel">
          <div className="finance-panel-heading"><div><h2>Invoice value</h2><p className="muted">Finalized value excludes cancelled invoices.</p></div><span className="finance-symbol" aria-hidden="true">₹</span></div>
          <dl className="finance-rows"><div><dt>Finalized invoices</dt><dd>{formatRupees(summary.invoice_values.finalized)}</dd></div><div className="finance-row-muted"><dt>Cancelled invoice value (excluded)</dt><dd>{formatRupees(summary.invoice_values.cancelled_excluded_from_finalized)}</dd></div></dl>
          <p className="finance-footnote">Cancellation preserves the invoice record and does not represent a refund.</p>
        </article>
        <article className="finance-panel collection-panel">
          <div className="finance-panel-heading"><div><h2>Net collected</h2><p className="muted">Payments minus full reversals in this period.</p></div></div>
          <strong className="collection-value">{formatRupees(summary.net_amount_collected)}</strong>
          <p className="finance-footnote">Collections are reported separately from invoice value.</p>
        </article>
      </section>
    </>}
    </>}
  </Workspace>
}
