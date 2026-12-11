// =============================================================================
// jobComponents.js — three-track production phase vocabulary + seed logic (PURE)
// =============================================================================
// The shop's per-component production tracks. Each track has its OWN ordered phase
// enum — these are SHOP phases, never milestone keys (shop "cut" ≠ stencil_cut).
// Pure module: imports only monumentCatalog (the seed snapshot helpers). The
// supabase writers + the existing track classifier (orderCategory) live in
// stonebooksData.js, which calls componentsForOrder with the category it computes —
// so we reuse the one classifier and avoid an import cycle.
// =============================================================================
import { SHAPES, buildDieSpec, buildBaseSpec, orderHasBase } from './monumentCatalog'

// Ordered phases per track (the funnel order). current_phase is validated against
// the matching list both here and by the DB CHECK in 20260630_job_components.sql.
export const TRACK_PHASES = {
  // NEW STONE (Paul 2026-08-03, from the field): QC and the Blasted parking
  // column are GONE — tapping BLASTED in the Blasting Queue lands the stone
  // at Ready to Install and auto-joins the installations list. 'blast' +
  // 'quality_check' stay DB-legal (history; doors keep both) but the app
  // never writes them for new_stone again (prod rows moved forward by
  // 20260803_stone_qc_removed.sql).
  // 'cut' retired too (Paul 2026-10-07: "remove cut from production floor
  // don't need that one") — same treatment: DB-legal history, never written
  // again; prod rows at 'cut' moved to brought_to_line by
  // 20261007_floor_cut_retired.sql.
  new_stone:   ['ready_to_bring_up', 'brought_to_line', 'stencil_cut', 'stencil_stuck', 'ready_to_set'],
  inscription: ['needs_rubbing', 'stencil_cut', 'inscription_complete'],
  door:        ['pickup_doors', 'cut_stencil', 'stick_stencil', 'blast', 'quality_check', 'drop_off_doors', 'door_complete'],
  bronze:      ['bronze_on_order', 'bronze_received', 'mounted_on_base', 'delivered'],
}

export const PHASE_LABEL = {
  ready_to_bring_up: 'Ready to Bring Up', brought_to_line: 'Brought to Line', cut: 'Cut',
  // Paul's sandblast vocabulary (2026-07-31): a stone with the stencil STUCK
  // is opened + stuck + ready to blast — that column IS the blasting queue.
  // Advancing out of it means "I blasted it" — the next column says so.
  // (Codes unchanged — display only; 'blast' is shared with the door track,
  // where "Blasted" reads the same way.)
  stencil_cut: 'Stencil Cut', stencil_stuck: 'Blasting Queue', blast: 'Blasted',
  quality_check: 'Quality Check', ready_to_set: 'Ready to Install',
  needs_rubbing: 'Needs Rubbing from Cemetery', inscription_complete: 'Inscription Complete',
  pickup_doors: 'Pickup Doors', cut_stencil: 'Cut Stencil', stick_stencil: 'Stick Stencil',
  drop_off_doors: 'Drop Off Doors', door_complete: 'Completed',
  bronze_on_order: 'Bronze on Order', bronze_received: 'Bronze Received',
  mounted_on_base: 'Mounted on Base', delivered: 'Delivered',
}
export const TRACK_LABEL = { new_stone: 'New Stone', inscription: 'Inscription', door: 'Mausoleum Door', bronze: 'Bronze Services' }
export const INITIAL_PHASE = { new_stone: 'ready_to_bring_up', inscription: 'needs_rubbing', door: 'pickup_doors', bronze: 'bronze_on_order' }
// Quality Check is a hold-gate on DOORS only now (Paul 2026-08-03 removed it
// from stones; inscriptions never had one).
export const QC_PHASE = 'quality_check'
// DOOR-COMPLETE (Paul 2026-11-19: "when they are completed they get marked
// complete"). The last door step. A completed door is off the board (no
// column); its order's line counts it as "N of M complete".
export const DOOR_DONE_PHASE = 'door_complete'
export const TRACKS_WITH_QC = new Set(['door'])

