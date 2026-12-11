// =============================================================================
// prAcks.js — vendor acknowledgements pulled from the inbox (PR-ACK-INBOX)
// =============================================================================
// Paul 2026-12-04: "Peerless sends me this email called acks. I want a way
// where it analyzes the attachments and confirms that the orders are
// acknowledged, or a way that I can confirm myself ... it should be able to
// pull them from the email, the subject is always acks from Peerless."
//
// Flow: find the supplier's "Acks" emails in the synced inbox (messages) →
// each PDF is cached from Gmail (hydrateEmailAttachment) → /api/ai/ack-read
// reads the page → one pr_acks row per PDF. matchAck() lines the read up with
// the open PR lines AT READ TIME (pure, nothing stored). A person confirms:
// the row gets the PR + the line ids it covers; when every line of a PR is
// covered the PR itself is stamped acknowledged (the existing ACK pill).
// Nothing on orders is written from here.
// =============================================================================
import { supabase } from './supabase'
import { hydrateEmailAttachment, updatePRHeader, markBulkOrderStatus } from './stonebooksData'
import { sizeToInches } from './yardStone'
import { stoneTypeFamily } from './inventoryMatch'

const ACK_COLS = 'id, supplier, source, message_id, att_idx, email_at, file_name, file_url, ack_number, ack_date, family_name, read, read_at, read_error, status, bulk_order_id, item_ids, differences, note, confirmed_by, confirmed_at, created_at, replied_at, replied_kind, replied_to, replied_by'
const BUCKET = 'orders-attachments-public'
const isAckFile = (a) => /pdf/i.test(a?.contentType || '') || /\.pdf$/i.test(a?.filename || '')
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }

// ── open PR lines (what an ack can cover) ───────────────────────────────────
// Stone PRs that went to a vendor and are not received / cancelled / recorded.
export async function listOpenPRLines() {
  const { data: prs, error } = await supabase.from('bulk_orders')
    .select('id, po_number, supplier_name, supplier_id, status, placed_at, emailed_at, received_at, recorded, ack_confirmed_at')
    .eq('kind', 'stone').in('status', ['submitted', 'ordered']).is('received_at', null)
    .order('created_at', { ascending: false }).limit(60)
  if (error) return { ok: false, error: error.message, prs: [], lines: [] }
  const open = (prs || []).filter(p => !p.recorded)
  if (!open.length) return { ok: true, prs: [], lines: [] }
  const { data: items, error: iErr } = await supabase.from('bulk_order_items')
    .select('id, bulk_order_id, family_name, order_id, item_type, size, color, quantity, spec_text, specs, is_stock')
    .in('bulk_order_id', open.map(p => p.id))
  if (iErr) return { ok: false, error: iErr.message, prs: open, lines: [] }
  const byId = new Map(open.map(p => [p.id, p]))
  const lines = (items || []).map(it => ({ ...it, pr: byId.get(it.bulk_order_id) || null }))
  return { ok: true, prs: open, lines }
}

