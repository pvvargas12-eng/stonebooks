// =============================================================================
// InventoryProcurement — purchase requests (Stone / Photo / Etching) list +
// builder + editor + print. One kind-tabbed surface; each kind pulls from its own
// needs + suppliers. Only Stone PRs touch an order milestone on submit.
// =============================================================================

import { useState, useEffect, useCallback } from 'react'
import { listPRs, markBulkOrderStatus, submitPR, cancelPR, deletePR } from '../lib/stonebooksData'
import { PR_KIND_LIST, prKind } from '../lib/prKinds'
import StonePRBuilder from './StonePRBuilder'
import StonePRPrint from './StonePRPrint'
import StonePREditor from './StonePREditor'
import StonePRWorkspace from './StonePRWorkspace'
import PRAckModal from './PRAckModal'
import PREmailModal from './PREmailModal'
import { getAckCoverageByPr } from '../lib/prAcks'

const fmtDate = (d) => {
  if (!d) return '—'
  const dt = new Date(String(d).slice(0, 10) + 'T00:00:00')
  return isNaN(dt) ? String(d) : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
function statusOf(pr) {
  if (pr.status === 'cancelled') return 'cancelled'
  if (pr.received_at) return 'received'
  if (pr.status === 'submitted') return 'submitted'
  if (pr.status === 'draft') return 'draft'
  return 'ordered'
}
// Days since the vendor got the PR (emailed, else the PR date). A PR with no
// acknowledgement after ACK_LATE_DAYS reads late.
const ACK_LATE_DAYS = 3
const daysSince = (v, nowMs) => { if (!v) return null; const t = new Date(String(v).length <= 10 ? `${v}T12:00:00` : v).getTime(); return Number.isFinite(t) ? Math.max(0, Math.floor((nowMs - t) / 86400000)) : null }
const shortDate = (v) => { const d = new Date(v); return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
const STATUS_LABEL = { draft: 'Draft', submitted: 'Submitted', ordered: 'Ordered', received: 'Received', cancelled: 'Cancelled' }

export default function InventoryProcurement({ autoNew = false, onConsumeAutoNew, onOpenAcks = null }) {
  const [kind, setKind] = useState('stone')
  const K = prKind(kind)
  const [prs, setPrs] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState(null)
  const [showBuilder, setShowBuilder] = useState(false)
  const [showRecord, setShowRecord] = useState(false)
  const [printId, setPrintId] = useState(null)
  const [editId, setEditId] = useState(null)
  // PR-ACK (Paul 2026-09-17): the vendor acknowledgement compare/confirm modal.
  const [ackPr, setAckPr] = useState(null)
  // PR-ACK-INBOX (2026-12-04): lines of each open PR confirmed from the vendor's
  // ack emails ({ prId: { total, confirmed } }), reported by the inbox panel.
  const [ackCov, setAckCov] = useState({})
  // PR-EMAIL (Paul 2026-11-17): the vendor email preview. Opens by itself
  // right after Submit, and from the Email link on any live PR.
  const [emailPr, setEmailPr] = useState(null)
  const [banner, setBanner] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [nowMs] = useState(() => Date.now())

  const load = useCallback(async () => {
    setLoading(true)
    const r = await listPRs(kind)
    setLoadErr(r.ok ? null : r.error)
    setPrs(r.rows || [])
    setLoading(false)
  }, [kind])
  useEffect(() => { load() }, [load])
  // The acknowledgements live on their own Inventory tab; this table only wears the count.
  useEffect(() => {
    if (kind !== 'stone') return
    let alive = true
    getAckCoverageByPr().then(m => { if (alive) setAckCov(m) })
    return () => { alive = false }
  }, [kind, prs])

  // Opened via the Dashboard "Build PR" button → auto-open the (stone) builder once.
  useEffect(() => {
    if (autoNew) { setShowBuilder(true); onConsumeAutoNew?.() }
  }, [autoNew, onConsumeAutoNew])

  const markOrdered = async (pr) => {
    const r = await markBulkOrderStatus(pr.id, 'ordered')
    if (r.ok) load(); else window.alert(`Couldn’t update: ${r.error}`)
  }

  const doSubmit = async (pr) => {
    const msg = kind === 'stone'
      ? `Submit ${pr.po_number || 'this PR'}?\n\nThis marks every order on it as “stone ordered.”`
      : `Submit ${pr.po_number || 'this PR'} to the ${K.label.toLowerCase()} supplier?`
    if (!window.confirm(msg)) return
    setBusyId(pr.id); setBanner(null)
    const r = await submitPR(pr.id, kind)
    setBusyId(null)
    if (!r.ok) { setBanner({ kind: 'err', text: `Couldn’t submit: ${r.error}` }); return }
    const text = kind === 'stone'
      ? `${pr.po_number || 'PR'} submitted — marked ${r.marked} of ${r.orderCount} order${r.orderCount === 1 ? '' : 's'} as stone ordered.${r.milestoneError ? ` (Note: ${r.milestoneError})` : ''}`
      : `${pr.po_number || 'PR'} submitted to the supplier.`
    setBanner({ kind: 'ok', text: `${text} Check the email to the vendor before it goes.` })
    setEmailPr(pr)
    load()
  }
  const doCancel = async (pr) => {
    const msg = kind === 'stone'
      ? `Cancel ${pr.po_number || 'this PR'}?\n\nIt stays on record as cancelled, and every order on it reverts to NOT stone-ordered.`
      : `Cancel ${pr.po_number || 'this PR'}?\n\nIt stays on record as cancelled.`
    if (!window.confirm(msg)) return
    setBusyId(pr.id); setBanner(null)
    const r = await cancelPR(pr.id, kind)
    setBusyId(null)
    if (!r.ok) { setBanner({ kind: 'err', text: `Couldn’t cancel: ${r.error}` }); return }
    const text = kind === 'stone'
      ? `${pr.po_number || 'PR'} cancelled — reverted ${r.reverted} order${r.reverted === 1 ? '' : 's'} to not-ordered.`
      : `${pr.po_number || 'PR'} cancelled.`
    setBanner({ kind: 'ok', text })
    load()
  }
  const doDelete = async (pr) => {
    const tail = kind === 'stone' && !pr.recorded ? ' Any order it marked “stone ordered” reverts to not-ordered.' : pr.recorded ? ' Recorded PRs never touched orders, so nothing reverts.' : ''
    if (!window.confirm(`Delete ${pr.po_number || 'this PR'} permanently?\n\nThis removes the PR and its line items.${tail} This cannot be undone.`)) return
    setBusyId(pr.id); setBanner(null)
    const r = await deletePR(pr.id, kind)
    setBusyId(null)
    if (!r.ok) { setBanner({ kind: 'err', text: `Couldn’t delete: ${r.error}` }); return }
    const text = (kind === 'stone' && r.reverted) ? `${pr.po_number || 'PR'} deleted — reverted ${r.reverted} order${r.reverted === 1 ? '' : 's'} to not-ordered.` : `${pr.po_number || 'PR'} deleted.`
    setBanner({ kind: 'ok', text })
    load()
  }

  const itemCount = (pr) => (Array.isArray(pr.items) ? (pr.items[0]?.count ?? pr.items.length) : null)
  const switchKind = (k) => { if (k !== kind) { setKind(k); setBanner(null) } }

  return (
    <div className="ipr">
      <style>{IPR_CSS}</style>

      <div className="ipr-tabs">
        {PR_KIND_LIST.map(k => (
          <button key={k} type="button" className={`ipr-tab${k === kind ? ' on' : ''}`} onClick={() => switchKind(k)}>{prKind(k).label}</button>
        ))}
      </div>

      <div className="ipr-head">
        <span className="ipr-sub">
          {kind === 'stone'
            ? 'Stone purchase requests — Submit marks its orders “stone ordered” and opens the email to the vendor for you to check before it goes. Recorded PRs document outside purchases and never touch orders.'
            : `${K.noun} purchase requests — print + send to your ${K.label.toLowerCase()} supplier.`}
        </span>
        <span className="ipr-head-btns">
          {kind === 'stone' && (
            <button type="button" className="sb-btn-secondary" title="Document a PR that was already placed outside Stonebooks — lands as Ordered, receivable, never changes any order"
              onClick={() => setShowRecord(true)}>Record existing Stone PR</button>
          )}
          <button type="button" className="sb-btn-primary" onClick={() => setShowBuilder(true)}>+ New {K.noun} PR</button>
        </span>
      </div>

      {banner && <div className={`ipr-banner ipr-banner-${banner.kind}`}>{banner.text}<button type="button" className="ipr-banner-x" onClick={() => setBanner(null)}>×</button></div>}

      {kind === 'stone' && !loadErr && onOpenAcks && <div style={{ fontSize: 12.5, color: '#6B6456', margin: '0 0 10px' }}>Vendor acknowledgements are on their own tab. <button type="button" onClick={onOpenAcks} style={{ font: 'inherit', fontWeight: 700, color: '#9A7209', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}>Open Acknowledgements</button></div>}

      {loading ? (
        <div className="sb-empty">Loading purchase requests…</div>
      ) : loadErr ? (
        <div className="sb-empty">Procurement isn’t available yet.<br /><span className="ipr-muted">Run the procurement migration (suppliers + bulk_order_items) in Studio, then refresh.</span></div>
      ) : prs.length === 0 ? (
        <div className="sb-empty">No {K.label.toLowerCase()} purchase requests yet.<br /><span className="ipr-muted">Click <strong>+ New {K.noun} PR</strong> to build one.</span></div>
      ) : (
        <div className="ipr-table-wrap">
          <table className="ipr-table">
            <thead><tr><th>PR #</th><th>Supplier</th><th>Date</th><th>Requested</th><th className="ipr-num">Lines</th><th>Status</th><th /></tr></thead>
            <tbody>
              {prs.map(pr => {
                const st = statusOf(pr)
                const waitDays = daysSince(pr.emailed_at || pr.placed_at, nowMs)
                const ackLate = waitDays != null && waitDays >= ACK_LATE_DAYS
                return (
                  <tr key={pr.id}>
                    <td className="ipr-mono">{pr.po_number || '—'}</td>
                    <td className="ipr-sup">{pr.supplier_name || '—'}</td>
                    <td>{fmtDate(pr.placed_at)}</td>
                    <td>{fmtDate(pr.supplier_eta)}</td>
                    <td className="ipr-num">{itemCount(pr) ?? '—'}</td>
                    <td>
                      <span className={`ipr-pill ipr-pill-${st}`}>{STATUS_LABEL[st]}</span>
                      {pr.recorded && <span className="ipr-pill ipr-pill-recorded" title="Recorded outside purchase — never writes to orders">REC</span>}
                      {/* PR-ACK: a submitted/ordered PR isn't official until the
                          vendor's acknowledgement is compared + confirmed. */}
                      {!pr.recorded && pr.emailed_at && (
                        <span className="ipr-pill ipr-pill-emailed" title={`Emailed ${shortDate(pr.emailed_at)}${pr.emailed_to ? ` to ${pr.emailed_to}` : ''}${pr.emailed_by ? ` by ${pr.emailed_by}` : ''}`}>EMAILED {shortDate(pr.emailed_at).toUpperCase()}</span>
                      )}
                      {!pr.recorded && (st === 'submitted' || st === 'ordered') && !pr.emailed_at && (
                        <button type="button" className="ipr-pill ipr-pill-notsent" title="This PR has not been emailed from Stonebooks. Click to open the email to the vendor." onClick={() => setEmailPr(pr)}>NOT EMAILED</button>
                      )}
                      {!pr.recorded && (st === 'submitted' || st === 'ordered') && !pr.ack_confirmed_at && (
                        <button type="button" className={`ipr-pill ipr-pill-noack${ackLate ? ' ipr-pill-noack-late' : ''}`}
                          title={`${ackLate ? `No acknowledgement after ${waitDays} days: call or email the vendor. ` : ''}Upload the vendor's order acknowledgement and confirm the data`} onClick={() => setAckPr(pr)}>{ackCov[pr.id]?.confirmed ? `ACK ${ackCov[pr.id].confirmed} OF ${ackCov[pr.id].total}` : 'NO ACK'}{ackLate ? ` · ${waitDays} DAYS` : ''}</button>
                      )}
                      {!pr.recorded && pr.ack_confirmed_at && (
                        <button type="button" className="ipr-pill ipr-pill-ack" title={`Acknowledgement confirmed by ${pr.ack_confirmed_by || 'staff'}`} onClick={() => setAckPr(pr)}>ACK ✓</button>
                      )}
                    </td>
                    <td className="ipr-actions">
                      <button type="button" className="ipr-link" disabled={busyId === pr.id} onClick={() => setPrintId(pr.id)}>Print</button>
                      {!pr.recorded && st !== 'cancelled' && (
                        <button type="button" className="ipr-link" disabled={busyId === pr.id} title="Preview the email to the vendor, with the sheet attached, before it is sent" onClick={() => setEmailPr(pr)}>Email</button>
                      )}
                      {!pr.recorded && st !== 'draft' && st !== 'cancelled' && (
                        <button type="button" className="ipr-link" disabled={busyId === pr.id} onClick={() => setAckPr(pr)}>Ack</button>
                      )}
                      {st !== 'received' && st !== 'cancelled' && <button type="button" className="ipr-link" disabled={busyId === pr.id} onClick={() => setEditId(pr.id)}>Edit</button>}
                      {!pr.recorded && (st === 'draft' || st === 'ordered') && <button type="button" className="ipr-link ipr-link-go" disabled={busyId === pr.id} onClick={() => doSubmit(pr)}>Submit</button>}
                      {st === 'draft' && <button type="button" className="ipr-link" disabled={busyId === pr.id} onClick={() => markOrdered(pr)}>Mark ordered</button>}
                      {st === 'submitted' && <button type="button" className="ipr-link ipr-link-warn" disabled={busyId === pr.id} onClick={() => doCancel(pr)}>Cancel</button>}
                      <button type="button" className="ipr-link ipr-link-del" disabled={busyId === pr.id} onClick={() => doDelete(pr)}>Delete</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* STONE PRs use the full-screen split workspace (Paul 2026-07-23);
          photo/etching keep the compact builder/editor. */}
      {showBuilder && (kind === 'stone' ? (
        <StonePRWorkspace mode="new"
          onClose={() => setShowBuilder(false)}
          onSaved={(id) => { setShowBuilder(false); load(); if (id) setPrintId(id) }} />
      ) : (
        <StonePRBuilder
          kind={kind}
          onClose={() => setShowBuilder(false)}
          onSaved={(id) => { setShowBuilder(false); load(); if (id) setPrintId(id) }}
        />
      ))}
      {showRecord && (
        <StonePRWorkspace mode="record"
          onClose={() => setShowRecord(false)}
          onSaved={() => { setShowRecord(false); setBanner({ kind: 'ok', text: 'Recorded — the PR is on the books as Ordered and receivable. No order was touched; check Reconcile for differences.' }); load() }} />
      )}
      {printId && <StonePRPrint bulkOrderId={printId} kind={kind} onClose={() => setPrintId(null)} />}
      {emailPr && (
        <PREmailModal bulkOrderId={emailPr.id} kind={kind}
          onClose={() => setEmailPr(null)}
          onSent={(where) => { setBanner({ kind: 'ok', text: `${emailPr.po_number || 'PR'} emailed to ${where}.` }); load() }} />
      )}
      {ackPr && (
        <PRAckModal pr={ackPr}
          onClose={() => setAckPr(null)}
          onSaved={() => { setAckPr(null); setBanner({ kind: 'ok', text: 'Acknowledgement confirmed — the PR is official.' }); load() }} />
      )}
      {editId && (kind === 'stone' ? (
        <StonePRWorkspace mode="edit" bulkOrderId={editId}
          onClose={() => setEditId(null)}
          onSaved={() => { setEditId(null); setBanner({ kind: 'ok', text: 'PR updated.' }); load() }} />
      ) : (
        <StonePREditor bulkOrderId={editId} kind={kind} onClose={() => setEditId(null)} onSaved={() => { setEditId(null); setBanner({ kind: 'ok', text: 'PR lines updated.' }); load() }} />
      ))}
    </div>
  )
}

const IPR_CSS = `
  .ipr-tabs { display: flex; gap: 4px; margin-bottom: 16px; border-bottom: 1px solid var(--sb-border, #e4e0d4); }
  .ipr-tab { background: none; border: none; border-bottom: 2px solid transparent; font: inherit; font-size: 14px; font-weight: 600; color: var(--sb-text-muted, #8a7f6c); padding: 8px 16px; cursor: pointer; margin-bottom: -1px; }
  .ipr-tab.on { color: #6b5d3a; border-bottom-color: #9A7209; }
  .ipr-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 18px; flex-wrap: wrap; }
  .ipr-sub { font-size: 13.5px; color: var(--sb-text-muted, #6b6256); }
  .ipr-muted { color: var(--sb-text-muted, #8a7f6c); font-size: 13px; }
  .ipr-table-wrap { overflow-x: auto; border: 1px solid var(--sb-border, #e4e0d4); border-radius: 12px; background: var(--sb-surface, #fff); }
  .ipr-table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .ipr-table th { text-align: left; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--sb-text-muted, #8a7f6c); padding: 11px 14px; border-bottom: 1px solid var(--sb-border, #e4e0d4); }
  .ipr-table td { padding: 10px 14px; border-bottom: 1px solid var(--sb-border-soft, #f0ece2); }
  .ipr-table tr:last-child td { border-bottom: 0; }
  .ipr-mono { font-family: var(--font-m, 'JetBrains Mono'), monospace; font-size: 12.5px; }
  .ipr-sup { font-weight: 700; }
  .ipr-num { text-align: center; }
  .ipr-pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .ipr-pill-draft { background: #ece9e3; color: #6b6256; }
  .ipr-pill-submitted { background: #e4eefb; color: #2563a8; }
  .ipr-pill-ordered { background: #ede8f7; color: #6d49b8; }
  .ipr-pill-received { background: #e7f3ea; color: #1f7a3d; }
  .ipr-pill-cancelled { background: #f3e6e5; color: #b3261e; }
  .ipr-pill-recorded { background: #ede8f7; color: #6d49b8; margin-left: 5px; }
  .ipr-pill-noack { background: #fdeced; color: #b3261e; margin-left: 5px; border: none; font: inherit; font-size: 11px; font-weight: 800; cursor: pointer; }
  .ipr-pill-noack-late { background: #b3261e; color: #fff; }
  .ipr-pill-emailed { background: #e7f3ea; color: #1f7a3d; margin-left: 5px; }
  .ipr-pill-notsent { background: #fbf1da; color: #8a4b00; margin-left: 5px; border: none; font: inherit; font-size: 11px; font-weight: 800; cursor: pointer; }
  .ipr-pill-noack:hover { background: #b3261e; color: #fff; }
  .ipr-pill-ack { background: #e7f3ea; color: #1f7a3d; margin-left: 5px; border: none; font: inherit; font-size: 11px; font-weight: 700; cursor: pointer; }
  .ipr-pill-ack:hover { background: #1f7a3d; color: #fff; }
  .ipr-head-btns { display: flex; gap: 10px; flex-wrap: wrap; }
  .ipr-actions { display: flex; gap: 12px; flex-wrap: wrap; }
  .ipr-link { background: none; border: none; font: inherit; font-size: 13px; font-weight: 600; color: #9A7209; cursor: pointer; padding: 0; }
  .ipr-link:hover { text-decoration: underline; }
  .ipr-link:disabled { opacity: 0.45; cursor: default; text-decoration: none; }
  .ipr-link-go { color: #1f7a3d; }
  .ipr-link-warn { color: #b3261e; }
  .ipr-link-del { color: #b3261e; }
  .ipr-banner { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-radius: 9px; font-size: 13.5px; font-weight: 600; margin-bottom: 16px; }
  .ipr-banner-ok { background: #e7f3ea; color: #1f7a3d; }
  .ipr-banner-err { background: #fdeced; color: #b3261e; }
  .ipr-banner-x { margin-left: auto; background: none; border: none; font-size: 18px; line-height: 1; color: inherit; opacity: 0.6; cursor: pointer; }
`