// The ADVANCE button says what you're DOING, never "Advance" (Paul, from the
// field: "still hate how it says advance not blasted"). new_stone gets the
// shop's own verbs; every other track reads the next phase's name. Blasting
// out of the queue HANDS OFF to the installation list (Paul 2026-08-04) —
// the verb says so.
const NEW_STONE_VERB = {
  ready_to_bring_up: 'Brought to Line',
  brought_to_line: 'Stencil Cut',
  stencil_cut: 'Stencil Stuck',
  stencil_stuck: 'Blasted → Install list',
}
export function advanceVerb(track, code) {
  if (track === 'new_stone' && NEW_STONE_VERB[code]) return NEW_STONE_VERB[code]
  const next = nextPhase(track, code)
  return next ? phaseLabel(next) : null
}

export const phaseLabel = (code) => PHASE_LABEL[code] || code
export const trackPhases = (track) => TRACK_PHASES[track] || []
// The COLUMNS a floor board renders. new_stone's ready_to_set is a real phase
// (history, the stone-status rollup's 'blasted', the install auto-add) but
// NOT a column (Paul 2026-08-04: "remove ready to install and then just rely
// on the installation list") — blasting out of the queue moves the piece off
// the board and its job onto install_list.
export const boardPhases = (track) =>
  track === 'new_stone' ? trackPhases(track).filter(p => p !== 'ready_to_set')
    : track === 'door' ? trackPhases(track).filter(p => p !== 'door_complete') : trackPhases(track)
export const trackLabel = (track) => TRACK_LABEL[track] || track
// IS THIS PIECE ON THE BOARD? Stones / inscriptions / bronzes are hand-picked
// (on_floor). A CEMETERY ORDER's doors are on the board the moment the order
// is submitted to production (Paul 2026-11-10: "I made an order yesterday, it
// should show up here in production floor") — nobody pulls 6 doors up one by
// one; the order IS the line. Read-time rule, nothing is written.
export const isOnBoard = (c) => !!c && (c.track === 'door' && c.cemetery_order_id
  ? c.current_phase !== 'door_complete'
  : !!c.on_floor)
// The door's name as the office typed it: the first line of its inscription
// text (the crypt name), else "Door N". `doors` = cemetery_orders.doors.
export const doorNameOf = (c) => {
  const d = Array.isArray(c?.cemetery_order?.doors) ? c.cemetery_order.doors[c.sort_order] : null
  const first = String(d?.inscriptionText || '').split(/\r?\n/)[0].replace(/\s+/g, ' ').trim()
  return first || c?.label || `Door ${(Number(c?.sort_order) || 0) + 1}`
}
// A cemetery order's doors as one line each: [{ co, doors, total, complete }],
// newest order first, doors in the order they were entered.
export const doorLinesFrom = (comps) => {
  const byCo = new Map()
  for (const c of (comps || [])) {
    if (c.track !== 'door' || !c.cemetery_order_id) continue
    if (!byCo.has(c.cemetery_order_id)) byCo.set(c.cemetery_order_id, { co: c.cemetery_order || { id: c.cemetery_order_id }, doors: [] })
    byCo.get(c.cemetery_order_id).doors.push(c)
  }
  const out = [...byCo.values()]
  for (const g of out) {
    g.doors.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    g.total = g.doors.length
    g.complete = g.doors.filter(d => d.current_phase === DOOR_DONE_PHASE).length
  }
  return out.sort((a, b) => String(b.co?.submitted_at || '').localeCompare(String(a.co?.submitted_at || '')))
}
// CEM-REWORK: the three words the office and the phone use for a door. "Cut" =
// the stencil is cut (the door sits at Stick Stencil or later); the full step
// name still shows beside it.
export const DOOR_CUT_PHASE = 'stick_stencil'
export const DOOR_UNCUT_PHASE = 'cut_stencil'
export const DOOR_REOPEN_PHASE = 'drop_off_doors'
export const doorStateOf = (phase) => {
  if (phase === DOOR_DONE_PHASE) return 'done'
  const p = trackPhases('door')
  return p.indexOf(phase) >= p.indexOf(DOOR_CUT_PHASE) ? 'cut' : 'todo'
}
// A door's name and searchable words, from the order's doors[] entry.
export const doorTitle = (door, i) => {
  const first = String(door?.inscriptionText || '').split(/\r?\n/)[0].replace(/\s+/g, ' ').trim()
  return first || `Door ${(Number(i) || 0) + 1}`
}
export const doorSearchText = (door) => `${door?.inscriptionText || ''} ${door?.notes || ''} ${door?.location || ''}`.replace(/\s+/g, ' ').toLowerCase()
export const phaseIndex = (track, code) => trackPhases(track).indexOf(code)
export const isValidPhase = (track, code) => phaseIndex(track, code) >= 0
export const nextPhase = (track, code) => { const p = trackPhases(track); const i = p.indexOf(code); return i >= 0 && i < p.length - 1 ? p[i + 1] : null }
export const prevPhase = (track, code) => { const p = trackPhases(track); const i = p.indexOf(code); return i > 0 ? p[i - 1] : null }