// ── the supplier's ack emails in the synced inbox ───────────────────────────
// Senders = the suppliers on file: their email domain, or the exact address
// when the supplier writes from a shared mail service (Glenrock is on aol.com,
// and so is half the world). Subject starts "ack", or says acknowledgement /
// order confirmation (ACK-GLENROCK 2026-12-11: "Glenrock International Inc.
// Attached Order Confirmation").
const SHARED_MAIL = new Set(['aol.com', 'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'msn.com', 'comcast.net', 'verizon.net', 'optonline.net', 'live.com', 'me.com'])
export const ackSenderMatch = (fromEmail, senders) => {
  const from = String(fromEmail || '').trim().toLowerCase()
  return (senders || []).find(s => (SHARED_MAIL.has(s.domain) ? from === s.email : from.endsWith(`@${s.domain}`))) || null
}
export async function listAckEmails({ since = null } = {}) {
  const { data: sups } = await supabase.from('suppliers').select('name, email').not('email', 'is', null)
  const senders = (sups || []).map(s => { const email = String(s.email || '').trim().toLowerCase(); return { name: s.name, email, domain: email.split('@')[1] || '' } }).filter(s => s.domain)
  if (!senders.length) return { ok: true, files: [], emails: 0, note: 'No supplier has an email on file (Inventory › Suppliers).' }
  let q = supabase.from('messages')
    .select('id, from_email, subject, received_at, attachments')
    .eq('direction', 'inbound').or('subject.ilike.ack%,subject.ilike.%acknowledg%,subject.ilike."%order confirmation%"').is('hidden_at', null)
    .order('received_at', { ascending: false }).limit(80)
  if (since) q = q.gte('received_at', new Date(since).toISOString())
  const { data, error } = await q
  if (error) return { ok: false, error: error.message, files: [], emails: 0 }
  const files = []
  let emails = 0
  for (const m of (data || [])) {
    const sup = ackSenderMatch(m.from_email, senders)
    if (!sup) continue   // an "ack..." subject from somebody who is not a supplier
    emails++
    ;(m.attachments || []).forEach((a, idx) => {
      if (!isAckFile(a)) return
      files.push({ messageId: m.id, idx, filename: a.displayName || a.filename || `attachment ${idx + 1}`, emailAt: m.received_at, subject: m.subject, supplier: sup?.name || null })
    })
  }
  return { ok: true, files, emails }
}

export async function listPrAcks({ since = null } = {}) {
  let q = supabase.from('pr_acks').select(ACK_COLS).order('created_at', { ascending: false }).limit(600)
  if (since) q = q.gte('created_at', new Date(since).toISOString())
  const { data, error } = await q
  if (error) return { ok: false, error: error.message, rows: [] }
  return { ok: true, rows: data || [] }
}

// ── the reader ──────────────────────────────────────────────────────────────
async function callReader(url) {
  let token = null
  try { const { data } = await supabase.auth.getSession(); token = data?.session?.access_token || null } catch { /* ignore */ }
  try {
    const res = await fetch('/api/ai/ack-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ url }),
    })
    let j = null
    try { j = await res.json() } catch { /* not json */ }
    if (!res.ok || !j?.ok) {
      if (j?.error === 'ai_not_configured') return { ok: false, error: j?.detail ? 'the AI key saved in Vercel was refused (ANTHROPIC_API_KEY)' : 'the reader has no AI key yet (ANTHROPIC_API_KEY is not set in Vercel)' }
      return { ok: false, error: j?.detail || j?.error || `HTTP ${res.status}` }
    }
    return { ok: true, read: j.read }
  } catch (e) {
    return { ok: false, error: e?.message || 'Could not reach the reader' }
  }
}
const isoDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? s : null)
const rowFromRead = (read) => ({
  ack_number: (read?.ack_number || '').trim() || null,
  ack_date: isoDay(read?.ack_date),
  family_name: (read?.family_name || '').trim() || null,
  read: read || null, read_at: new Date().toISOString(), read_error: read?.readable === false ? 'The page could not be read.' : null,
})

// One PDF from an ack email → cached file → read → pr_acks row. A file that
// could not be read still gets its row (with read_error) so it shows on the
// screen with its PDF and can be confirmed by eye or read again.
export async function readAckFromEmail(file) {
  const h = await hydrateEmailAttachment({ messageId: file.messageId, idx: file.idx })
  if (!h.ok) return { ok: false, error: `Could not get the PDF from the email: ${h.error}` }
  const r = await callReader(h.url)
  const base = { supplier: file.supplier || null, source: 'email', message_id: file.messageId, att_idx: file.idx, email_at: file.emailAt || null, file_name: file.filename || null, file_url: h.url }
  const row = r.ok ? { ...base, ...rowFromRead(r.read) } : { ...base, read_error: r.error }
  const { data: existing } = await supabase.from('pr_acks').select('id, status').eq('message_id', file.messageId).eq('att_idx', file.idx).maybeSingle()
  const q = existing
    ? supabase.from('pr_acks').update(row).eq('id', existing.id)
    : supabase.from('pr_acks').insert(row)
  const { data, error } = await q.select(ACK_COLS).single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, row: data, readOk: r.ok, readError: r.ok ? null : r.error }
}

// The drop box: an ack PDF or picture that did not come through the inbox.
export async function readAckFromUpload(file, { supplier = null } = {}) {
  if (!file) return { ok: false, error: 'No file' }
  const safe = String(file.name || 'acknowledgement').replace(/[^\w.-]+/g, '_')
  const path = `attachments/pr-acks/${crypto.randomUUID()}_${safe}`
  const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type || undefined })
  if (upErr) return { ok: false, error: upErr.message }
  const { data: u } = supabase.storage.from(BUCKET).getPublicUrl(path)
  const r = await callReader(u.publicUrl)
  const base = { supplier, source: 'upload', file_name: file.name || safe, file_url: u.publicUrl }
  const row = r.ok ? { ...base, ...rowFromRead(r.read) } : { ...base, read_error: r.error }
  const { data, error } = await supabase.from('pr_acks').insert(row).select(ACK_COLS).single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, row: data, readOk: r.ok, readError: r.ok ? null : r.error }
}

