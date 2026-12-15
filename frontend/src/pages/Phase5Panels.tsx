import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { apiRequest, getCsrfToken } from '../api'
import { formatDate, formatDecimal, formatRupees } from '../formatting'
import { placeOfSupplyLabel } from '../gstStates'

type PaymentRecord = {
  id: string
  amount: string
  method: string
  reference: string
  received_at: string
  recorded_by: string | null
  reversal: { reason: string; reversed_at: string; reversed_by: string | null } | null
}
type Payments = {
  invoice_id: string
  grand_total: string
  paid_total: string
  balance_due: string
  payment_status: 'unpaid' | 'partially_paid' | 'paid'
  payments: PaymentRecord[]
}
export type PrintableSnapshot = {
  id: string
  invoice_number: string
  invoice_date: string
  pricing_mode: string
  place_of_supply: string
  shop: { shop_name: string; address: string; phone: string; email: string; is_gst_registered: boolean; gstin: string }
  customer: { name: string; address: string; phone: string; email?: string; city?: string; state?: string; pin_code?: string; gstin: string }
  lines: Array<Record<string, string>>
  tax_breakdown: Array<Record<string, string>>
  totals: Record<string, string>
}

function amount(value: string) { return formatRupees(value) }
function isZeroAmount(value: string | undefined) { return value !== undefined && /^-?0+(?:\.0+)?$/.test(value.trim()) }
function discountDisplay(line: Record<string, string>): string {
  if (line.discount_type === 'percent') {
    return amount(line.discount_amount ?? '0.00')
  }
  if (line.discount_type === 'amount') return amount(line.discount_value)
  return '—'
}
function errorText(error: unknown) { return error instanceof Error ? error.message : 'Request failed. Please try again.' }