// orderCategory() (the ONE existing classifier) → a production track, or null if
// the order isn't on a production floor track (bronze / cleaning_repair / other).
export function trackForCategory(category) {
  if (category === 'new_stone') return 'new_stone'
  if (category === 'inscription') return 'inscription'
  if (category === 'mausoleum') return 'door'   // MAUSOLEUM_DOOR / crypt door
  if (category === 'bronze') return 'bronze'
  return null
}

// Build the component rows for an ORDER. `order` is a camelCase adapter (the caller
// builds it from the row) so buildDieSpec/buildBaseSpec read the right fields.
// `category` comes from orderCategory(order, job) — passed in, not recomputed.
// Returns [] for orders not on a production track. No DB access.
export function componentsForOrder(order, category) {
  const track = trackForCategory(category)
  if (!track) return []
  const color = order.graniteColor || null

  if (track === 'inscription') {
    return [{ track, component_type: 'inscription', label: 'Inscription', size: null, color, current_phase: INITIAL_PHASE.inscription, sort_order: 0 }]
  }
  if (track === 'door') {
    return [{ track, component_type: 'door', label: 'Door', size: null, color: null, current_phase: INITIAL_PHASE.door, sort_order: 0 }]
  }
  if (track === 'bronze') {
    // Bronze design lives in the Design Hub; production is just mount + deliver.
    return [{ track, component_type: 'bronze', label: 'Bronze', size: null, color, current_phase: INITIAL_PHASE.bronze, sort_order: 0 }]
  }

  // new_stone: 1 die (2 for double-die/double-slant) + a base when the order has one.
  const comps = []
  const shape = SHAPES.find(s => s.code === order.shape)
  const isDouble = order.shape === 'double-die' || order.shape === 'double-slant'
  const dieCount = isDouble ? 2 : 1
  const dieSize = (() => { try { return buildDieSpec(order) || null } catch { return null } })()
  for (let i = 0; i < dieCount; i++) {
    comps.push({ track, component_type: 'die', label: dieCount > 1 ? `Die ${i + 1}` : 'Die', size: dieSize, color, current_phase: INITIAL_PHASE.new_stone, sort_order: i })
  }
  if (orderHasBase(order.baseConfig, shape)) {
    const baseSize = (() => { try { return buildBaseSpec(order) || null } catch { return null } })()
    comps.push({ track, component_type: 'base', label: 'Base', size: baseSize, color, current_phase: INITIAL_PHASE.new_stone, sort_order: dieCount })
  }
  return comps
}

// Build the door component rows for a CEMETERY ORDER — one door per door entry.
export function componentsForCemeteryOrder(co) {
  const doors = Array.isArray(co?.doors) ? co.doors : []
  const n = doors.length || 0
  return Array.from({ length: n }, (_, i) => ({
    track: 'door', component_type: 'door',
    label: doors[i]?.label || `Door ${i + 1}`,
    size: doors[i]?.size || null, color: null,
    current_phase: INITIAL_PHASE.door, sort_order: i,
  }))
}

// camelCase adapter for buildDieSpec/buildBaseSpec from a snake_case order row.
// `pricing` rides along so a custom granite color prints its typed NAME (the
// contract does) instead of "Custom color".
export function camelOrderForSpec(row) {
  return {
    shape: row.shape, polishLevel: row.polish_level, graniteColor: row.granite_color,
    customGraniteColor: row.custom_granite_color, topShape: row.top_shape, sides: row.sides,
    standardSizeCode: row.standard_size_code, width: row.width_inches, depth: row.depth_inches,
    thickness: row.thickness_inches, height: row.height_inches, baseConfig: row.base_config || {},
    pricing: row.pricing || null,
  }
}

