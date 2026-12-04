// =============================================================================
// StockSavingsPanel — "Saved by using stock" on Reports › Owner stats
// =============================================================================
// Paul 2026-11-13: "that's also a number I want to see in owner reports, money
// saved by using stock." Every Confirm match on a Stone PR writes a record
// (stock_match_log) with what the line would have cost in the supplier's price
// book. This panel adds those up: this month, this year, since the record
// began, and the stones behind the number. Removed matches are not counted.
// Read-only. `preload` = smoke mounts only.
// =============================================================================
import { useState, useEffect, useMemo, useCallback } from 'react'
import { fmtUSD, fmtYardTag, getCurrentStaffName } from '../lib/stonebooksData'
import { listStockMatches } from '../lib/stockMatches'
import { listUncountedStockUses, recordStockUse } from '../lib/stockUse'

export default function StockSavingsPanel({ now, onOpenOrder = null, preload = null, preloadUncounted = null }) {
  const [rows, setRows] = useState(preload)
  const [all, setAll] = useState(false)
  // Yard stones on an order with no record either way (lib/stockUse.js).
  const [unc, setUnc] = useState(preloadUncounted)
  const [uncAll, setUncAll] = useState(false)
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const load = useCallback(async () => {
    const [l, u] = await Promise.all([listStockMatches({}).catch(() => []), listUncountedStockUses().catch(e => ({ ok: false, error: String(e?.message || e), rows: [] }))])
    setRows(l); setUnc(u.rows || [])
    if (!u.ok) setErr(`Could not read the yard stones on orders: ${u.error}`)
  }, [])
  useEffect(() => {
    if (preload) return
    let alive = true
    Promise.all([listStockMatches({}).catch(() => []), listUncountedStockUses().catch(e => ({ ok: false, error: String(e?.message || e), rows: [] }))]).then(([l, u]) => {
      if (!alive) return
      setRows(l); setUnc(u.rows || [])
      if (!u.ok) setErr(`Could not read the yard stones on orders: ${u.error}`)
    })
    return () => { alive = false }
  }, [preload])

  // Count it (a saving) or "was bought for it" (never counted, never asked again).
  const decide = async (list, bought) => {
    if (busy || !list.length) return
    setBusy(list.length === 1 ? list[0].stock.id : 'all'); setErr(null)
    const by = await getCurrentStaffName().catch(() => null)
    let failed = null
    for (const u of list) {
      const r = await recordStockUse({ stock: u.stock, orderId: u.orderId, family: u.family, by, source: 'counted after the fact', matchedAt: u.at, bought })
      if (!r.ok) { failed = r.error; break }
    }
    setBusy(null)
    if (failed) setErr(`Could not save: ${failed}`)
    if (preload) { const gone = new Set(list.map(u => u.stock.id)); setUnc(l => (l || []).filter(u => !gone.has(u.stock.id))); return }
    load()
  }

  const sums = useMemo(() => {
    const list = rows || []
    const m0 = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const y0 = new Date(now.getFullYear(), 0, 1).getTime()
    const add = (acc, l) => { acc.n++; acc.usd += Number(l.saved_amount) || 0; if (l.saved_amount == null) acc.unpriced++; return acc }
    const zero = () => ({ n: 0, usd: 0, unpriced: 0 })
    const month = zero(), year = zero(), ever = zero()
    for (const l of list) {
      const t = new Date(l.matched_at).getTime()
      add(ever, l); if (t >= y0) add(year, l); if (t >= m0) add(month, l)
    }
    return { month, year, ever }
  }, [rows, now])

  if (rows == null) return <div className="ost-panel"><div className="ost-panel-head"><span className="ost-panel-title">Saved by using stock</span></div><div className="ssp-note">Loading…</div></div>
  const shown = all ? rows : rows.slice(0, 8)
  const uncList = unc || []
  const likelyStock = uncList.filter(u => !u.boughtOn)
  const uncShown = uncAll ? uncList : uncList.slice(0, 8)
  const likelyUsd = likelyStock.reduce((a, u) => a + (Number(u.amount) || 0), 0)
  const tile = (label, v) => (
    <div className="ssp-tile">
      <div className="ssp-lab">{label}</div>
      <div className="ssp-big">{fmtUSD(v.usd)}</div>
      <div className="ssp-sub">{v.n} yard stone{v.n === 1 ? '' : 's'} used instead of ordered{v.unpriced ? ` · ${v.unpriced} not priced` : ''}</div>
    </div>
  )
  return (
    <div className="ost-panel">
      <style>{CSS}</style>
      <div className="ost-panel-head"><span className="ost-panel-title">Saved by using stock</span></div>
      <div className="ssp-tiles">
        {tile('This month', sums.month)}{tile(`${now.getFullYear()} so far`, sums.year)}{tile('Since the record began', sums.ever)}
      </div>
      {err && <div className="ssp-err">{err}</div>}
      {uncList.length > 0 && (
        <div className="ssp-unc">
          <div className="ssp-unc-head">
            <div className="ssp-unc-title">{uncList.length} yard stone{uncList.length === 1 ? '' : 's'} on orders, not counted yet</div>
            {likelyStock.length > 0 && (
              <button type="button" className="ssp-btn go" disabled={!!busy} onClick={() => { if (window.confirm(`Count ${likelyStock.length} stone${likelyStock.length === 1 ? '' : 's'} as used from stock (${fmtUSD(likelyUsd)})? These are the ones whose order has no purchase line for that piece.`)) decide(likelyStock, false) }}>
                {busy === 'all' ? 'Saving…' : `Count the ${likelyStock.length} with no purchase line · ${fmtUSD(likelyUsd)}`}
              </button>
            )}
          </div>
          <div className="ssp-note" style={{ marginTop: 0 }}>These stones were put on an order from Smart Matches, Needs Ordering or the phone before a record was kept. A stone on an order can also be the one that was bought for it, so say which: count it as stock used, or mark it bought for the order.</div>
          <div className="ssp-list">
            {uncShown.map(u => (
              <div key={u.stock.id} className="ssp-urow">
                <span className="ssp-num">{u.stock.yard_tag != null ? `#${fmtYardTag(u.stock.yard_tag)}` : 'no number'}</span>
                <span className="ssp-fam">
                  <button type="button" className="ssp-link" disabled={!onOpenOrder} onClick={() => onOpenOrder?.(u.orderId)}>{u.family || 'Order'}{u.orderNumber ? ` · ${u.orderNumber}` : ''}</button>
                  <small>{[u.spec, u.installed ? 'installed' : null].filter(Boolean).join(' · ')}</small>
                  <small className={u.boughtOn ? 'ssp-warn' : 'ssp-ok'}>{u.boughtOn ? `${u.boughtOn} has a ${u.piece} line for this order: likely bought for it` : `No purchase line for this ${u.piece} on any PR: likely from stock`}</small>
                </span>
                <span className="ssp-amt">{u.amount != null ? fmtUSD(Number(u.amount)) : 'not priced'}</span>
                <span className="ssp-acts">
                  <button type="button" className="ssp-btn go" disabled={!!busy} onClick={() => decide([u], false)}>{busy === u.stock.id ? 'Saving…' : 'Count as saved'}</button>
                  <button type="button" className="ssp-btn" disabled={!!busy} onClick={() => decide([u], true)}>Was bought for it</button>
                </span>
              </div>
            ))}
          </div>
          {uncList.length > 8 && <button type="button" className="ssp-more" onClick={() => setUncAll(v => !v)}>{uncAll ? 'Show fewer' : `Show all ${uncList.length}`}</button>}
        </div>
      )}
      {rows.length === 0 ? (
        <div className="ssp-note">Nothing counted yet. Each time a yard stone is put on an order (Confirm match on a Stone PR, Allocate on Smart Matches or Needs Ordering), its price in the supplier's book is counted here.</div>
      ) : (
        <>
          <div className="ssp-list">
            {shown.map(l => (
              <button type="button" key={l.id} className="ssp-row" disabled={!onOpenOrder || !l.order_id} onClick={() => onOpenOrder?.(l.order_id)}>
                <span className="ssp-d">{new Date(l.matched_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                <span className="ssp-num">{l.yard_tag != null ? `#${fmtYardTag(l.yard_tag)}` : 'no number'}</span>
                <span className="ssp-fam">{l.family || 'Order'}<small>{[(l.piece || 'stone').toUpperCase(), l.stone_spec, l.po_number, l.supplier].filter(Boolean).join(' · ')}</small></span>
                <span className="ssp-amt">{l.saved_amount != null ? fmtUSD(Number(l.saved_amount)) : '—'}</span>
              </button>
            ))}
          </div>
          {rows.length > 8 && <button type="button" className="ssp-more" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
          <div className="ssp-note">Saved = the listed price of that size and color in the supplier&apos;s book (Peerless or Kani), the same number the PR shows as Cost. Freight and shaped tops are not in it. A match that was removed is not counted.</div>
        </>
      )}
    </div>
  )
}

const CSS = `
  .ssp-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
  .ssp-tile { border: 1px solid #cfe3d3; background: #f7fbf8; border-radius: 10px; padding: 11px 13px; min-width: 0; }
  .ssp-lab { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #1f5c33; font-weight: 700; }
  .ssp-big { font-family: var(--font-m, 'JetBrains Mono'), Consolas, monospace; font-size: 22px; font-weight: 700; color: #1f7a3d; margin-top: 3px; overflow-wrap: anywhere; }
  .ssp-sub, .ssp-note { font-size: 12.5px; color: var(--sb-text-muted, #6f685c); line-height: 1.45; overflow-wrap: anywhere; }
  .ssp-note { margin-top: 8px; }
  .ssp-list { display: flex; flex-direction: column; }
  .ssp-row { display: grid; grid-template-columns: 56px 64px minmax(0, 1fr) auto; gap: 10px; align-items: baseline; padding: 7px 0; border: none; border-top: 1px solid #eee9dd; background: none; font: inherit; font-size: 13px; color: inherit; text-align: left; cursor: pointer; width: 100%; min-width: 0; }
  .ssp-row:disabled { cursor: default; }
  .ssp-d { font-size: 11.5px; color: var(--sb-text-muted, #6f685c); white-space: nowrap; }
  .ssp-num { font-family: var(--font-m, 'JetBrains Mono'), Consolas, monospace; font-weight: 800; white-space: nowrap; }
  .ssp-fam { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
  .ssp-fam small { display: block; font-weight: 400; font-size: 11.5px; color: var(--sb-text-muted, #6f685c); }
  .ssp-amt { font-family: var(--font-m, 'JetBrains Mono'), Consolas, monospace; font-weight: 700; color: #1f7a3d; white-space: nowrap; }
  .ssp-more { margin-top: 6px; background: none; border: none; padding: 0; font: inherit; font-size: 12px; font-weight: 700; color: #6b5d3a; cursor: pointer; text-decoration: underline; }
  .ssp-err { font-size: 12.5px; color: #B3261E; background: rgba(179,38,30,0.08); border-radius: 8px; padding: 7px 10px; margin-bottom: 8px; overflow-wrap: anywhere; }
  .ssp-unc { border: 1px solid #ecd9a6; background: #fffaf0; border-radius: 10px; padding: 11px 13px; margin-bottom: 12px; min-width: 0; }
  .ssp-unc-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
  .ssp-unc-title { font-size: 13.5px; font-weight: 800; color: #6b4e07; min-width: 0; overflow-wrap: anywhere; }
  .ssp-urow { display: grid; grid-template-columns: 64px minmax(0, 1fr) auto auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid #f0e6cc; font-size: 13px; min-width: 0; }
  .ssp-link { background: none; border: none; padding: 0; font: inherit; font-weight: 600; color: inherit; cursor: pointer; text-align: left; overflow-wrap: anywhere; }
  .ssp-link:not(:disabled):hover { text-decoration: underline; }
  .ssp-link:disabled { cursor: default; }
  .ssp-fam small.ssp-ok { color: #1f7a3d; }
  .ssp-fam small.ssp-warn { color: #9a5b00; }
  .ssp-acts { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .ssp-btn { font: inherit; font-size: 12px; font-weight: 700; padding: 5px 11px; border-radius: 8px; border: 1px solid #d9d2c0; background: #fff; color: #4a443a; cursor: pointer; white-space: nowrap; }
  .ssp-btn.go { background: #1f7a3d; border-color: #1f7a3d; color: #fff; }
  .ssp-btn:disabled { opacity: 0.5; cursor: default; }
  @media (max-width: 800px) { .ssp-tiles { grid-template-columns: 1fr; } .ssp-urow { grid-template-columns: 56px minmax(0, 1fr); } .ssp-urow .ssp-amt, .ssp-acts { grid-column: 2; justify-content: flex-start; } }
`
