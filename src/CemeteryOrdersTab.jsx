// =============================================================================
// Stonebooks — Cemetery Orders tab
// =============================================================================
// CEM-REWORK (2026-12-11), Paul: "I must know when the PO was sent to the
// cemetery ... click on an order or search a name and mark when that door is
// complete ... record when paid ... upload packets and view them, preview the
// email going to the cemetery, download the invoice."
//   · Sent column = the invoice send stamp (invoiced_at / invoiced_to), written
//     by the email send or by hand ("Mark sent").
//   · A row opens IN PLACE: every door with Mark cut / Mark complete (the door
//     line's own phases, same writes as the floor and the phone).
//   · The search box finds a door by the name on it, across every order.
//   · Record payment sits on the row; payment state is live from the ledger.
//   · Packets, Preview email, Invoice, Download invoice inside the open row.
// =============================================================================

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  getCemeteryOrders,
  getDistinctCemeteryNames,
  getPaidTotalsByCemeteryOrder, getDoorComponentsByCemeteryOrder,
  getCemeteryPricingForOrder,
  getDoorPrice,
  setCemeteryOrderArchived,
  deleteCemeteryOrder,
  setComponentPhase, recordPayment, getCurrentStaffName,
  markCemeteryOrderSent, clearCemeteryOrderSent,
  PAYMENT_METHODS, missingCheckRef,
  fmtUSD,
} from './lib/stonebooksData'
import { phaseLabel, doorStateOf, doorTitle, doorSearchText, DOOR_DONE_PHASE, DOOR_CUT_PHASE, DOOR_UNCUT_PHASE, DOOR_REOPEN_PHASE } from './lib/jobComponents'
import { buildCemeteryInvoicePdf } from './lib/cemeteryInvoice'
import CemeteryOrderDetail from './CemeteryOrderDetail'
import CemeteryInvoiceModal from './components/CemeteryInvoiceModal'
import CemeteryPacketsModal from './components/CemeteryPacketsModal'

// Production lifecycle pills (neutral / muted — distinct from payment).
const CO_STATUS = {
  draft:         { label: 'Draft',          color: '#8b8f95' },
  submitted:     { label: 'Submitted',      color: '#b8842a' },
  in_production: { label: 'In production',  color: '#534AB7' },
  completed:     { label: 'Completed',      color: '#2d7a4f' },
  invoiced:      { label: 'Invoiced',       color: '#1D9E75' },
  cancelled:     { label: 'Cancelled',      color: '#b54040' },
  paid:          { label: 'Completed',      color: '#2d7a4f' },  // legacy 'paid' status → show as completed
}
const STATUS_ORDER = ['draft', 'submitted', 'in_production', 'completed', 'invoiced', 'cancelled']
const PAY_PILL = {
  unpaid:  { label: 'Unpaid',       color: '#b54040' },
  partial: { label: 'Partial',      color: '#b8842a' },
  paid:    { label: 'Paid in full', color: '#2d7a4f' },
}
const DOOR_TONE = { todo: '#6b6456', cut: '#534AB7', done: '#2d7a4f' }
const GRID = '108px minmax(140px,1fr) minmax(150px,190px) minmax(150px,210px) 96px minmax(200px,max-content) 66px'