// The LIVE die spec from an order row — the same math the contract's die line
// item prints (Paul 2026-10-06: "THE STONE SIZE IN THE LINE ITEM IS THE
// ACCURATE SIZE AND CUT"). job_components.size is only a seed-time snapshot
// that goes stale when the order's size is edited later — floor surfaces must
// prefer this.
export function dieSpecForOrderRow(row) {
  if (!row) return null
  try { return buildDieSpec(camelOrderForSpec(row)) || null } catch { return null }
}

// THE CONTRACT'S DIE LINE, as one string (SIZE-TRUTH-2, Paul 2026-10-08:
// "custom override for die size or the line item on the contract is the
// actual stone size — when I'm in production floor or anywhere else that's
// the size I see, we deliver the size they sign for"). The contract prints,
// in this priority: the renamed die line (pricing.lineItemLabels['base-stone'])
// → the die text override (baseConfig.dieTextOverride) → buildDieSpec. The
// floor used to stop at the last one, so an order with an override showed the
// computed spec, not the signed one. Accepts a snake_case row OR a camelCase
// order. Every production surface reads THIS.
export function contractDieLabel(row) {
  if (!row) return null
  const pricing = row.pricing || null
  const rename = pricing?.lineItemLabels?.['base-stone']
  if (rename && String(rename).trim()) return String(rename).trim()
  const bc = row.base_config || row.baseConfig || {}
  const override = bc?.dieTextOverride
  if (override && String(override).trim()) return String(override).trim()
  return row.standard_size_code !== undefined || row.width_inches !== undefined
    ? dieSpecForOrderRow(row)
    : (() => { try { return buildDieSpec(row) || null } catch { return null } })()
}

// THE CONTRACT'S BASE LINE — the twin of contractDieLabel (Paul 2026-10-08,
// Lee E-26-0715: the contract's base line read "Base 2-0 x 1-0 x 0-8" while the
// PR pulled 2-8 x 1-0 from the base config — the renamed BASE line was never
// honored, only the die's). Priority mirrors the contract: the renamed base
// line (pricing.lineItemLabels['base-block']) → baseConfig.baseTextOverride →
// buildBaseSpec. Accepts a snake_case row OR a camelCase order.
export function contractBaseLabel(row) {
  if (!row) return null
  const pricing = row.pricing || null
  const rename = pricing?.lineItemLabels?.['base-block']
  if (rename && String(rename).trim()) return String(rename).trim()
  const bc = row.base_config || row.baseConfig || {}
  const override = bc?.baseTextOverride
  if (override && String(override).trim()) return String(override).trim()
  try { return buildBaseSpec({ baseConfig: bc }) || null } catch { return null }
}

// Pull the trade-notation dims out of a contract line — "Upright 1-10 x 0-8 x
// 2-4 · Barre Gray" → { dims: '1-10 x 0-8 x 2-4', rest: 'Upright · Barre Gray' }.
// Tolerates every spacing/separator the office types: "2-2X1-0X0-8",
// "1-8x 0-8x 2-6", "2-10 × 1-0  X 0-8". Two dims (a base W × D) count too.
// Null when the line carries no trade dims (a pure note like "Flat top. All
// Sawn") — the caller then uses the whole line as the size, verbatim.
const TRADE_DIMS_RE = /(\d{1,2}-\d{1,2})\s*[x×X]\s*(\d{1,2}-\d{1,2})(?:\s*[x×X]\s*(\d{1,2}-\d{1,2}))?/
export function tradeDimsFromLabel(label) {
  const text = String(label || '')
  const m = text.match(TRADE_DIMS_RE)
  if (!m) return null
  const dims = [m[1], m[2], m[3]].filter(Boolean).join(' x ')
  const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length))
    .replace(/\s*[·,;]\s*/g, ' · ').replace(/\s+/g, ' ').replace(/^(\s*·\s*)+|(\s*·\s*)+$/g, '').trim()
  return { dims, rest }
}