// Read a row's file again (a failed read, or a revised page).
export async function rereadAck(ack) {
  if (!ack?.file_url) return { ok: false, error: 'No file on this acknowledgement' }
  const r = await callReader(ack.file_url)
  if (!r.ok) {
    await supabase.from('pr_acks').update({ read_error: r.error }).eq('id', ack.id)
    return { ok: false, error: r.error }
  }
  const { data, error } = await supabase.from('pr_acks').update(rowFromRead(r.read)).eq('id', ack.id).select(ACK_COLS).single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, row: data }
}

// ── lining an ack up with the PR lines (PURE) ───────────────────────────────
const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '')
export function sameFamily(a, b) {
  const A = normName(a), B = normName(b)
  if (!A || !B) return false
  if (A === B) return true
  // "Fairman" vs "FAIRMAN, J" / "Savage Jr": one contains the other, 4+ letters.
  const [s, l] = A.length <= B.length ? [A, B] : [B, A]
  return s.length >= 4 && l.includes(s)
}
const sameSize = (a, b) => {
  const A = sizeToInches(a), B = sizeToInches(b)
  if (A.length < 2 || B.length < 2 || A.length !== B.length) return null   // cannot tell
  const sorted = (x) => [...x].sort((p, q) => p - q)
  const sa = sorted(A), sb = sorted(B)
  return sa.every((v, i) => Math.abs(v - sb[i]) <= 0.5)
}
const colorWords = (c) => String(c || '').toLowerCase().replace(/grey/g, 'gray').replace(/\b(med|medium|md|dk|dark|lt|light)\b/g, ' ').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean)
const COLOR_FILLER = new Set(['granite', 'gray', 'stone', 'color'])
// true = agree · false = differ · 'check' = share a word but each has one the other lacks
// ("Mountain Rose" vs "Morning Rose") · null = cannot tell
const sameColor = (a, b) => {
  const A = colorWords(a).filter(w => !COLOR_FILLER.has(w)), B = colorWords(b).filter(w => !COLOR_FILLER.has(w))
  if (!A.length || !B.length) return null
  if (!A.some(w => B.includes(w))) return false
  return A.some(w => !B.includes(w)) && B.some(w => !A.includes(w)) ? 'check' : true
}
// Finish words both pages state: the shape of the top and the polish count.
const TOP_WORD = { rk: 'rock', serpentine: 'serp', str: 'flat', straight: 'flat' }
const topOf = (s) => { const m = String(s || '').toLowerCase().match(/\b(rock|rk|serp|serpentine|oval|flat|straight|str|apex)\s*top\b/); return m ? (TOP_WORD[m[1]] || m[1]) : null }
const polishOf = (s) => { const t = String(s || '').toLowerCase(); if (/\ball\s*pol/.test(t)) return '5'; const m = t.match(/\bp\s?([1-5])\b/) || t.match(/\bpol(?:ish|ished)?\s*([1-5])\b/); return m ? m[1] : null }
const finishFlags = (line, ackLine) => {
  const mine = [line.spec_text, line.specs].filter(Boolean).join(' '), theirs = [ackLine.finish, ackLine.description].filter(Boolean).join(' ')
  const out = []
  const t1 = topOf(mine), t2 = topOf(theirs)
  if (t1 && t2 && t1 !== t2) out.push(`TOP: ${t2.toUpperCase()} vs ${t1.toUpperCase()}`)
  const p1 = polishOf(mine), p2 = polishOf(theirs)
  if (p1 && p2 && p1 !== p2) out.push(`POLISH ${p2} vs ${p1}`)
  return out
}
const famOfAckLine = (l) => stoneTypeFamily(l?.item_type) || stoneTypeFamily(l?.description)