const rowTotal = (o) => {
  if (o.total_amount != null) return Number(o.total_amount)
  const p = getCemeteryPricingForOrder(o)
  return (o.doors || []).reduce((s, d) => s + getDoorPrice(d, p), 0)
}
const payStateOf = (total, paid) => (total > 0 && paid >= total - 0.005 ? 'paid' : (paid > 0 ? 'partial' : 'unpaid'))
// Local calendar day — toISOString is UTC and rolls to tomorrow after 8pm ET.
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const dayWords = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function CemeteryOrdersTab({ onNewOrder, onResumeDraft, onEditOrder, onOpenJob, staffName, initialSelectedId = null, onConsumeInitialSelected }) {
  const [orders, setOrders] = useState([])
  const [paidTotals, setPaidTotals] = useState({})
  const [comps, setComps] = useState([])          // every door's production piece
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('all')
  const [cemeteryFilter, setCemeteryFilter] = useState('all')
  const [cemeteryNames, setCemeteryNames] = useState([])
  const [selectedId, setSelectedId] = useState(null)   // → the full order page
  const [archiveView, setArchiveView] = useState('active')   // active | archived | all
  const [msg, setMsg] = useState(null)                       // { error, text }
  const [invoice, setInvoice] = useState(null)               // { id, email } → invoice preview / email preview
  const [packetsFor, setPacketsFor] = useState(null)         // order → packets viewer
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState(null)                 // the row open in place
  const [doorBusy, setDoorBusy] = useState(null)             // component id being written
  const [pay, setPay] = useState(null)                       // { id, amount, method, reference, date }
  const [sentForm, setSentForm] = useState(null)             // { id, date }
  const [saving, setSaving] = useState(false)
  const loadedOnce = useRef(false)

  useEffect(() => { getDistinctCemeteryNames().then(setCemeteryNames) }, [])

  // Consume an externally-routed "open this order" (e.g. from Profit tab → View full job).
  useEffect(() => {
    if (initialSelectedId && initialSelectedId !== selectedId) {
      setSelectedId(initialSelectedId)
      onConsumeInitialSelected?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedId])

  const load = useCallback(async () => {
    const [rows, paid] = await Promise.all([
      getCemeteryOrders({
        status: statusFilter === 'all' ? undefined : statusFilter,
        cemetery: cemeteryFilter === 'all' ? undefined : cemeteryFilter,
      }),
      getPaidTotalsByCemeteryOrder(),
    ])
    const doorRows = await getDoorComponentsByCemeteryOrder((rows || []).filter(o => o.status !== 'draft').map(o => o.id)).catch(() => [])
    return { rows: rows || [], paid: paid || {}, doorRows }
  }, [statusFilter, cemeteryFilter])

  useEffect(() => {
    let cancelled = false
    if (!loadedOnce.current) setLoading(true)
    load().then(r => {
      if (cancelled) return
      setOrders(r.rows); setPaidTotals(r.paid); setComps(r.doorRows); setLoading(false)
      loadedOnce.current = true
    })
    return () => { cancelled = true }
  }, [load, selectedId])  // reloads when returning from the order page
  const refresh = async () => { const r = await load(); setOrders(r.rows); setPaidTotals(r.paid); setComps(r.doorRows) }

  // Archive view filters client-side on the `archived` flag.
  const rows = useMemo(() => orders.filter(o => {
    if (archiveView === 'all') return true
    if (archiveView === 'archived') return !!o.archived
    return !o.archived
  }), [orders, archiveView])

  const compsByOrder = useMemo(() => {
    const m = {}
    for (const c of comps) (m[c.cemetery_order_id] || (m[c.cemetery_order_id] = [])).push(c)
    return m
  }, [comps])
  // One entry per door: its words from the order, its production piece (when submitted).
  const doorsOf = useCallback((o) => (Array.isArray(o.doors) ? o.doors : []).map((d, i) => {
    const comp = (compsByOrder[o.id] || []).find(c => (c.sort_order ?? 0) === i) || null
    return { i, door: d, comp, order: o, title: doorTitle(d, i), state: comp ? doorStateOf(comp.current_phase) : null }
  }), [compsByOrder])

  const needle = q.trim().toLowerCase()
  const shown = useMemo(() => {
    if (!needle) return rows
    return rows.filter(o => `${o.order_number || ''} ${o.cemetery_name || ''}`.toLowerCase().includes(needle)
      || (o.doors || []).some(d => doorSearchText(d).includes(needle)))
  }, [rows, needle])
  const hits = useMemo(() => {
    if (!needle) return []
    const out = []
    for (const o of rows) for (const d of doorsOf(o)) if (doorSearchText(d.door).includes(needle)) out.push(d)
    return out
  }, [rows, needle, doorsOf])

  // The four numbers on top: live orders only (not drafts, cancelled or archived).
  const tiles = useMemo(() => {
    let notSent = 0, toCut = 0, cut = 0, owed = 0
    for (const o of orders) {
      if (o.archived || o.status === 'draft' || o.status === 'cancelled') continue
      if (!o.invoiced_at) notSent++
      for (const c of (compsByOrder[o.id] || [])) { const s = doorStateOf(c.current_phase); if (s === 'todo') toCut++; else if (s === 'cut') cut++ }
      owed += Math.max(0, rowTotal(o) - Number(paidTotals[o.id] || 0))
    }
    return { notSent, toCut, cut, owed }
  }, [orders, compsByOrder, paidTotals])

  if (selectedId) {
    return <CemeteryOrderDetail orderId={selectedId} onBack={() => setSelectedId(null)} onOpenJob={onOpenJob} onResumeDraft={onResumeDraft} onEditOrder={onEditOrder} staffName={staffName} />
  }

  const onRow = (o) => { if (o.status === 'draft') onResumeDraft?.(o.id); else setOpenId(id => (id === o.id ? null : o.id)) }
  const actorName = async () => staffName || await getCurrentStaffName().catch(() => null)

  // ── doors ────────────────────────────────────────────────────────────────
  const moveDoor = async (comp, phase) => {
    if (!comp || doorBusy) return
    setDoorBusy(comp.id); setMsg(null)
    const r = await setComponentPhase(comp.id, phase, { actor: await actorName(), source: 'cemetery-orders' })
    if (r && r.ok === false) setMsg({ error: true, text: `That door did not move: ${r.error || 'unknown error'}` })
    await refresh()
    setDoorBusy(null)
  }
  const allComplete = async (o) => {
    const open = doorsOf(o).filter(d => d.comp && d.state !== 'done')
    if (!open.length || doorBusy) return
    if (!window.confirm(`Mark ${open.length === 1 ? 'the last door' : `all ${open.length} open doors`} on ${o.order_number} complete?`)) return
    setDoorBusy('all'); setMsg(null)
    const actor = await actorName()
    for (const d of open) {
      const r = await setComponentPhase(d.comp.id, DOOR_DONE_PHASE, { actor, source: 'cemetery-orders' })
      if (r && r.ok === false) { setMsg({ error: true, text: `${d.title}: ${r.error || 'did not move'}` }); break }
    }
    await refresh()
    setDoorBusy(null)
  }

  // ── payment ──────────────────────────────────────────────────────────────
  const openPay = (o, balance) => { setSentForm(null); setPay({ id: o.id, amount: balance > 0 ? balance.toFixed(2) : '', method: 'check', reference: '', date: todayISO() }) }
  const payAmt = pay ? Number(pay.amount) : 0
  const payRefMissing = pay ? missingCheckRef(pay.method, pay.reference) : false
  const payValid = !!pay && Number.isFinite(payAmt) && payAmt > 0 && !payRefMissing
  const savePay = async () => {
    if (!payValid || saving) return
    setSaving(true); setMsg(null)
    const res = await recordPayment({
      amount: payAmt, paymentMethod: pay.method, paymentReference: pay.reference.trim() || null,
      occurredAt: pay.date ? new Date(`${pay.date}T12:00:00`).toISOString() : undefined,
      cemeteryOrderId: pay.id, createdBy: await actorName(),
    })
    if (res && res.ok === false) setMsg({ error: true, text: `The payment did not save: ${res.error || 'unknown error'}` })
    else setPay(null)
    await refresh()
    setSaving(false)
  }

  // ── sent to the cemetery ─────────────────────────────────────────────────
  const saveSent = async () => {
    if (!sentForm || saving) return
    setSaving(true); setMsg(null)
    const r = await markCemeteryOrderSent(sentForm.id, { at: new Date(`${sentForm.date || todayISO()}T12:00:00`).toISOString() })
    if (!r.ok) setMsg({ error: true, text: `Could not save the sent date: ${r.error}` })
    else setSentForm(null)
    await refresh()
    setSaving(false)
  }
  const clearSent = async (o) => {
    if (!window.confirm(`Clear the sent date on ${o.order_number}? It will read NOT SENT again.`)) return
    const r = await clearCemeteryOrderSent(o.id)
    if (!r.ok) setMsg({ error: true, text: `Could not clear it: ${r.error}` })
    await refresh()
  }

  const downloadInvoice = async (o) => {
    setMsg(null)
    try {
      const b = await buildCemeteryInvoicePdf(o, { paidTotal: Number(paidTotals[o.id] || 0) })
      b.doc.save(b.filename)
    } catch (e) { setMsg({ error: true, text: `Could not build the invoice: ${e?.message || 'unknown error'}` }) }
  }

  // Optimistic local updates (no full reload/flash, matching the Orders tab).
  const handleArchive = async (o) => {
    setMsg(null)
    const r = await setCemeteryOrderArchived(o.id, !o.archived)
    if (!r.ok) { setMsg({ error: true, text: `Could not ${o.archived ? 'restore' : 'archive'}: ${r.error}` }); return }
    setOrders(prev => prev.map(x => x.id === o.id ? { ...x, archived: !o.archived } : x))
  }
  const handleDelete = async (o) => {
    setMsg(null)
    if (!window.confirm(`Delete cemetery order ${o.order_number || 'draft'} permanently? This cannot be undone.`)) return
    const r = await deleteCemeteryOrder(o.id)
    if (!r.ok) { setMsg({ error: true, text: `Could not delete: ${r.error}. Orders with jobs or financial records can't be deleted; archive instead.` }); return }
    setOrders(prev => prev.filter(x => x.id !== o.id))
  }

  // One door's line: name, where it sits, the buttons. `withOrder` adds the
  // order number and cemetery (search results).
  const renderDoor = (d, withOrder) => {
    const c = d.comp
    const busy = !!doorBusy
    const sub = [withOrder ? `${d.order.order_number || 'draft'} · ${d.order.cemetery_name || ''}` : null, d.door?.location || null, d.door?.notes || null].filter(Boolean).join(' · ')
    return (
      <div key={`${d.order.id}:${d.i}`} className="col-door">
        <div className="col-door-n sb-mono">{d.i + 1}</div>
        <div className="col-door-main">
          <div className="col-door-name">{d.title}</div>
          {sub && <div className="col-door-sub">{sub}</div>}
        </div>
        <div className="col-door-step">
          {c
            ? <span className="col-pill col-pill-status" style={{ '--pill-color': DOOR_TONE[d.state] }}>{d.state === 'done' ? 'Complete' : d.state === 'cut' ? `Cut · ${phaseLabel(c.current_phase)}` : phaseLabel(c.current_phase)}</span>
            : <span className="col-muted">{d.order.status === 'draft' ? 'Draft: not on the door line yet' : 'Not on the door line'}</span>}
          {c?.qc_issue && <span className="col-held">Held: {c.qc_issue}</span>}
        </div>
        <div className="col-door-btns">
          {c && d.state === 'todo' && <button type="button" className="col-act" disabled={busy} onClick={() => moveDoor(c, DOOR_CUT_PHASE)}>Mark cut</button>}
          {c && d.state !== 'done' && <button type="button" className="col-act col-act-green" disabled={busy} onClick={() => moveDoor(c, DOOR_DONE_PHASE)}>Mark complete</button>}
          {c && d.state === 'cut' && <button type="button" className="col-act" disabled={busy} title="Back to Cut Stencil" onClick={() => moveDoor(c, DOOR_UNCUT_PHASE)}>Not cut</button>}
          {c && d.state === 'done' && <button type="button" className="col-act" disabled={busy} title="Back to Drop Off Doors" onClick={() => moveDoor(c, DOOR_REOPEN_PHASE)}>Reopen</button>}
        </div>
      </div>
    )
  }

  return (
    <div className="sb-page sb-page-wide col">
      <div className="sb-page-head" style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div className="sb-page-eyebrow">Workspace</div>
          <h1 className="sb-page-title">Cemetery Orders</h1>
        </div>
        {/* Straight into the cemetery wizard — no New-sale detour (Paul
            2026-08-03: "i have 16 doors to do"). */}
        {onNewOrder && (
          <button type="button" className="col-new" onClick={onNewOrder}>+ New cemetery order</button>
        )}
      </div>

      <div className="col-tiles">
        <div className="col-tile"><div className="col-tile-k">Not sent to the cemetery</div><div className="col-tile-v" style={tiles.notSent ? { color: '#b54040' } : undefined}>{tiles.notSent}</div></div>
        <div className="col-tile"><div className="col-tile-k">Doors to cut</div><div className="col-tile-v">{tiles.toCut}</div></div>
        <div className="col-tile"><div className="col-tile-k">Cut, not complete</div><div className="col-tile-v">{tiles.cut}</div></div>
        <div className="col-tile"><div className="col-tile-k">Owed by cemeteries</div><div className="col-tile-v sb-mono" style={tiles.owed > 0 ? { color: '#b54040' } : undefined}>{fmtUSD(tiles.owed)}</div></div>
      </div>

      <div className="col-toolbar">
        <input className="col-search" type="search" value={q} onChange={e => setQ(e.target.value)}
          placeholder="Search a name on a door, a PO number or a cemetery" aria-label="Search cemetery orders" />
        <label className="col-filter">Status
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="all">All</option>
            {STATUS_ORDER.map(s => <option key={s} value={s}>{CO_STATUS[s].label}</option>)}
          </select>
        </label>
        <label className="col-filter">Cemetery
          <select value={cemeteryFilter} onChange={e => setCemeteryFilter(e.target.value)}>
            <option value="all">All</option>
            {cemeteryNames.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="col-filter">Show
          <select value={archiveView} onChange={e => setArchiveView(e.target.value)}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">All</option>
          </select>
        </label>
      </div>

      {msg && <div className="sb-empty" style={{ color: msg.error ? '#b54040' : '#1D9E75', marginBottom: 12, overflowWrap: 'anywhere' }}>{msg.text}</div>}

      {needle && hits.length > 0 && (
        <div className="col-hits">
          <div className="col-hits-h">{hits.length} {hits.length === 1 ? 'door matches' : 'doors match'} "{q.trim()}"</div>
          {hits.slice(0, 40).map(d => renderDoor(d, true))}
          {hits.length > 40 && <div className="col-muted" style={{ padding: '8px 0' }}>Showing the first 40. Type more of the name.</div>}
        </div>
      )}

      {loading ? (
        <div className="sb-empty">Loading cemetery orders…</div>
      ) : shown.length === 0 ? (
        <div className="sb-empty">
          No cemetery orders{needle || statusFilter !== 'all' || cemeteryFilter !== 'all' ? ' match' : ' yet'}.
          {!needle && (onNewOrder
            ? <> <button type="button" className="col-new" style={{ marginLeft: 8 }} onClick={onNewOrder}>+ New cemetery order</button></>
            : <> Start one from <strong>New sale → Cemetery order</strong>.</>)}
        </div>
      ) : (
        <div className="col-scroll">
          <div className="col-table">
            <div className="col-row col-head" style={{ gridTemplateColumns: GRID }}>
              <div>PO number</div><div>Cemetery</div><div>Sent to cemetery</div><div>Doors</div>
              <div className="col-r">Total</div><div>Payment</div><div />
            </div>
            {shown.map(o => {
              const stt = CO_STATUS[o.status] || { label: o.status, color: '#8b8f95' }
              const total = rowTotal(o)
              const paid = Number(paidTotals[o.id] || 0)
              const balance = Math.max(0, total - paid)
              const isDraft = o.status === 'draft'
              const isCancelled = o.status === 'cancelled'
              const ps = payStateOf(total, paid)
              const payPill = PAY_PILL[ps]
              const closed = (o.status === 'completed' || o.status === 'paid') && ps === 'paid'
              const doors = doorsOf(o)
              const pieces = doors.filter(d => d.comp)
              const nDone = pieces.filter(d => d.state === 'done').length
              const nCut = pieces.filter(d => d.state === 'cut').length
              const open = openId === o.id
              const stop = (e) => e.stopPropagation()
              return (
                <div key={o.id} className={`col-card${closed ? ' col-row-muted' : ''}${o.archived ? ' col-row-archived' : ''}${open ? ' open' : ''}`}>
                  <div role="button" tabIndex={0} className="col-row" style={{ gridTemplateColumns: GRID }}
                    aria-expanded={isDraft ? undefined : open}
                    onClick={() => onRow(o)}
                    onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onRow(o) } }}>
                    <div className="sb-mono col-ordnum">{o.order_number || <span className="col-muted">draft</span>}</div>
                    <div className="col-cemcell">
                      <span className="col-cem">{o.cemetery_name}</span>
                      {o.status !== 'in_production' && <span className="col-pill col-pill-status" style={{ '--pill-color': stt.color }}>{stt.label}</span>}
                    </div>
                    <div className="col-sent" onClick={stop}>
                      {isDraft || isCancelled ? <span className="col-muted">—</span>
                        : o.invoiced_at ? (
                          <div className="col-sent-ok" title={o.invoiced_to || ''}>
                            <span className="col-sent-day">Sent {dayWords(o.invoiced_at)}</span>
                            {o.invoiced_to && <span className="col-sent-to">{o.invoiced_to === 'sent by hand' ? 'by hand' : `to ${o.invoiced_to}`}</span>}
                          </div>
                        ) : (
                          <>
                            <span className="col-notsent">NOT SENT</span>
                            <button type="button" className="col-act" title="Preview the email, then send" onClick={() => setInvoice({ id: o.id, email: true })}>Send</button>
                          </>
                        )}
                    </div>
                    <div className="col-doors">
                      {pieces.length > 0 ? (
                        <>
                          <div className="col-doors-t" style={nDone >= pieces.length ? { color: '#2d7a4f' } : undefined}>{nDone} of {pieces.length} complete{nCut ? ` · ${nCut} cut` : ''}</div>
                          <div className="col-bar"><div style={{ width: `${Math.round((nDone / pieces.length) * 100)}%` }} /></div>
                        </>
                      ) : <span className="col-muted">{doors.length} {doors.length === 1 ? 'door' : 'doors'}</span>}
                    </div>
                    <div className="col-r sb-mono">{fmtUSD(total)}</div>
                    <div className="col-pay" onClick={stop}>
                      {isDraft || total <= 0 ? <span className="col-muted">—</span> : (
                        <>
                          <span className="col-pill col-pill-pay" style={{ '--pill-color': payPill.color }}>{payPill.label}{ps === 'partial' ? ` · ${fmtUSD(balance)} due` : ''}</span>
                          {ps !== 'paid' && !isCancelled && <button type="button" className="col-act" onClick={() => (pay?.id === o.id ? setPay(null) : openPay(o, balance))}>Record payment</button>}
                        </>
                      )}
                    </div>
                    <div className="col-r col-chev">{isDraft ? 'Resume' : open ? 'Close' : 'Doors'}</div>
                  </div>

                  {pay?.id === o.id && (
                    <div className="col-form">
                      <label>Amount<input type="number" step="0.01" min="0" value={pay.amount} autoFocus onChange={e => setPay(p => ({ ...p, amount: e.target.value }))} /></label>
                      <label>How
                        <select value={pay.method} onChange={e => setPay(p => ({ ...p, method: e.target.value }))}>
                          {PAYMENT_METHODS.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
                        </select>
                      </label>
                      <label>{pay.method === 'check' ? 'Check number (required)' : 'Reference (optional)'}<input value={pay.reference} onChange={e => setPay(p => ({ ...p, reference: e.target.value }))} /></label>
                      <label>Date paid<input type="date" value={pay.date} onChange={e => setPay(p => ({ ...p, date: e.target.value }))} /></label>
                      <button type="button" className="col-act col-act-green col-form-btn" disabled={!payValid || saving} onClick={savePay}>{saving ? 'Saving…' : 'Save payment'}</button>
                      <button type="button" className="col-act col-form-btn" disabled={saving} onClick={() => setPay(null)}>Cancel</button>
                      {payValid && payAmt > balance + 0.005 && <span className="col-form-note" style={{ color: '#b8842a' }}>That is {fmtUSD(payAmt - balance)} more than the {fmtUSD(balance)} owed.</span>}
                      {payValid && payAmt <= balance + 0.005 && <span className="col-form-note">{payAmt >= balance - 0.005 ? 'This pays the order in full.' : `${fmtUSD(balance - payAmt)} will still be owed.`}</span>}
                    </div>
                  )}

                  {open && !isDraft && (
                    <div className="col-open">
                      {doors.length === 0 && <div className="col-muted" style={{ padding: '10px 0' }}>This order has no doors.</div>}
                      {doors.map(d => renderDoor(d, false))}
                      <div className="col-open-acts">
                        {pieces.some(d => d.state !== 'done') && <button type="button" className="col-act" disabled={!!doorBusy} onClick={() => allComplete(o)}>Mark every door complete</button>}
                        <button type="button" className="col-act col-act-gold" onClick={() => setSelectedId(o.id)}>Open order</button>
                        <button type="button" className="col-act" onClick={() => setPacketsFor(o)}>Packets</button>
                        <button type="button" className="col-act" title="See the exact email before anything is sent" onClick={() => setInvoice({ id: o.id, email: true })}>Preview email</button>
                        <button type="button" className="col-act" onClick={() => setInvoice({ id: o.id, email: false })}>Invoice</button>
                        <button type="button" className="col-act" onClick={() => downloadInvoice(o)}>Download invoice</button>
                        <button type="button" className="col-act" title="Open the pricing and line items page" onClick={() => onEditOrder?.(o.id, 'pricing')}>Pricing</button>
                        {!o.invoiced_at && !isCancelled && <button type="button" className="col-act" onClick={() => { setPay(null); setSentForm(f => (f?.id === o.id ? null : { id: o.id, date: todayISO() })) }}>Mark sent by hand</button>}
                        {o.invoiced_at && <button type="button" className="col-act" onClick={() => clearSent(o)}>Clear sent date</button>}
                        <span className="col-spacer" />
                        <button type="button" className="col-act" onClick={() => handleArchive(o)}>{o.archived ? 'Restore' : 'Archive'}</button>
                        <button type="button" className="col-act col-act-del" onClick={() => handleDelete(o)}>Delete</button>
                      </div>
                      {sentForm?.id === o.id && (
                        <div className="col-form" style={{ borderTop: 'none', padding: '4px 0 0', background: 'transparent' }}>
                          <label>Date it was sent<input type="date" value={sentForm.date} onChange={e => setSentForm(f => ({ ...f, date: e.target.value }))} /></label>
                          <button type="button" className="col-act col-act-green col-form-btn" disabled={saving} onClick={saveSent}>{saving ? 'Saving…' : 'Save sent date'}</button>
                          <button type="button" className="col-act col-form-btn" onClick={() => setSentForm(null)}>Cancel</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {invoice && (
        <CemeteryInvoiceModal
          key={`${invoice.id}:${invoice.email ? 'e' : 'i'}`}
          orderId={invoice.id}
          openEmail={invoice.email}
          onClose={() => { setInvoice(null); refresh() }}
          onAdjustPricing={(o) => { const id = o?.id || invoice.id; setInvoice(null); onEditOrder?.(id, 'pricing') }}
        />
      )}
      {packetsFor && <CemeteryPacketsModal order={packetsFor} onClose={() => setPacketsFor(null)} onChanged={refresh} />}
    </div>
  )
}

const styles = `
  .col-new{ font:inherit; font-size:13px; font-weight:600; padding:9px 16px; border-radius:8px; border:none; background:#9A7209; color:#fff; cursor:pointer; white-space:nowrap; }
  .col-new:hover{ background:#7d5d07; }
  .col-tiles{ display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:10px; margin-top:16px; }
  .col-tile{ background:var(--sb-surface); border:.5px solid var(--sb-border); border-radius:8px; padding:12px 14px; min-width:0; }
  .col-tile-k{ font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:var(--sb-text-muted); overflow-wrap:anywhere; }
  .col-tile-v{ font-size:24px; font-weight:700; margin-top:4px; color:var(--sb-text); overflow-wrap:anywhere; }
  .col-toolbar{ display:flex; gap:16px; margin:16px 0 14px; flex-wrap:wrap; align-items:center; }
  .col-search{ flex:1 1 300px; min-width:0; font:inherit; font-size:14px; padding:10px 12px; border:.5px solid var(--sb-border); border-radius:8px; background:var(--sb-surface); color:var(--sb-text); }
  .col-search:focus{ outline:none; border-color:#9A7209; }
  .col-filter{ display:inline-flex; align-items:center; gap:8px; font-size:12px; color:var(--sb-text-muted); }
  .col-filter select{ font:inherit; font-size:13px; padding:7px 10px; border:.5px solid var(--sb-border); border-radius:6px; background:var(--sb-surface); color:var(--sb-text); max-width:220px; }
  .col-hits{ background:var(--sb-surface); border:1px solid #9A7209; border-radius:8px; padding:4px 16px 8px; margin-bottom:14px; }
  .col-hits-h{ font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:var(--sb-text-muted); padding:10px 0 4px; overflow-wrap:anywhere; }
  .col-scroll{ overflow-x:auto; }
  .col-table{ display:flex; flex-direction:column; gap:6px; min-width:1020px; }
  .col-card{ background:var(--sb-surface); border:.5px solid var(--sb-border); border-radius:8px; }
  .col-card.open{ border-color:#9A7209; }
  .col-row{ display:grid; align-items:center; gap:14px; width:100%; text-align:left; box-sizing:border-box;
    padding:12px 16px; font:inherit; font-size:13px; color:var(--sb-text); cursor:pointer; border-radius:8px; }
  .col-card > .col-row:hover{ background:var(--sb-surface-muted); }
  .col-head{ padding:0 16px; cursor:default; font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:var(--sb-text-muted); }
  .col-row-muted{ opacity:.62; }
  .col-row-archived{ opacity:.55; background:#faf8f4; }
  .col-row > *{ min-width:0; }
  .col-cemcell{ display:flex; align-items:center; gap:8px; min-width:0; }
  .col-cem{ overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; font-weight:600; }
  .col-sent, .col-pay{ display:flex; align-items:center; gap:8px; min-width:0; cursor:default; }
  .col-sent-ok{ display:flex; flex-direction:column; min-width:0; }
  .col-sent-day{ font-weight:700; color:#2d7a4f; white-space:nowrap; }
  .col-sent-to{ font-size:11.5px; color:var(--sb-text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .col-notsent{ font-size:11px; font-weight:700; letter-spacing:.04em; color:#b54040; white-space:nowrap; }
  .col-doors-t{ font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .col-bar{ height:5px; border-radius:3px; background:var(--sb-surface-muted,#ece6d6); margin-top:6px; overflow:hidden; }
  .col-bar > div{ height:5px; background:#2d7a4f; }
  .col-chev{ font-size:11.5px; color:#9A7209; font-weight:600; white-space:nowrap; }
  .col-act{ font:inherit; font-size:11.5px; padding:5px 10px; border-radius:6px; border:.5px solid var(--sb-border); background:var(--sb-surface); color:var(--sb-text); cursor:pointer; white-space:nowrap; flex-shrink:0; }
  .col-act:hover:not(:disabled){ border-color:#9A7209; }
  .col-act:disabled{ opacity:.5; cursor:not-allowed; }
  .col-act-gold{ color:#9A7209; border-color:#9A7209; font-weight:600; }
  .col-act-gold:hover:not(:disabled){ color:#fff; background:#9A7209; }
  .col-act-green{ color:#fff; background:#2d7a4f; border-color:#2d7a4f; font-weight:600; }
  .col-act-green:hover:not(:disabled){ background:#24633f; border-color:#24633f; }
  .col-act-del{ color:#b54040; }
  .col-act-del:hover:not(:disabled){ color:#fff; background:#b54040; border-color:#b54040; }
  .col-form{ display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end; padding:12px 16px; border-top:.5px solid var(--sb-border); background:var(--sb-surface-muted); font-size:12px; color:var(--sb-text-muted); }
  .col-form label{ display:flex; flex-direction:column; gap:4px; min-width:0; }
  .col-form input, .col-form select{ font:inherit; font-size:13px; padding:7px 9px; border:.5px solid var(--sb-border); border-radius:6px; background:var(--sb-surface); color:var(--sb-text); width:150px; max-width:100%; box-sizing:border-box; }
  .col-form-btn{ font-size:12.5px; padding:8px 12px; }
  .col-form-note{ flex-basis:100%; font-size:12px; overflow-wrap:anywhere; }
  .col-open{ border-top:.5px solid var(--sb-border); padding:2px 16px 12px; }
  .col-door{ display:grid; grid-template-columns:26px minmax(0,1.3fr) minmax(0,1fr) max-content; gap:12px; align-items:center; padding:8px 0; border-bottom:.5px solid var(--sb-border); font-size:13px; }
  .col-door-n{ font-size:11.5px; color:var(--sb-text-muted); }
  .col-door-main{ min-width:0; }
  .col-door-name{ font-weight:600; overflow-wrap:anywhere; }
  .col-door-sub{ font-size:11.5px; color:var(--sb-text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .col-door-step{ min-width:0; display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .col-door-btns{ display:flex; gap:6px; justify-content:flex-end; }
  .col-held{ font-size:11.5px; color:#b54040; overflow-wrap:anywhere; }
  .col-open-acts{ display:flex; flex-wrap:wrap; gap:6px; padding-top:12px; align-items:center; }
  .col-spacer{ flex:1; }
  .col-r{ text-align:right; font-variant-numeric:tabular-nums; }
  .col-ordnum{ font-size:12px; }
  .col-muted{ color:var(--sb-text-muted); }
  .col-pill{ display:inline-block; font-size:11px; font-weight:500; border-radius:999px; padding:2px 9px; white-space:nowrap; flex-shrink:0; max-width:100%; overflow:hidden; text-overflow:ellipsis; }
  .col-pill-status{ background:transparent; border:.5px solid var(--pill-color); color:var(--pill-color); }
  .col-pill-pay{ background:var(--pill-color); color:#fff; }
  @media (max-width:760px){ .col-door{ grid-template-columns:22px minmax(0,1fr); } .col-door-step, .col-door-btns{ grid-column:2; justify-content:flex-start; flex-wrap:wrap; } }
`
if (typeof document !== 'undefined' && !document.getElementById('col-styles')) {
  const tag = document.createElement('style'); tag.id = 'col-styles'; tag.textContent = styles
  document.head.appendChild(tag)
}
