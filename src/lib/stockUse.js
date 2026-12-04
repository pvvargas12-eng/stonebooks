// =============================================================================
// stockUse.js — every yard stone used on an order counts as "saved by stock"
// =============================================================================
// Paul 2026-12-04 (Owner stats showed one stone): "idk why it only says this
// one, we've used many from stock." Only the Stone PR's Confirm match wrote a
// stock_match_log row. Smart Matches, Needs Ordering and the phone put stones
// on orders with no record. Two things here:
//   recordStockUse   — the one write for "this yard stone went on this order",
//                      priced at the Peerless book (the same number a PR shows
//                      as Cost), used by every allocate button.
//   listUncountedStockUses — yard stones sitting on an order with NO record
//                      either way, for the Owner stats review list. A stone on
//                      an order may be the one that was BOUGHT for it, so the
//                      office decides each: count it, or "was bought for it"
//                      (stored as a removed row so it never asks again).
// Read-only except the two record writes into stock_match_log.
// =============================================================================
import { supabase } from './supabase'
import { addStockMatch } from './stockMatches'
import { lineBookCost } from './prCost'
import { stoneTypeFamily } from './inventoryMatch'
import { yardStoneSpecLine } from './yardStone'

const pieceOfStock = (stock) => {
  const fam = stoneTypeFamily(stock?.item_type)
  return fam === 'base' ? 'base' : fam === 'backer' ? 'backer' : fam === 'die' ? 'die' : (fam || 'stone')
}

// What this stone would have cost to order (Peerless book). null = not priced.
export function stockBookValue(stock) {
  const c = lineBookCost({ item_type: stock?.item_type, size: stock?.size, color: stock?.color, quantity: 1 }, 'peerless')
  return c.ok ? { amount: c.unit, basis: c.tier === 'exact' && !c.assumedColor ? 'printed row' : 'book rate' } : { amount: null, basis: null }
}

// bought = true stores the decision "this stone was bought for the order"
// (a removed row: never counted, never asked again).
export async function recordStockUse({ stock, orderId, family = null, by = null, source = null, matchedAt = null, bought = false }) {
  if (!stock?.id || !orderId) return { ok: false, error: 'Missing stone or order' }
  const v = bought ? { amount: null, basis: null } : stockBookValue(stock)
  return addStockMatch({
    orderId, stockId: stock.id, yardTag: stock.yard_tag ?? null, piece: pieceOfStock(stock), family,
    stoneSpec: yardStoneSpecLine(stock) || [stock.item_type, stock.size, stock.color].filter(Boolean).join(' · ') || null,
    supplier: bought ? null : 'Peerless book', savedAmount: v.amount, savedBasis: source ? [v.basis, source].filter(Boolean).join(' · ') : v.basis,
    by, matchedAt,
    removedAt: bought ? new Date().toISOString() : null, removedBy: bought ? `bought for the order${by ? ` (${by})` : ''}` : null,
  })
}

const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out }

// Yard stones on an order with no record. Live stones and the ones that left
// the yard because they were installed; the pre-reset archive is skipped.
export async function listUncountedStockUses() {
  const { data: stones, error } = await supabase.from('inventory_stock')
    .select('id, yard_tag, item_type, category, size, color, allocated_order_id, archived_at, archived_reason, created_at, updated_at')
    .not('allocated_order_id', 'is', null).limit(2000)
  if (error) return { ok: false, error: error.message, rows: [] }
  const live = (stones || []).filter(s => !s.archived_at || /^installed/i.test(s.archived_reason || ''))
  if (!live.length) return { ok: true, rows: [] }

  const { data: logs, error: logErr } = await supabase.from('stock_match_log').select('stock_id, order_id').limit(5000)
  if (logErr) return { ok: false, error: logErr.message, rows: [] }
  const decided = new Set((logs || []).map(l => `${l.stock_id}|${l.order_id}`))
  const open = live.filter(s => !decided.has(`${s.id}|${s.allocated_order_id}`))
  if (!open.length) return { ok: true, rows: [] }

  const orderIds = [...new Set(open.map(s => s.allocated_order_id))]
  const orders = new Map(), lines = []
  for (const ids of chunk(orderIds, 80)) {
    const [o, l] = await Promise.all([
      supabase.from('orders').select('id, order_number, primary_lastname').in('id', ids),
      supabase.from('bulk_order_items').select('order_id, item_type, size, bulk_order_id').in('order_id', ids),
    ])
    for (const r of (o.data || [])) orders.set(r.id, r)
    lines.push(...(l.data || []))
  }
  const prIds = [...new Set(lines.map(l => l.bulk_order_id).filter(Boolean))]
  const prs = new Map()
  for (const ids of chunk(prIds, 80)) {
    const { data } = await supabase.from('bulk_orders').select('id, po_number, status').in('id', ids)
    for (const r of (data || [])) prs.set(r.id, r)
  }

  const rows = open.map(s => {
    const o = orders.get(s.allocated_order_id) || null
    const fam = stoneTypeFamily(s.item_type)
    // A purchase line for the SAME piece on this order = the stone was most
    // likely bought for it, not taken from stock.
    const bought = lines.find(l => l.order_id === s.allocated_order_id && stoneTypeFamily(l.item_type) === fam && prs.get(l.bulk_order_id)?.status !== 'cancelled')
    const v = stockBookValue(s)
    return {
      stock: s, orderId: s.allocated_order_id, orderNumber: o?.order_number || null, family: o?.primary_lastname || null,
      piece: pieceOfStock(s), spec: yardStoneSpecLine(s) || [s.item_type, s.size, s.color].filter(Boolean).join(' · '),
      boughtOn: bought ? (prs.get(bought.bulk_order_id)?.po_number || 'a PR') : null,
      amount: v.amount, basis: v.basis,
      // Best date on record for when the stone went on the order.
      at: s.archived_at ? s.created_at : (s.updated_at || s.created_at),
      installed: !!s.archived_at,
    }
  }).sort((a, b) => (a.boughtOn ? 1 : 0) - (b.boughtOn ? 1 : 0) || (Number(a.stock.yard_tag) || 0) - (Number(b.stock.yard_tag) || 0))
  return { ok: true, rows }
}