// → { pr, rows: [{ line, ackLine, flags: [] }], extra: [ackLines], clean, candidates }
//   pr null = no open PR line carries this family name.
// taken = line ids already covered by another CONFIRMED ack.
export function matchAck(ack, openLines, taken = new Set()) {
  const out = { pr: null, rows: [], extra: [], clean: false, candidates: [] }
  const fam = ack?.family_name
  const mine = (openLines || []).filter(l => sameFamily(l.family_name, fam))
  if (!mine.length) return out
  // Several PRs can carry the family: prefer lines no other ack covers, then
  // the newest PR sent on or before the ack's day.
  const ackDay = ack.ack_date ? new Date(`${ack.ack_date}T23:59:59`).getTime() : (ack.email_at ? new Date(ack.email_at).getTime() : Date.now())
  const byPr = new Map()
  for (const l of mine) { if (!byPr.has(l.bulk_order_id)) byPr.set(l.bulk_order_id, []); byPr.get(l.bulk_order_id).push(l) }
  const ranked = [...byPr.entries()].map(([id, ls]) => {
    const pr = ls[0].pr
    const sent = new Date(pr?.emailed_at || (pr?.placed_at ? `${String(pr.placed_at).slice(0, 10)}T12:00:00` : 0)).getTime() || 0
    const free = ls.filter(l => !taken.has(l.id)).length
    return { id, pr, ls, free, before: sent <= ackDay + 864e5, sent }
  }).sort((a, b) => (b.free > 0) - (a.free > 0) || (b.before - a.before) || (b.sent - a.sent))
  out.candidates = ranked.map(r => r.pr).filter(Boolean)
  const pick = ranked[0]
  out.pr = pick.pr
  const ackLines = [...(ack?.read?.lines || [])]
  for (const line of pick.ls) {
    const f = stoneTypeFamily(line.item_type)
    // Same kind of piece first, then same size.
    let i = ackLines.findIndex(a => famOfAckLine(a) === f && sameSize(a.size, line.size) !== false)
    if (i < 0) i = ackLines.findIndex(a => sameSize(a.size, line.size) === true)
    if (i < 0) i = ackLines.findIndex(a => famOfAckLine(a) === f)
    const ackLine = i >= 0 ? ackLines.splice(i, 1)[0] : null
    const flags = []
    if (!ackLine) flags.push('NOT ON THE ACK')
    else {
      const sz = sameSize(ackLine.size, line.size)
      if (sz === false) flags.push('SIZE DIFFERS')
      else if (sz === null && (line.size || ackLine.size)) flags.push('CHECK SIZE')
      const co = sameColor(ackLine.color || ackLine.description, line.color)
      if (co === false) flags.push('COLOR DIFFERS')
      else if (co === 'check') flags.push('CHECK COLOR NAME')
      flags.push(...finishFlags(line, ackLine))
      const q1 = Math.max(1, Number(line.quantity) || 1), q2 = Math.max(1, Number(ackLine.qty) || 1)
      if (q1 !== q2) flags.push(`QTY ${q2} vs ${q1}`)
    }
    out.rows.push({ line, ackLine, flags })
  }
  out.extra = ackLines
  out.clean = out.rows.length > 0 && out.rows.every(r => r.flags.length === 0) && out.extra.length === 0
  return out
}

// For the Procurement table: { prId: { total, confirmed } } over the open PRs.
export async function getAckCoverageByPr() {
  try {
    const [pl, ak] = await Promise.all([listOpenPRLines(), listPrAcks({})])
    if (!pl.ok || !ak.ok) return {}
    const cov = ackCoverage(ak.rows || [])
    const m = {}
    for (const p of pl.prs) m[p.id] = { total: pl.lines.filter(l => l.bulk_order_id === p.id).length, confirmed: cov.get(p.id)?.size || 0 }
    return m
  } catch { return {} }
}

// Lines covered by confirmed acks, per PR: Map(prId → Set(lineId)).
export function ackCoverage(acks) {
  const m = new Map()
  for (const a of (acks || [])) {
    if (a.status !== 'confirmed' || !a.bulk_order_id) continue
    if (!m.has(a.bulk_order_id)) m.set(a.bulk_order_id, new Set())
    for (const id of (a.item_ids || [])) m.get(a.bulk_order_id).add(id)
  }
  return m
}

// ── the person's decisions ──────────────────────────────────────────────────
// Confirm: this ack covers these PR lines. When every line of the PR is then
// covered, the PR itself is stamped acknowledged (and a Submitted PR reads
// Ordered, the same as the by-hand Ack window).
export async function confirmPrAck(ack, { bulkOrderId, itemIds, differences = null, note = null, by = null }) {
  if (!ack?.id || !bulkOrderId) return { ok: false, error: 'Pick the PR this acknowledgement belongs to.' }
  const stamp = new Date().toISOString()
  const { error } = await supabase.from('pr_acks').update({
    status: 'confirmed', bulk_order_id: bulkOrderId, item_ids: itemIds || [], differences: differences || null,
    note: note || null, confirmed_by: by, confirmed_at: stamp,
  }).eq('id', ack.id)
  if (error) return { ok: false, error: error.message }
  let prDone = false
  try {
    const [{ data: items }, { data: acks }, { data: pr }] = await Promise.all([
      supabase.from('bulk_order_items').select('id').eq('bulk_order_id', bulkOrderId),
      supabase.from('pr_acks').select('item_ids').eq('bulk_order_id', bulkOrderId).eq('status', 'confirmed'),
      supabase.from('bulk_orders').select('id, status, received_at, ack_confirmed_at').eq('id', bulkOrderId).maybeSingle(),
    ])
    const covered = new Set((acks || []).flatMap(a => a.item_ids || []))
    const all = (items || []).length > 0 && (items || []).every(i => covered.has(i.id))
    if (all && pr && !pr.ack_confirmed_at) {
      const r = await updatePRHeader(bulkOrderId, { ack_confirmed_at: stamp, ack_confirmed_by: by || 'staff', ack_note: 'Every line confirmed from the vendor acknowledgements' })
      if (r.ok) { prDone = true; if (pr.status === 'submitted' && !pr.received_at) await markBulkOrderStatus(bulkOrderId, 'ordered') }
    }
  } catch { /* the ack itself is saved; the PR stamp can be set from the Ack window */ }
  return { ok: true, prDone }
}

