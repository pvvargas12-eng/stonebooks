// =============================================================================
// Cemetery rules + documents (CEM-RULES, 2026-12-04)
// =============================================================================
// Paul: "what's most important is using this to see what is allowed in that
// section ... for Alpine certain sections are slants only ... I also have pdfs
// for many cemeteries and maps that I would want to scan and upload."
//
// cemetery_rules      scope 'section' = one section / block / lot;
//                     scope 'general' = the whole cemetery (section_name is the
//                     label, note is the rule).
// cemetery_documents  the cemetery's papers (rules sheets, price lists, forms).
//                     Map pictures stay in cemetery_maps.
// A rule with confirmed_at null was read from a document and is waiting on the
// office: it shows, tagged NOT CONFIRMED, until somebody confirms it.
// =============================================================================
import { supabase } from './supabase'

export const STONE_TYPES = [
  { code: 'upright',        label: 'Single upright' },
  { code: 'double_upright', label: 'Double upright' },
  { code: 'slant',          label: 'Slant' },
  { code: 'flat',           label: 'Flat / grass marker' },
  { code: 'hickey',         label: 'Hickey' },
  { code: 'bronze',         label: 'Bronze' },
  { code: 'bench',          label: 'Bench' },
  { code: 'mausoleum',      label: 'Mausoleum' },
]
export const stoneTypeLabel = (c) => (STONE_TYPES.find(t => t.code === c) || {}).label || c

export const DOC_KINDS = [
  { code: 'rules',      label: 'Rules' },
  { code: 'price_list', label: 'Price list' },
  { code: 'form',       label: 'Form' },
  { code: 'other',      label: 'Other' },
]
export const docKindLabel = (c) => (DOC_KINDS.find(t => t.code === c) || {}).label || 'Other'

const RULE_COLS = 'id, cemetery_id, scope, section_name, aliases, headline, allowed, not_allowed, allowed_types, banned_types, facts, note, document_id, source_page, map_id, sort_order, created_by, confirmed_by, confirmed_at, created_at, updated_at'
const DOC_COLS = 'id, cemetery_id, kind, label, file_name, file_url, storage_path, content_type, uploaded_by, created_at'

// ── Rules ───────────────────────────────────────────────────────────────────
export async function listCemeteryRules(cemeteryId) {
  if (!cemeteryId) return []
  const { data, error } = await supabase.from('cemetery_rules').select(RULE_COLS)
    .eq('cemetery_id', cemeteryId)
    .order('sort_order', { ascending: true }).order('section_name', { ascending: true })
  if (error) { console.warn('[cem-rules] list:', error.message); return [] }
  return data || []
}
// Map(cemetery_id → { rules, docs }) for the roster's sub line.
export async function countCemeteryRules() {
  const out = new Map()
  const bump = (id, key) => { if (!out.has(id)) out.set(id, { rules: 0, docs: 0 }); out.get(id)[key] += 1 }
  const [r, d] = await Promise.all([
    supabase.from('cemetery_rules').select('cemetery_id').limit(5000),
    supabase.from('cemetery_documents').select('cemetery_id').limit(5000),
  ])
  if (r.error) console.warn('[cem-rules] count rules:', r.error.message)
  if (d.error) console.warn('[cem-rules] count docs:', d.error.message)
  for (const x of (r.data || [])) bump(x.cemetery_id, 'rules')
  for (const x of (d.data || [])) bump(x.cemetery_id, 'docs')
  return out
}
const cleanList = (v) => (Array.isArray(v) ? v : String(v || '').split('\n')).map(s => String(s).trim()).filter(Boolean)
const cleanFacts = (v) => (Array.isArray(v) ? v : []).map(f => ({ k: String(f?.k || '').trim(), v: String(f?.v || '').trim() })).filter(f => f.k || f.v)
function rulePatch(r) {
  const p = {}
  if ('scope' in r) p.scope = r.scope === 'general' ? 'general' : 'section'
  if ('section_name' in r) p.section_name = String(r.section_name || '').trim()
  if ('aliases' in r) p.aliases = cleanList(r.aliases)
  if ('headline' in r) p.headline = String(r.headline || '').trim() || null
  if ('allowed' in r) p.allowed = cleanList(r.allowed)
  if ('not_allowed' in r) p.not_allowed = cleanList(r.not_allowed)
  if ('allowed_types' in r) p.allowed_types = cleanList(r.allowed_types)
  if ('banned_types' in r) p.banned_types = cleanList(r.banned_types)
  if ('facts' in r) p.facts = cleanFacts(r.facts)
  if ('note' in r) p.note = String(r.note || '').trim() || null
  if ('document_id' in r) p.document_id = r.document_id || null
  if ('source_page' in r) { const n = parseInt(r.source_page, 10); p.source_page = Number.isFinite(n) && n > 0 ? n : null }
  if ('map_id' in r) p.map_id = r.map_id || null
  if ('sort_order' in r) p.sort_order = Number(r.sort_order) || 0
  return p
}
// A rule typed in by the office is confirmed by whoever typed it.
export async function addCemeteryRule(cemeteryId, rule, { by = null } = {}) {
  if (!cemeteryId) return { ok: false, error: 'No cemetery.' }
  const p = rulePatch({ scope: 'section', ...rule })
  if (!p.section_name) return { ok: false, error: p.scope === 'general' ? 'Give the rule a name.' : 'Name the section.' }
  const { data, error } = await supabase.from('cemetery_rules')
    .insert({ ...p, cemetery_id: cemeteryId, created_by: by, confirmed_by: by, confirmed_at: new Date().toISOString() })
    .select(RULE_COLS).single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, rule: data }
}
export async function updateCemeteryRule(id, rule) {
  if (!id) return { ok: false, error: 'No rule.' }
  const p = rulePatch(rule)
  if ('section_name' in p && !p.section_name) return { ok: false, error: 'The name cannot be blank.' }
  const { data, error } = await supabase.from('cemetery_rules')
    .update({ ...p, updated_at: new Date().toISOString() }).eq('id', id).select(RULE_COLS).single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, rule: data }
}
export async function confirmCemeteryRule(id, { by = null } = {}) {
  if (!id) return { ok: false, error: 'No rule.' }
  const { data, error } = await supabase.from('cemetery_rules')
    .update({ confirmed_by: by, confirmed_at: new Date().toISOString() }).eq('id', id).select(RULE_COLS).single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, rule: data }
}
export async function deleteCemeteryRule(id) {
  if (!id) return { ok: false, error: 'No rule.' }
  const { error } = await supabase.from('cemetery_rules').delete().eq('id', id)
  return error ? { ok: false, error: error.message } : { ok: true }
}