export function PaymentPanel({ invoiceId, invoiceStatus }: { invoiceId: string; invoiceStatus: string }) {
  const [data, setData] = useState<Payments | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [amountValue, setAmountValue] = useState('')
  const [method, setMethod] = useState('cash')
  const [reference, setReference] = useState('')
  const [reversing, setReversing] = useState<string | null>(null)
  const [reason, setReason] = useState('')

  async function load() {
    setLoading(true); setError('')
    try {
      const result = await apiRequest<Payments>(`invoices/${invoiceId}/payments/`)
      setData(result)
      window.dispatchEvent(new CustomEvent('vyapardesk-payment-summary', { detail: result }))
    }
    catch (e) { setError(errorText(e)) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [invoiceId])

  async function record(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError('')
    try {
      const token = await getCsrfToken()
      const result = await apiRequest<Payments>(`invoices/${invoiceId}/payments/`, {
        method: 'POST', headers: { 'X-CSRFToken': token },
        body: JSON.stringify({ amount: amountValue, method, reference }),
      })
      setData(result); window.dispatchEvent(new CustomEvent('vyapardesk-payment-summary', { detail: result })); setAmountValue(''); setReference('')
    } catch (e) { setError(errorText(e)) }
    finally { setSaving(false) }
  }

  async function reverse(event: FormEvent) {
    event.preventDefault(); if (!reversing) return
    setSaving(true); setError('')
    try {
      const token = await getCsrfToken()
      const result = await apiRequest<Payments>(`payments/${reversing}/reverse/`, {
        method: 'POST', headers: { 'X-CSRFToken': token }, body: JSON.stringify({ reason }),
      })
      setData(result); window.dispatchEvent(new CustomEvent('vyapardesk-payment-summary', { detail: result }))
      setReversing(null); setReason('')
    } catch (e) { setError(errorText(e)) }
    finally { setSaving(false) }
  }

  return <section className="card payment-card" aria-labelledby="payment-title">
    <div className="section-heading"><div><h2 id="payment-title">Payments</h2><p className="muted">Recording or reversing a payment does not issue a refund.</p></div></div>
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    {loading ? <p aria-live="polite">Loading payments…</p> : data ? <>
      <div className="payment-summary" aria-live="polite"><span className={`status-pill status-${data.payment_status}`}>{data.payment_status.replace('_', ' ')}</span><span>Invoice value {amount(data.grand_total)}</span><span>Collected {amount(data.paid_total)}</span><strong>Due {amount(data.balance_due)}</strong></div>
      {invoiceStatus === 'finalized' && data.balance_due !== '0.00' && <form className="payment-form" onSubmit={record} aria-busy={saving}>
        <label className="field"><span>Amount received *</span><input name="amount" required inputMode="decimal" value={amountValue} onChange={(e) => setAmountValue(e.target.value)} /></label>
        <label className="field"><span>Method *</span><select name="method" value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="other">Other</option></select></label>
        <label className="field"><span>Reference</span><input name="reference" autoComplete="off" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Recording…' : 'Record payment'}</button>
      </form>}
      {data.payments.length === 0 ? <p className="muted">No payments recorded.</p> : <div className="payment-list">{data.payments.map((payment) => <article className="payment-entry" key={payment.id}><div><strong>{amount(payment.amount)} · {payment.method.toUpperCase()}</strong><span>{new Date(payment.received_at).toLocaleString()}{payment.reference ? ` · ${payment.reference}` : ''}</span><small>Recorded by {payment.recorded_by ?? 'former user'}</small></div>{payment.reversal ? <div className="reversal-note"><strong>Fully reversed</strong><span>{payment.reversal.reason}</span><small>{new Date(payment.reversal.reversed_at).toLocaleString()} · {payment.reversal.reversed_by ?? 'former user'}</small></div> : invoiceStatus !== 'draft' && <button className="text-button" type="button" onClick={() => { setReversing(payment.id); setReason('') }}>Reverse payment</button>}{reversing === payment.id && <form className="reversal-form" onSubmit={reverse}><label className="field"><span>Reversal reason *</span><textarea name="reason" required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label><div className="dialog-actions"><button className="button button-secondary" type="button" onClick={() => setReversing(null)}>Keep payment</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Reversing…' : 'Confirm full reversal'}</button></div></form>}</article>)}</div>}
    </> : <button className="button button-secondary" type="button" onClick={() => void load()}>Retry loading payments</button>}
  </section>
}

export function PrintControls({ snapshot, cancellation }: { snapshot: PrintableSnapshot; cancellation: { reason: string; replacement_invoice: string | null } | null }) {
  const [paper, setPaper] = useState('A4')
  const [replacementNumber, setReplacementNumber] = useState('')
  const [payments, setPayments] = useState<Payments | null>(null)
  const [paymentError, setPaymentError] = useState('')
  useEffect(() => {
    void apiRequest<Payments>(`invoices/${snapshot.id}/payments/`).then(setPayments).catch((e) => setPaymentError(errorText(e)))
  }, [snapshot.id])
  useEffect(() => {
    const update = (event: Event) => {
      const custom = event as CustomEvent<Payments>
      if (custom.detail.invoice_id === snapshot.id) setPayments(custom.detail)
    }
    window.addEventListener('vyapardesk-payment-summary', update)
    return () => window.removeEventListener('vyapardesk-payment-summary', update)
  }, [snapshot.id])
  useEffect(() => {
    if (cancellation?.replacement_invoice) {
      void apiRequest<{ invoice_number: string | null }>(`invoices/${cancellation.replacement_invoice}/`)
        .then((invoice) => setReplacementNumber(invoice.invoice_number ?? ''))
        .catch(() => setReplacementNumber(''))
    }
  }, [cancellation?.replacement_invoice])
  const taxableLines = snapshot.lines.filter((line) => line.tax_category === 'taxable')
  const sellerState = snapshot.shop.gstin.slice(0, 2)
  const placeOfSupply = snapshot.place_of_supply
  const isInterStateTaxableSupply = Boolean(
    snapshot.shop.is_gst_registered && snapshot.shop.gstin && taxableLines.length &&
    sellerState !== placeOfSupply,
  )
  return <>
    <div className="print-controls"><label className="field"><span>Print layout</span><select name="print_layout" value={paper} onChange={(e) => setPaper(e.target.value)}><option value="A4">A4</option><option value="80mm">80 mm receipt</option><option value="58mm">58 mm receipt</option></select></label><span className="muted" role="status">{payments ? `${payments.payment_status.replace('_', ' ')} · collected ${amount(payments.paid_total)} · due ${amount(payments.balance_due)}` : paymentError || 'Loading payment status…'}</span><button className="button button-secondary" type="button" onClick={() => {
      const originalTitle = document.title
      const clearBrowserTitle = () => { document.title = '' }
      const restoreBrowserTitle = () => { document.title = originalTitle }
      window.addEventListener('beforeprint', clearBrowserTitle, { once: true })
      window.addEventListener('afterprint', restoreBrowserTitle, { once: true })
      window.print()
    }}>Print invoice</button></div>
    <style>{`@page { size: ${paper === 'A4' ? 'A4 portrait' : paper === '80mm' ? '80mm 297mm' : '58mm 297mm'}; margin: 0; }`}</style>
    {createPortal(<article id="printable-invoice" className={`print-document paper-${paper.replace('mm', '')}`}>
      <header><h1>{snapshot.shop.shop_name}</h1>{snapshot.shop.address && <p>{snapshot.shop.address}</p>}{snapshot.shop.phone && <p>{snapshot.shop.phone}</p>}{snapshot.shop.email && <p>{snapshot.shop.email}</p>}{snapshot.shop.is_gst_registered && snapshot.shop.gstin && <p>GSTIN: {snapshot.shop.gstin}</p>}<h2>Invoice</h2></header>
      <div className="print-identity"><p><strong>Invoice no:</strong> {snapshot.invoice_number}</p><p><strong>Date:</strong> {formatDate(snapshot.invoice_date)}</p><p><strong>Customer:</strong> {snapshot.customer.name}</p><p><strong>Address:</strong> {[snapshot.customer.address, snapshot.customer.city, snapshot.customer.state, snapshot.customer.pin_code].filter(Boolean).join(', ') || '—'}</p>{snapshot.customer.phone && <p><strong>Phone:</strong> {snapshot.customer.phone}</p>}{snapshot.customer.email && <p><strong>Email:</strong> {snapshot.customer.email}</p>}{snapshot.customer.gstin && <p><strong>GSTIN:</strong> {snapshot.customer.gstin}</p>}{isInterStateTaxableSupply && <p><strong>Place of supply:</strong> {placeOfSupplyLabel(placeOfSupply)} ({placeOfSupply})</p>}</div>
      <table><thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Discount</th><th>Total</th></tr></thead><tbody>{snapshot.lines.map((line, index) => <tr key={index}><td>{line.description}{line.tax_category === 'taxable' && <small className="print-tax-rate">GST rate: {formatDecimal(line.tax_rate)}%</small>}</td><td>{formatDecimal(line.quantity)}</td><td>{amount(line.unit_price)}</td><td>{discountDisplay(line)}</td><td>{amount(line.line_total)}</td></tr>)}</tbody></table>
      <dl className="print-totals">{Object.entries({ subtotal: 'Subtotal', discount_total: 'Discount', taxable_total: 'Taxable value', cgst_total: 'CGST', sgst_total: 'SGST', utgst_total: 'UTGST', igst_total: 'IGST', tax_total: 'Tax total', grand_total: 'Invoice total' }).filter(([key]) => key in snapshot.totals && key !== 'taxable_total' && !(key === 'discount_total' && isZeroAmount(snapshot.totals[key]))).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{amount(snapshot.totals[key])}</dd></div>)}</dl>
      <section className="print-payment"><h3>Payment status</h3><p>{payments ? `${payments.payment_status.replace('_', ' ')} · collected ${amount(payments.paid_total)} · due ${amount(payments.balance_due)}` : 'Payment status unavailable.'}</p></section>
      {cancellation && <section className="print-cancellation"><h3>Cancellation</h3><p>Reason: {cancellation.reason}</p>{replacementNumber && <p>Replacement invoice: {replacementNumber}</p>}</section>}
      <footer>Amounts are taken from the finalized invoice snapshot. GST treatment is limited to the application's supported rules.</footer>
    </article>, document.body)}
  </>
}