// A stock order the vendor confirmed that has no PR in Stonebooks (Glenrock's
// bronze backers): a person read the page and says it is right. Confirmed with
// no PR and no lines; nothing else is written.
export async function verifyAckWithoutPr(ackId, { by = null } = {}) {
  const { error } = await supabase.from('pr_acks').update({
    status: 'confirmed', bulk_order_id: null, item_ids: [], differences: null,
    note: 'Verified by eye. No PR in Stonebooks for this order.', confirmed_by: by, confirmed_at: new Date().toISOString(),
  }).eq('id', ackId)
  return error ? { ok: false, error: error.message } : { ok: true }
}

export async function dismissPrAck(ackId, { note = null, by = null } = {}) {
  const { error } = await supabase.from('pr_acks').update({ status: 'dismissed', note: note || null, confirmed_by: by, confirmed_at: new Date().toISOString(), bulk_order_id: null, item_ids: [] }).eq('id', ackId)
  return error ? { ok: false, error: error.message } : { ok: true }
}

// Back to "needs your check" (undo a confirm or a dismiss). The PR's own
// acknowledged stamp is NOT removed here: take it off in the Ack window.
export async function reopenPrAck(ackId) {
  const { error } = await supabase.from('pr_acks').update({ status: 'new', bulk_order_id: null, item_ids: [], differences: null, confirmed_by: null, confirmed_at: null }).eq('id', ackId)
  return error ? { ok: false, error: error.message } : { ok: true }
}

// The reply to the vendor (confirming, or asking for changes) is stamped on
// every acknowledgement it covered.
export async function markAcksReplied(ids, { kind, to = null, by = null } = {}) {
  const list = (ids || []).filter(Boolean)
  if (!list.length) return { ok: true }
  const { error } = await supabase.from('pr_acks').update({ replied_at: new Date().toISOString(), replied_kind: kind, replied_to: to, replied_by: by }).in('id', list)
  return error ? { ok: false, error: error.message } : { ok: true }
}

// The nav badge: ack PDFs sitting in the inbox not read yet + acks read and
// waiting for a person. 0 on any error (a badge never blocks the shell).
export async function getAckInboxCount() {
  try {
    const { data: prs } = await supabase.from('bulk_orders')
      .select('id, placed_at, emailed_at, recorded').eq('kind', 'stone').in('status', ['submitted', 'ordered']).is('received_at', null).limit(60)
    const since = ackWindowStart((prs || []).filter(p => !p.recorded), Date.now())
    const [em, ak] = await Promise.all([
      listAckEmails({ since }),
      supabase.from('pr_acks').select('message_id, att_idx, status').limit(2000),
    ])
    const rows = ak.data || []
    const have = new Set(rows.filter(a => a.message_id).map(a => `${a.message_id}|${a.att_idx}`))
    const unread = (em.files || []).filter(f => !have.has(`${f.messageId}|${f.idx}`)).length
    return unread + rows.filter(a => a.status === 'new').length
  } catch { return 0 }
}

// How far back to look for ack emails: the oldest open PR's day, at most 60 days.
export function ackWindowStart(prs, nowMs) {
  const floor = nowMs - 60 * 864e5
  let t = nowMs - 14 * 864e5
  for (const p of (prs || [])) {
    const v = p.emailed_at || (p.placed_at ? `${String(p.placed_at).slice(0, 10)}T12:00:00` : null)
    const ms = v ? new Date(v).getTime() : NaN
    if (Number.isFinite(ms) && ms < t) t = ms
  }
  return dayStart(Math.max(t, floor)).toISOString()
}