// ── Documents ───────────────────────────────────────────────────────────────
const DOC_BUCKET = 'orders-attachments-public'
export async function listCemeteryDocuments(cemeteryId) {
  if (!cemeteryId) return []
  const { data, error } = await supabase.from('cemetery_documents').select(DOC_COLS)
    .eq('cemetery_id', cemeteryId).order('created_at', { ascending: true })
  if (error) { console.warn('[cem-rules] docs:', error.message); return [] }
  return data || []
}
export async function addCemeteryDocument(cemeteryId, file, { kind = 'rules', label = null, by = null } = {}) {
  if (!cemeteryId || !file) return { ok: false, error: 'Missing cemetery or file.' }
  const safe = String(file.name || 'document').replace(/[^\w.-]+/g, '_')
  const path = `cemetery-docs/${cemeteryId}/${Date.now()}-${safe}`
  const { error: upErr } = await supabase.storage.from(DOC_BUCKET)
    .upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' })
  if (upErr) return { ok: false, error: upErr.message }
  const { data: pub } = supabase.storage.from(DOC_BUCKET).getPublicUrl(path)
  const { data, error } = await supabase.from('cemetery_documents').insert({
    cemetery_id: cemeteryId, kind, label: label || null, file_name: file.name || safe,
    file_url: pub.publicUrl, storage_path: path, content_type: file.type || null, uploaded_by: by,
  }).select(DOC_COLS).single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, doc: data }
}
export async function updateCemeteryDocument(id, patch) {
  if (!id) return { ok: false, error: 'No document.' }
  const p = {}
  if ('label' in patch) p.label = String(patch.label || '').trim() || null
  if ('kind' in patch && DOC_KINDS.some(k => k.code === patch.kind)) p.kind = patch.kind
  if (!Object.keys(p).length) return { ok: true }
  const { error } = await supabase.from('cemetery_documents').update(p).eq('id', id)
  return error ? { ok: false, error: error.message } : { ok: true }
}
export async function deleteCemeteryDocument(doc) {
  if (!doc?.id) return { ok: false, error: 'No document.' }
  const { error } = await supabase.from('cemetery_documents').delete().eq('id', doc.id)
  if (error) return { ok: false, error: error.message }
  if (doc.storage_path) await supabase.storage.from(DOC_BUCKET).remove([doc.storage_path]).catch(() => {})
  return { ok: true }
}
export const isPdfDoc = (d) => /pdf/i.test(d?.content_type || '') || /\.pdf$/i.test(d?.file_name || d?.file_url || '')
export const isImageDoc = (d) => /^image\//i.test(d?.content_type || '') || /\.(png|jpe?g|gif|webp|heic)$/i.test(d?.file_name || d?.file_url || '')
export const docPageUrl = (d, page) => (d?.file_url ? (page && isPdfDoc(d) ? `${d.file_url}#page=${page}` : d.file_url) : null)

// ── Matching ────────────────────────────────────────────────────────────────
// Sections are typed many ways ("Sec 9A; Row D; Gr 62", "Blk 14A Row S Grave
// 9"), so both sides are folded to the same short words before comparing.
export function normSection(s) {
  return String(s || '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(section|sect|sec)\b/g, 'sec')
    .replace(/\b(block|blk|blck)\b/g, 'blk')
    .replace(/\b(garden|gdn)\b/g, 'gdn')
    .replace(/\b(grave|grv|gr)\b/g, 'gr')
    .replace(/\s+/g, ' ').trim()
}
const ruleNames = (r) => [r.section_name, ...(r.aliases || [])].map(normSection).filter(Boolean)
const hasWords = (hay, needle) => (` ${hay} `).includes(` ${needle} `)

// The search box: every word typed must appear somewhere on the rule.
export function searchRules(rules, q) {
  const words = normSection(q).split(' ').filter(Boolean)
  const list = (rules || []).filter(r => r.scope !== 'general')
  if (!words.length) return list
  return list.filter(r => {
    const hay = normSection([r.section_name, ...(r.aliases || []), r.headline, ...(r.allowed || []), ...(r.not_allowed || [])].join(' '))
    return words.every(w => hay.includes(w))
  })
}

export const orderSectionText = (o) => [o?.plot_section ? `Section ${o.plot_section}` : '', o?.grave_location || ''].map(s => String(s).trim()).filter(Boolean).join(' · ')

// The section rule an order's grave location names — the longest name that
// appears whole in the location wins ("sec 12a" beats "sec 12").
export function ruleForOrder(rules, order) {
  const hay = normSection(`${order?.plot_section ? `section ${order.plot_section}` : ''} ${order?.grave_location || ''}`)
  if (!hay) return null
  let best = null, bestLen = 0
  for (const r of (rules || [])) {
    if (r.scope === 'general') continue
    for (const n of ruleNames(r)) {
      if (n.length > bestLen && hasWords(hay, n)) { best = r; bestLen = n.length }
    }
  }
  return best
}

// What the order is, in the rule vocabulary. null = cannot tell from the order.
export function orderStoneType(o) {
  const shape = String(o?.shape || '').toLowerCase()
  const svc = Array.isArray(o?.service_types) ? o.service_types : []
  if (shape === 'bronze' || svc.includes('BRONZE') || svc.includes('BRONZE_MARKER')) return 'bronze'
  if (svc.includes('MAUSOLEUM')) return 'mausoleum'
  if (shape === 'double-die') return 'double_upright'
  if (shape === 'die') return 'upright'
  if (shape === 'slant' || shape === 'double-slant') return 'slant'
  if (shape === 'grass') return 'flat'
  if (shape === 'hickey') return 'hickey'
  return null
}
// Only work that puts a new memorial in the ground is checked.
const PLACES_A_STONE = ['NEW_STONE', 'BRONZE', 'BRONZE_MARKER', 'CIVIC_MEMORIAL', 'MAUSOLEUM']
export function orderPlacesStone(o) {
  const svc = Array.isArray(o?.service_types) ? o.service_types : []
  return svc.some(s => PLACES_A_STONE.includes(s)) || (!svc.length && !!o?.shape)
}

// → { tone: 'ok' | 'bad' | 'none', text, rule }
export function checkOrderAgainstRules(rules, order) {
  const sectionRules = (rules || []).filter(r => r.scope !== 'general')
  if (!sectionRules.length) return { tone: 'none', text: 'No rules on file', rule: null }
  if (!orderPlacesStone(order)) return { tone: 'none', text: 'No new stone on this order', rule: null }
  if (!orderSectionText(order)) return { tone: 'none', text: 'Add the section to check', rule: null }
  const rule = ruleForOrder(sectionRules, order)
  if (!rule) return { tone: 'none', text: 'No rule matches this location', rule: null }
  const type = orderStoneType(order)
  const head = rule.headline || rule.section_name
  if (!type) return { tone: 'none', text: `Check by hand: ${head}`, rule }
  if ((rule.banned_types || []).includes(type)) return { tone: 'bad', text: `Check: ${stoneTypeLabel(type)} not allowed · ${head}`, rule }
  if ((rule.allowed_types || []).includes(type)) return { tone: 'ok', text: `Fits · ${head}`, rule }
  if ((rule.allowed_types || []).length) return { tone: 'bad', text: `Check: ${stoneTypeLabel(type)} is not on the allowed list · ${head}`, rule }
  return { tone: 'none', text: `Check by hand: ${head}`, rule }
}
