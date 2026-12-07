// =============================================================================
// CemeteriesTab — every cemetery, one place (2026-07-22)
// =============================================================================
// Paul: "a list of every single cemetery... their basic information... a google
// drive link or select their address like send a pin cause some dont show up on
// google... upload as many pics [of the maps] as I want and label each picture."
// Left: searchable roster. Right: editable info card, links-and-location card
// (Drive link + the manual PIN that beats a bad geocode), and the MAP PAGES
// grid — multi-file upload, label-per-picture (saved on blur), delete.
// The field app reads the same rows (GO TO rides the pin; maps render on the
// phone) — keep column names in lockstep with src/field/CemeteriesScreen.jsx.
// =============================================================================
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  listCemeteriesWithPermit, updateCemeteryPermit, createCemetery,
  listCemeteryMaps, addCemeteryMap, updateCemeteryMap, deleteCemeteryMap, countCemeteryMaps,
  cemeteryRefCounts, mergeCemeteries, renameCemetery, listOrdersAtCemetery, listPermitTemplatesForCemetery,
  listMapPins, addMapPin, deleteMapPin, listInstallHistoryAtCemetery, getLayoutsForOrders,
  getCurrentStaffName, properName,
} from './lib/stonebooksData'
import { listCemeteryRules, listCemeteryDocuments, countCemeteryRules, checkOrderAgainstRules, orderSectionText } from './lib/cemeteryRules'
import { CemeteryRulesCard, CemeteryDocumentsCard } from './components/CemeteryRules'
import { contractDieLabel, contractBaseLabel } from './lib/jobComponents'

const famOfOrder = (o) => properName(o?.primary_lastname
  || [o?.customer?.first_name, o?.customer?.last_name].filter(Boolean).join(' ')
  || o?.order_number || '—')

// Duplicate scent: lowercase, strip punctuation, Saint→St / Mount→Mt, drop the
// suffix words (cemetery/memorial/park/…) — "ALPINE" and "Alpine Cemetery"
// land on the same key. Deliberately conservative: typos don't group (merge
// those by hand from the detail's Merge button).
const normCemName = (n) => String(n || '')
  .toLowerCase()
  .replace(/[.'’,()–—-]/g, ' ')
  .replace(/\bsaint\b/g, 'st')
  .replace(/\bmount\b/g, 'mt')
  .replace(/\b(cemetery|cem|memorial|park|gardens?|mausoleum)\b/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

const INFO_FIELDS = [
  ['name', 'Name'], ['address', 'Address'], ['city', 'City'], ['state', 'State'],
  ['zip', 'Zip'], ['contact_phone', 'Phone'], ['contact_email', 'Email'], ['website', 'Website'],
]

// The pin wins; the geocode is the fallback; the address string is last.
function cemeteryMapsUrl(c) {
  if (c?.pin_lat != null && c?.pin_lng != null) return `https://www.google.com/maps/search/?api=1&query=${c.pin_lat},${c.pin_lng}`
  if (c?.geocoded_lat != null && c?.geocoded_lng != null) return `https://www.google.com/maps/search/?api=1&query=${c.geocoded_lat},${c.geocoded_lng}`
  const addr = [c?.address, c?.city, c?.state, c?.zip].filter(Boolean).join(', ')
  return addr ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}` : null
}

export default function CemeteriesTab({ onOpenOrder }) {
  const [list, setList] = useState(null)
  const [mapCounts, setMapCounts] = useState(new Map())
  const [ruleCounts, setRuleCounts] = useState(new Map())   // cemetery id → { rules, docs }
  const [selId, setSelId] = useState(null)
  const [q, setQ] = useState('')
  const [merge, setMerge] = useState(null)   // { keepId, awayId } | null
  const [addOpen, setAddOpen] = useState(false)
  const [dupOpen, setDupOpen] = useState(false)   // duplicates panel COLLAPSED by default (Paul: "it's in the way")
  const [ignoredDups, setIgnoredDups] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem('sb_cem_dup_ignored') || '[]'); return new Set(Array.isArray(v) ? v : []) } catch { return new Set() }
  })
  const persistIgnored = (next) => {
    setIgnoredDups(next)
    try { localStorage.setItem('sb_cem_dup_ignored', JSON.stringify([...next])) } catch { /* ok */ }
  }
  const [flash, setFlash] = useState(null)
  const flashTimer = useRef(null)
  const say = (text, err = false) => {
    if (flashTimer.current) clearTimeout(flashTimer.current)
    setFlash({ text, err })
    flashTimer.current = setTimeout(() => setFlash(null), 3500)
  }

  const reload = async () => {
    const [rows, counts, rc] = await Promise.all([listCemeteriesWithPermit(), countCemeteryMaps(), countCemeteryRules().catch(() => new Map())])
    setList(rows || [])
    setMapCounts(counts)
    setRuleCounts(rc)
  }
  useEffect(() => { reload() }, [])

  const sel = useMemo(() => (list || []).find(c => c.id === selId) || null, [list, selId])
  const visible = useMemo(() => {
    const norm = q.trim().toLowerCase()
    let rows = list || []
    if (norm) rows = rows.filter(c => [c.name, c.city, c.state].filter(Boolean).join(' ').toLowerCase().includes(norm))
    return rows
  }, [list, q])

  // Possible duplicates — same normalized scent, 2+ rows, minus the groups
  // Paul has explicitly ignored (deliberate same-name rows exist — Hillside).
  const dupGroups = useMemo(() => {
    const byKey = new Map()
    for (const c of (list || [])) {
      const key = normCemName(c.name)
      if (!key) continue
      if (!byKey.has(key)) byKey.set(key, [])
      byKey.get(key).push(c)
    }
    return [...byKey.entries()].filter(([key, rows]) => rows.length > 1 && !ignoredDups.has(key))
      .map(([key, rows]) => ({ key, rows }))
      .sort((a, b) => a.rows[0].name.localeCompare(b.rows[0].name))
  }, [list, ignoredDups])

  // Merge review from a dup group: keep the row that looks most "real"
  // (address on file, then more map pages) — swappable in the modal.
  const openGroupMerge = (g) => {
    const score = (c) => (c.address ? 4 : 0) + (mapCounts.get(c.id) || 0) + (c.pin_lat != null ? 1 : 0)
    const sorted = [...g.rows].sort((a, b) => score(b) - score(a))
    setMerge({ keepId: sorted[0].id, awayId: sorted[1].id })
  }

  const onMerged = (keepId, awayId) => {
    setMerge(null)
    if (selId === awayId) setSelId(keepId)
    reload()
  }

  return (
    <div className="cmt-wrap">
      <style>{CSS}</style>
      {flash && <div className={`cmt-flash ${flash.err ? 'err' : ''}`}>{flash.text}</div>}
      <div className="cmt-head">
        <div>
          <h1 className="cmt-title">Cemeteries</h1>
          <div className="cmt-sub">{list ? `${list.length} on the books · ${[...ruleCounts.values()].filter(v => v.rules > 0).length} with rules loaded` : 'Loading…'}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {dupGroups.length > 0 && !dupOpen && (
            <button type="button" className="cmt-dup-pill" onClick={() => setDupOpen(true)}
              title="Names that look like the same cemetery twice">
              Possible duplicates · {dupGroups.length}
            </button>
          )}
          <button type="button" className="cmt-btn cmt-btn-gold" onClick={() => setAddOpen(true)}>+ New cemetery</button>
        </div>
      </div>

      {dupOpen && dupGroups.length > 0 && (
        <div className="cmt-dup">
          <div className="cmt-dup-head" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ flex: 1 }}>
              Possible duplicates — {dupGroups.length} group{dupGroups.length === 1 ? '' : 's'}. Merging moves every order, permit, map page, and scheduled run onto the one you keep. Ignore hides a pair that's deliberately separate.
            </span>
            <button type="button" className="cmt-btn cmt-btn-quiet" onClick={() => setDupOpen(false)}>Hide</button>
          </div>
          {dupGroups.map(g => (
            <div key={g.key} className="cmt-dup-row">
              <span className="cmt-dup-names">{g.rows.map(r => r.name).join('   ·   ')}</span>
              <button type="button" className="cmt-btn" onClick={() => openGroupMerge(g)}>Review merge</button>
              <button type="button" className="cmt-btn cmt-btn-quiet"
                title="Not duplicates — stop flagging this pair"
                onClick={() => { const n = new Set(ignoredDups); n.add(g.key); persistIgnored(n); say('Ignored — it will not be flagged again.') }}>
                Ignore
              </button>
            </div>
          ))}
          {ignoredDups.size > 0 && (
            <button type="button" className="cmt-dup-reset"
              onClick={() => { persistIgnored(new Set()); say('Ignored pairs cleared — everything shows again.') }}>
              {ignoredDups.size} ignored — show them again
            </button>
          )}
        </div>
      )}

      <div className="cmt-grid">
        <aside className="cmt-list">
          <input className="cmt-input" placeholder="Search cemeteries…" value={q} onChange={e => setQ(e.target.value)} />
          <div className="cmt-rows">
            {(visible || []).map(c => (
              <button key={c.id} type="button" className={`cmt-row${selId === c.id ? ' on' : ''}`} onClick={() => setSelId(c.id)}>
                <span className="cmt-row-name">{c.name}</span>
                <span className="cmt-row-sub">
                  {[c.city, c.state].filter(Boolean).join(', ') || '—'}
                  {mapCounts.get(c.id) ? ` · ${mapCounts.get(c.id)} map${mapCounts.get(c.id) === 1 ? '' : 's'}` : ''}
                  {ruleCounts.get(c.id)?.rules ? ` · ${ruleCounts.get(c.id).rules} rule${ruleCounts.get(c.id).rules === 1 ? '' : 's'}` : ''}
                  {(c.pin_lat != null) ? ' · pin' : ''}
                </span>
              </button>
            ))}
            {visible && visible.length === 0 && <div className="cmt-empty">No cemetery matches.</div>}
          </div>
        </aside>
        <main className="cmt-main">
          {!sel
            ? <div className="cmt-empty" style={{ padding: 60, textAlign: 'center' }}>Pick a cemetery on the left — what is allowed in each section, the orders there, its documents and its map pages.</div>
            : <CemeteryDetail key={sel.id} cem={sel} list={list || []} say={say} onSaved={reload}
                onOpenOrder={onOpenOrder}
                onStartMerge={() => setMerge({ keepId: '', awayId: sel.id })} />}
        </main>
      </div>

      {merge && (
        <MergeModal
          list={list || []}
          initialKeepId={merge.keepId}
          initialAwayId={merge.awayId}
          say={say}
          onClose={() => setMerge(null)}
          onMerged={onMerged}
        />
      )}

      {addOpen && (
        <AddCemeteryModal
          list={list || []}
          say={say}
          onClose={() => setAddOpen(false)}
          onCreated={async (row, existed) => {
            setAddOpen(false)
            await reload()
            setSelId(row.id)
            say(existed ? `"${row.name}" was already on the books — opened it.` : `"${row.name}" added.`)
          }}
        />
      )}
    </div>
  )
}

// ── Add a cemetery — dup-guarded, auto-cased ────────────────────────────────
function AddCemeteryModal({ list, say, onClose, onCreated }) {
  const [name, setName] = useState('')
  const [city, setCity] = useState('')
  const [state, setState] = useState('NJ')
  const [busy, setBusy] = useState(false)
  const lookalike = useMemo(() => {
    const key = normCemName(name)
    if (!key) return null
    return list.find(c => normCemName(c.name) === key) || null
  }, [name, list])

  const save = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    const r = await createCemetery({ name, city, state })
    setBusy(false)
    if (!r.ok) { say(r.error, true); return }
    onCreated(r.cemetery, !!r.existed)
  }

  return (
    <div className="cmt-viewer" style={{ cursor: 'default', alignItems: 'center' }} onClick={busy ? undefined : onClose}>
      <div className="cmt-card" style={{ maxWidth: 460, width: '100%', cursor: 'default' }} onClick={e => e.stopPropagation()}>
        <h2 className="cmt-h2" style={{ marginBottom: 10 }}>New cemetery</h2>
        <label className="cmt-field" style={{ marginBottom: 10 }}>
          <span>Name</span>
          <input className="cmt-input" autoFocus placeholder="e.g. Rosehill Cemetery"
            value={name} onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') save() }} />
        </label>
        {lookalike && (
          <div className="cmt-pinline" style={{ marginBottom: 10, color: '#8a5a12' }}>
            Looks a lot like "{lookalike.name}" — saving with the same name reuses that row instead of duplicating it.
          </div>
        )}
        <div className="cmt-info-grid" style={{ marginBottom: 10 }}>
          <label className="cmt-field"><span>City</span>
            <input className="cmt-input" value={city} onChange={e => setCity(e.target.value)} />
          </label>
          <label className="cmt-field"><span>State</span>
            <input className="cmt-input" value={state} onChange={e => setState(e.target.value)} />
          </label>
        </div>
        <div className="cmt-hint" style={{ marginBottom: 12 }}>Phone, address, Drive link, pin, and maps get added on the detail after it's created.</div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="cmt-btn cmt-btn-quiet" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="cmt-btn cmt-btn-gold" onClick={save} disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : 'Add cemetery'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Merge modal — fold a duplicate into the keeper ──────────────────────────
function MergeModal({ list, initialKeepId, initialAwayId, say, onClose, onMerged }) {
  const [keepId, setKeepId] = useState(initialKeepId || '')
  const [awayId, setAwayId] = useState(initialAwayId || '')
  const [counts, setCounts] = useState(null)
  const [moving, setMoving] = useState(null)   // open orders on the duplicate, named in the confirm
  const [typed, setTyped] = useState('')       // the duplicate's name, typed when the pair is not a lookalike
  const [busy, setBusy] = useState(false)
  const keep = list.find(c => c.id === keepId) || null
  const away = list.find(c => c.id === awayId) || null
  // MERGE GUARD (CEM-RENAME-INCIDENT 2026-10-26): lookalikes (same scent) merge
  // on a click; anything else — "SAINT STANS" into "Sacred Heart" — is typed.
  const lookalike = !!(keep && away && normCemName(keep.name) === normCemName(away.name))
  const confirmed = lookalike || !!(away && typed.trim().toLowerCase() === String(away.name || '').trim().toLowerCase())

  useEffect(() => {
    if (!awayId) { setCounts(null); setMoving(null); return }
    let alive = true
    setCounts(null); setMoving(null); setTyped('')
    cemeteryRefCounts(awayId).then(c => { if (alive) setCounts(c) }).catch(() => { if (alive) setCounts(null) })
    listOrdersAtCemetery(awayId, { limit: 200 }).then(o => { if (alive) setMoving(o || []) }).catch(() => { if (alive) setMoving([]) })
    return () => { alive = false }
  }, [awayId])

  const doMerge = async () => {
    if (!keep || !away || busy || !confirmed) return
    setBusy(true)
    const r = await mergeCemeteries(away.id, keep.id)
    setBusy(false)
    if (!r.ok) { say(r.error, true); return }
    say(`Merged — "${away.name}" folded into "${keep.name}".`)
    onMerged(keep.id, away.id)
  }

  const pickRow = (label, value, setValue, excludeId) => (
    <label className="cmt-field">
      <span>{label}</span>
      <select className="cmt-input" value={value} onChange={e => setValue(e.target.value)}>
        <option value="">— pick a cemetery —</option>
        {list.filter(c => c.id !== excludeId).map(c => (
          <option key={c.id} value={c.id}>{c.name}{c.city ? ` — ${c.city}` : ''}</option>
        ))}
      </select>
    </label>
  )

  return (
    <div className="cmt-viewer" style={{ cursor: 'default', alignItems: 'center' }} onClick={busy ? undefined : onClose}>
      <div className="cmt-card" style={{ maxWidth: 520, width: '100%', cursor: 'default' }} onClick={e => e.stopPropagation()}>
        <h2 className="cmt-h2" style={{ marginBottom: 4 }}>Merge duplicates</h2>
        <div className="cmt-hint">
          Everything on the duplicate — orders, permit templates, built permits, map pages, map pins, install reminders, scheduled runs — moves onto the keeper. Blank info on the keeper (phone, address, pin, Drive link) fills in from the duplicate. The duplicate row is then removed. Nothing about any order changes except which cemetery it points to.
        </div>
        {pickRow('Keep this one', keepId, setKeepId, awayId)}
        {pickRow('Merge this one away', awayId, setAwayId, keepId)}
        {keep && away && (
          <button type="button" className="cmt-btn cmt-btn-quiet" style={{ margin: '2px 0 8px' }}
            onClick={() => { setKeepId(away.id); setAwayId(keep.id) }}>
            Swap direction
          </button>
        )}
        {away && (
          <div className="cmt-pinline" style={{ marginTop: 4 }}>
            {counts === null
              ? `Counting what's on "${away.name}"…`
              : `Moving from "${away.name}": ${counts.orders} order${counts.orders === 1 ? '' : 's'} · ${counts.templates} permit template${counts.templates === 1 ? '' : 's'} · ${counts.docs} built permit${counts.docs === 1 ? '' : 's'} · ${counts.maps} map page${counts.maps === 1 ? '' : 's'} · ${counts.batches} scheduled run${counts.batches === 1 ? '' : 's'} · ${counts.pins || 0} map pin${counts.pins === 1 ? '' : 's'} · ${counts.reminders || 0} reminder${counts.reminders === 1 ? '' : 's'}`}
          </div>
        )}
        {away && moving && moving.length > 0 && (
          <div className="cmt-pinline" style={{ marginTop: 6, maxHeight: 132, overflowY: 'auto', overflowWrap: 'anywhere', minWidth: 0 }}>
            Open orders that will read "{keep ? keep.name : '…'}" afterwards: {moving.map(o => `${o.order_number} ${famOfOrder(o)}`).join(' · ')}
            {counts && counts.orders > moving.length ? ` (plus ${counts.orders - moving.length} closed or cancelled)` : ''}
          </div>
        )}
        {keep && away && !lookalike && (
          <label className="cmt-field" style={{ marginTop: 10 }}>
            <span style={{ color: '#8a5a12' }}>"{away.name}" and "{keep.name}" are not variants of one name. Type the duplicate's name to confirm it belongs under the keeper.</span>
            <input className="cmt-input" value={typed} onChange={e => setTyped(e.target.value)} placeholder={away.name} />
          </label>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <button type="button" className="cmt-btn cmt-btn-quiet" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="cmt-btn cmt-btn-danger" onClick={doMerge}
            disabled={busy || !keep || !away || counts === null || !confirmed}>
            {busy ? 'Merging…' : keep ? `Merge — keep "${keep.name}"` : 'Merge'}
          </button>
        </div>
      </div>
    </div>
  )
}

function CemeteryDetail({ cem, list = [], say, onSaved, onOpenOrder, onStartMerge }) {
  // Open orders/leads here — shared by the Work card (list) and the map
  // viewer (the grave-pin picker). One fetch.
  const [openOrders, setOpenOrders] = useState(null)
  useEffect(() => {
    let alive = true
    listOrdersAtCemetery(cem.id).then(o => { if (alive) setOpenOrders(o || []) }).catch(() => { if (alive) setOpenOrders([]) })
    return () => { alive = false }
  }, [cem.id])
  const [draft, setDraft] = useState(() => {
    const d = {}
    for (const [k] of INFO_FIELDS) d[k] = cem[k] || ''
    d.notes = cem.notes || ''
    d.drive_link = cem.drive_link || ''
    return d
  })
  const [pinText, setPinText] = useState(() =>
    cem.pin_lat != null && cem.pin_lng != null ? `${cem.pin_lat}, ${cem.pin_lng}` : '')
  const [busy, setBusy] = useState(false)
  // CEM-RULES (Paul 2026-12-04): "the cemetery info can be hidden but I want a
  // button to edit info, same thing with location and links."
  const [showInfo, setShowInfo] = useState(false)
  const [showLoc, setShowLoc] = useState(false)
  const [rules, setRules] = useState(null)
  const [docs, setDocs] = useState(null)
  const [mapList, setMapList] = useState([])
  const loadRules = async () => {
    const [r, d, m] = await Promise.all([listCemeteryRules(cem.id), listCemeteryDocuments(cem.id), listCemeteryMaps(cem.id)])
    setRules(r); setDocs(d); setMapList(m || [])
  }
  useEffect(() => { loadRules() }, [cem.id])   // eslint-disable-line react-hooks/exhaustive-deps
  const rulesChanged = () => { loadRules(); onSaved() }

  const saveInfo = async () => {
    setBusy(true)
    const patch = {}
    for (const [k] of INFO_FIELDS) if (k !== 'name') patch[k] = (draft[k] || '').trim() || null
    patch.notes = (draft.notes || '').trim() || null
    patch.drive_link = (draft.drive_link || '').trim() || null
    // RENAME GUARD (CEM-RENAME-INCIDENT 2026-10-26): a rename changes the
    // cemetery on EVERY order here, so it is confirmed with the count, and a
    // name another row already answers to is a merge, never a rename.
    const newName = (draft.name || '').trim()
    const oldName = (cem.name || '').trim()
    if (newName && newName !== oldName) {
      const clash = list.find(c => c.id !== cem.id && normCemName(c.name) === normCemName(newName))
      if (clash) {
        setBusy(false)
        say(`"${newName}" is already "${clash.name}". Use Merge… to fold this cemetery into it instead of renaming.`, true)
        return
      }
      const counts = await cemeteryRefCounts(cem.id).catch(() => null)
      const n = counts?.orders ?? 0
      const ok = window.confirm(`Rename "${oldName}" to "${newName}"?\n\nThis renames the cemetery itself: all ${n} order${n === 1 ? '' : 's'} here will read "${newName}". To move one order to a different cemetery, change it on that order instead.`)
      if (!ok) { setBusy(false); return }
      const rn = await renameCemetery(cem.id, newName)
      if (!rn.ok) { setBusy(false); say(rn.error, true); return }
    }
    const r = await updateCemeteryPermit(cem.id, patch)
    setBusy(false)
    if (!r.ok) { say(r.error, true); return }
    say('Saved.')
    onSaved()
  }

  const savePin = async (lat, lng) => {
    setBusy(true)
    const staff = await Promise.resolve(getCurrentStaffName()).catch(() => null)
    const r = await updateCemeteryPermit(cem.id, {
      pin_lat: lat, pin_lng: lng,
      pin_set_by: typeof staff === 'string' ? staff : null,
      pin_set_at: new Date().toISOString(),
    })
    setBusy(false)
    if (!r.ok) { say(r.error, true); return }
    say(lat == null ? 'Pin cleared.' : 'Pin saved — GO TO uses it everywhere now.')
    onSaved()
  }
  const setPinFromText = () => {
    const m = pinText.trim().match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/)
    if (!m) { say('Paste the pin as "latitude, longitude" — e.g. 40.5093, -74.2887 (copy it from Google Maps).', true); return }
    savePin(Number(m[1]), Number(m[2]))
  }

  const mapsUrl = cemeteryMapsUrl(cem)

  return (
    <div className="cmt-detail">
      <section className="cmt-card cmt-strip">
        <div className="cmt-strip-main">
          <h2 className="cmt-h2" style={{ fontSize: 20 }}>{cem.name}</h2>
          <div className="cmt-strip-sub">
            {[[cem.city, cem.state].filter(Boolean).join(', '), cem.contact_phone, cem.contact_email].filter(Boolean).join(' · ') || 'No address or phone on file'}
          </div>
        </div>
        <div className="cmt-strip-btns">
          {mapsUrl && <a className="cmt-btn" href={mapsUrl} target="_blank" rel="noreferrer">Directions</a>}
          <button type="button" className={`cmt-btn${showInfo ? ' cmt-btn-on' : ''}`} onClick={() => setShowInfo(v => !v)}>{showInfo ? 'Hide info' : 'Edit info'}</button>
          <button type="button" className={`cmt-btn${showLoc ? ' cmt-btn-on' : ''}`} onClick={() => setShowLoc(v => !v)}>{showLoc ? 'Hide location and links' : 'Location and links'}</button>
          <button type="button" className="cmt-btn cmt-btn-danger-quiet" onClick={onStartMerge}
            title="This cemetery is a duplicate — fold it into the real one">
            Merge…
          </button>
        </div>
      </section>

      {showInfo && <section className="cmt-card">
        <div className="cmt-card-head">
          <h2 className="cmt-h2">Cemetery info</h2>
          <button type="button" className="cmt-btn cmt-btn-gold" onClick={saveInfo} disabled={busy}>Save</button>
        </div>
        <div className="cmt-info-grid">
          {INFO_FIELDS.map(([k, label]) => (
            <label key={k} className="cmt-field">
              <span>{label}</span>
              <input className="cmt-input" value={draft[k]} onChange={e => setDraft(d => ({ ...d, [k]: e.target.value }))} />
            </label>
          ))}
        </div>
        <label className="cmt-field">
          <span>Notes</span>
          <textarea className="cmt-input" rows={2} value={draft.notes} onChange={e => setDraft(d => ({ ...d, notes: e.target.value }))} />
        </label>
      </section>}

      {showLoc && <section className="cmt-card">
        <h2 className="cmt-h2">Location &amp; links</h2>
        <label className="cmt-field">
          <span>Google Drive link</span>
          <div className="cmt-inline">
            <input className="cmt-input" placeholder="https://drive.google.com/…" value={draft.drive_link}
              onChange={e => setDraft(d => ({ ...d, drive_link: e.target.value }))} onBlur={saveInfo} />
            {cem.drive_link && <a className="cmt-btn" href={cem.drive_link} target="_blank" rel="noreferrer">Open</a>}
          </div>
        </label>
        <label className="cmt-field">
          <span>Location pin — for the cemeteries Google can't find</span>
          <div className="cmt-inline">
            <input className="cmt-input" placeholder="latitude, longitude — paste from Google Maps" value={pinText}
              onChange={e => setPinText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') setPinFromText() }} />
            <button type="button" className="cmt-btn" onClick={setPinFromText} disabled={busy}>Set pin</button>
            {cem.pin_lat != null && (
              <button type="button" className="cmt-btn cmt-btn-quiet" onClick={() => { setPinText(''); savePin(null, null) }} disabled={busy}>Clear</button>
            )}
          </div>
        </label>
        <div className="cmt-pinline">
          {cem.pin_lat != null
            ? <>Pin set{cem.pin_set_by ? ` by ${cem.pin_set_by}` : ''}{cem.pin_set_at ? ` · ${String(cem.pin_set_at).slice(0, 10)}` : ''}. The field app's GO TO drives to it.</>
            : (cem.geocoded_lat != null
              ? 'No manual pin — directions fall back to the auto-geocoded spot.'
              : 'No pin and no geocode — directions use the street address text.')}
          {mapsUrl && <> · <a href={mapsUrl} target="_blank" rel="noreferrer">Open in Google Maps</a></>}
        </div>
      </section>}

      <CemeteryRulesCard cem={cem} rules={rules} docs={docs} maps={mapList} say={say} onChanged={rulesChanged} />

      <CemeteryWork cem={cem} openOrders={openOrders} onOpenOrder={onOpenOrder} rules={rules} />

      <CemeteryDocumentsCard cem={cem} docs={docs} rules={rules} say={say} onChanged={rulesChanged} />

      <MapPages cem={cem} say={say} onChanged={onSaved} openOrders={openOrders} onOpenOrder={onOpenOrder} />
    </div>
  )
}

// What's happening AT this cemetery: every order here, open and closed, with
// the stone that was sold (die and base as the contract prints them), the grave
// location, the layout when there is one, and the permit templates bound here.
// Paul 2026-12-07: "must have stone specs in a column here just like inventory,
// die and base, or if it's slant only it would say that; I don't want scoping or
// anything, just orders open or closed; if it's an inscription it must be noted;
// if I type GC for Alpine I want to see all the ones for GC; a button that says
// see layout so the customer could see an example, same for bronzes."
const SHAPE_WORD = { die: 'Upright', 'double-die': 'Double upright', slant: 'Slant', 'double-slant': 'Double slant', grass: 'Flat marker', flat: 'Flat marker', hickey: 'Hickey', bevel: 'Bevel', bench: 'Bench' }
const CLOSED_STATUSES = new Set(['installed', 'closed'])
function orderStoneCols(o) {
  const types = Array.isArray(o?.service_types) ? o.service_types : []
  const isStone = types.some(t => ['NEW_STONE', 'CIVIC_MEMORIAL', 'MAUSOLEUM'].includes(t))
  const isBronze = types.some(t => ['BRONZE', 'BRONZE_MARKER'].includes(t))
  let die = '', base = ''
  try { die = contractDieLabel(o) || '' } catch { die = '' }
  try { base = contractBaseLabel(o) || '' } catch { base = '' }
  // An order with no base still builds the bare word "Base": a real base line
  // carries a size, or words the office typed over it.
  const typedBase = String(o?.pricing?.lineItemLabels?.['base-block'] || o?.base_config?.baseTextOverride || '').trim()
  if (base && !typedBase && !/[0-9]/.test(base)) base = ''
  const shape = SHAPE_WORD[o?.shape] || ''
  const kind = isStone ? (shape || 'New stone') : isBronze ? 'Bronze' : types.includes('INSCRIPTION') ? 'Inscription' : (types[0] ? String(types[0]).replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase()) : (shape || ''))
  const tone = isStone ? 'stone' : isBronze ? 'bronze' : types.includes('INSCRIPTION') ? 'insc' : 'other'
  // An inscription or repair is work on a stone that is already there: the
  // order often carries no stone spec at all.
  const noSpec = !die && !base
  return { kind, tone, die, base, isStone, noSpec, baseNote: !base && die && isStone ? `${shape || 'Die'} only, no base` : '' }
}

function CemeteryWork({ cem, openOrders, onOpenOrder, rules, preloadLayouts = null }) {
  const [templates, setTemplates] = useState(null)
  const [history, setHistory] = useState(null)
  const [layouts, setLayouts] = useState(() => preloadLayouts || new Map())
  const [showAll, setShowAll] = useState(false)
  const [which, setWhich] = useState('open')
  const [q, setQ] = useState('')
  const [peek, setPeek] = useState(null)

  useEffect(() => {
    let alive = true
    Promise.all([listPermitTemplatesForCemetery(cem.id), listInstallHistoryAtCemetery(cem.id)]).then(([t, h]) => {
      if (!alive) return
      setTemplates(t); setHistory(h)
    }).catch(() => { if (alive) { setTemplates([]); setHistory([]) } })
    return () => { alive = false }
  }, [cem.id])

  const all = useMemo(() => {
    const seen = new Set(), out = []
    for (const o of [...(openOrders || []), ...(history || [])]) {
      if (seen.has(o.id)) continue
      seen.add(o.id)
      out.push({ ...o, _closed: CLOSED_STATUSES.has(o.status), _cols: orderStoneCols(o), _sec: orderSectionText(o) || '' })
    }
    return out
  }, [openOrders, history])
  const idKey = all.map(o => o.id).join(',')
  useEffect(() => {
    if (!idKey || preloadLayouts) return
    let alive = true
    getLayoutsForOrders(idKey.split(',')).then(m => { if (alive) setLayouts(m) })
    return () => { alive = false }
  }, [idKey, preloadLayouts])

  const loading = openOrders === null || history === null
  const nOpen = all.filter(o => !o._closed).length, nClosed = all.length - nOpen
  const hasRules = (rules || []).some(r => r.scope !== 'general')
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = all.filter(o => which === 'all' || (which === 'closed') === o._closed).filter(o => {
    if (!words.length) return true
    const hay = [famOfOrder(o), o.order_number, o._sec, o._cols.kind, o._cols.die, o._cols.base].join(' ').toLowerCase()
    return words.every(w => hay.includes(w))
  })
  const rows = (showAll || words.length) ? shown : shown.slice(0, 12)
  return (
    <section className="cmt-card">
      <h2 className="cmt-h2">Orders here</h2>
      {templates !== null && (
        <div className="cmt-pinline" style={{ marginTop: 6 }}>
          {templates.length === 0
            ? <>No permit template bound to this cemetery yet — set one up in Permit Builder.</>
            : <>Permit template{templates.length === 1 ? '' : 's'}: {templates.map(t => t.title).join(' · ')}</>}
        </div>
      )}
      <div className="cmt-ordbar">
        <input className="cmt-ordsearch" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search a section, family, order number or stone (try GC)" />
        <div className="cmt-ordchips">
          {[['open', `Open ${nOpen}`], ['closed', `Closed ${nClosed}`], ['all', `All ${all.length}`]].map(([k, label]) => (
            <button key={k} type="button" className={`cmt-ordchip${which === k ? ' on' : ''}`} onClick={() => setWhich(k)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="cmt-hint" style={{ margin: '8px 0 6px' }}>
        {loading ? 'Loading the orders…' : words.length ? `${shown.length} match${shown.length === 1 ? '' : 'es'} for "${q.trim()}".` : `${shown.length} order${shown.length === 1 ? '' : 's'} shown${hasRules ? ', each open one checked against its section rule' : ''}.`}
      </div>
      {rows.length > 0 && (
        <div className="cmt-workscroll">
          <div className="cmt-ordgrid">
            <div className="cmt-ordhead"><span>Family</span><span>Order</span><span>Grave location</span><span>Die</span><span>Base</span><span>Layout</span><span>Status</span></div>
            {rows.map(o => {
              const c = o._cols
              const chk = hasRules && !o._closed ? checkOrderAgainstRules(rules, o) : null
              const lay = layouts.get(o.id)
              return (
                <div key={o.id} className="cmt-ordrow">
                  <span className="cmt-ordfam">
                    <button type="button" className="cmt-ordopen" onClick={() => onOpenOrder?.(o.id)} title="Open the order">{famOfOrder(o)}</button>
                    {c.kind && <span className={`cmt-ordkind cmt-ordkind-${c.tone}`}>{c.kind.toUpperCase()}</span>}
                  </span>
                  <span className="cmt-workrow-num">{o.order_number || 'DRAFT'}</span>
                  <span className="cmt-ordsec">{o._sec || <em>no section on the order</em>}{chk ? <span className={`cmr-check cmr-check-${chk.tone}`}>{chk.text}</span> : null}</span>
                  <span className="cmt-ordspec">{c.die || <em>{c.isStone ? 'no die size on the order' : 'no stone specs on the order'}</em>}</span>
                  <span className="cmt-ordspec">{c.base || <em>{c.baseNote || (c.noSpec ? '' : 'none')}</em>}</span>
                  <span>{lay ? <button type="button" className="cmt-ordlay" onClick={() => setPeek({ ...lay, title: famOfOrder(o), sub: [c.kind, c.die, o._sec].filter(Boolean).join(' · ') })}>See layout</button> : null}</span>
                  <span className={`cmt-ordstat${o._closed ? ' closed' : ''}`}>{o._closed ? 'CLOSED' : 'OPEN'}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {!loading && rows.length === 0 && <div className="cmt-hint">{words.length ? 'Nothing here matches that.' : 'No orders in this list.'}</div>}
      {!words.length && shown.length > 12 && (
        <button type="button" className="cmt-btn cmt-btn-quiet" style={{ marginTop: 8 }} onClick={() => setShowAll(v => !v)}>
          {showAll ? 'Show fewer' : `Show all ${shown.length}`}
        </button>
      )}
      {peek && (
        <div className="cmt-layscrim" onClick={(e) => { if (e.target === e.currentTarget) setPeek(null) }}>
          <div className="cmt-laybox" role="dialog" aria-label="Layout">
            <div className="cmt-layhead">
              <div className="cmt-laytitle">{peek.title}<small>{peek.sub}{peek.approved ? ' · approved layout' : ' · layout not approved yet'}</small></div>
              <button type="button" className="cmt-btn cmt-btn-quiet" onClick={() => setPeek(null)}>Close</button>
            </div>
            {/\.pdf(\?|$)/i.test(peek.url)
              ? <iframe className="cmt-layframe" src={peek.url} title="Layout" />
              : <img className="cmt-layimg" src={peek.url} alt={`Layout for ${peek.title}`} />}
          </div>
        </div>
      )}
    </section>
  )
}

// The map pages — bulk upload, label each picture, delete with a confirm,
// and GRAVE PINS on every page (view/add/remove in the full-size viewer).
function MapPages({ cem, say, onChanged, openOrders, onOpenOrder }) {
  const [maps, setMaps] = useState(null)
  const [pins, setPins] = useState([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)   // '3 / 12'
  const [labels, setLabels] = useState({})         // id -> draft label
  const [viewer, setViewer] = useState(null)       // map row for full-size view
  const fileRef = useRef(null)

  const reload = async () => setMaps(await listCemeteryMaps(cem.id))
  useEffect(() => { reload() }, [cem.id])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true
    listMapPins(cem.id).then(p => { if (alive) setPins(p || []) }).catch(() => { if (alive) setPins([]) })
    return () => { alive = false }
  }, [cem.id])
  const pinCount = useMemo(() => {
    const m = new Map()
    for (const p of pins) m.set(p.map_id, (m.get(p.map_id) || 0) + 1)
    return m
  }, [pins])

  const addPin = async (map, orderId, x, y) => {
    const o = (openOrders || []).find(z => z.id === orderId)
    const staff = await Promise.resolve(getCurrentStaffName()).catch(() => null)
    const r = await addMapPin({
      cemeteryId: cem.id, mapId: map.id, orderId, x, y,
      label: o ? famOfOrder(o) : null,
      createdBy: typeof staff === 'string' ? staff : null,
    })
    if (!r.ok) { say(r.error, true); return }
    setPins(prev => [...prev, r.pin])
    say('Grave pin dropped — it clears on its own when the order closes.')
  }
  const removePin = async (pin) => {
    const r = await deleteMapPin(pin.id)
    if (!r.ok) { say(r.error, true); return }
    setPins(prev => prev.filter(p => p.id !== pin.id))
  }

  const onFiles = async (files) => {
    if (!files?.length) return
    setBusy(true)
    const staff = await Promise.resolve(getCurrentStaffName()).catch(() => null)
    let base = (maps?.length || 0)
    let done = 0
    for (const file of files) {
      setProgress(`${done + 1} / ${files.length}`)
      const label = String(file.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
      const r = await addCemeteryMap(cem.id, file, { label, sortOrder: base++, uploadedBy: typeof staff === 'string' ? staff : null })
      if (!r.ok) say(`${file.name}: ${r.error}`, true)
      done++
    }
    setProgress(null)
    setBusy(false)
    await reload()
    onChanged()
    say(`${done} map page${done === 1 ? '' : 's'} uploaded — label each one below.`)
  }

  const saveLabel = async (m) => {
    const v = labels[m.id]
    if (v === undefined || v === (m.label || '')) return
    const r = await updateCemeteryMap(m.id, { label: v })
    if (!r.ok) { say(r.error, true); return }
    setMaps(prev => prev.map(x => x.id === m.id ? { ...x, label: v.trim() || null } : x))
  }
  const remove = async (m) => {
    if (!window.confirm(`Delete this map page${m.label ? ` ("${m.label}")` : ''}? The picture is removed for everyone, including the phones.`)) return
    const r = await deleteCemeteryMap(m)
    if (!r.ok) { say(r.error, true); return }
    setMaps(prev => prev.filter(x => x.id !== m.id))
    onChanged()
  }

  return (
    <section className="cmt-card">
      <div className="cmt-card-head">
        <h2 className="cmt-h2">Map pages {maps ? `(${maps.length})` : ''}</h2>
        <button type="button" className="cmt-btn cmt-btn-gold" onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? `Uploading ${progress || '…'}` : '+ Upload map pictures'}
        </button>
        <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: 'none' }}
          onChange={e => { onFiles([...e.target.files]); e.target.value = '' }} />
      </div>
      <div className="cmt-hint">Pick as many pictures as you want in one go — each becomes a labeled page (label starts as the file name; fix it right on the card). The phones see the same pages.</div>
      {!maps && <div className="cmt-empty">Loading…</div>}
      {maps && maps.length === 0 && <div className="cmt-empty">No map pages yet.</div>}
      {maps && maps.length > 0 && (
        <div className="cmt-mapsgrid">
          {maps.map(m => (
            <div key={m.id} className="cmt-mapcard">
              <button type="button" className="cmt-mapimg" onClick={() => setViewer(m)} title="View full size + grave pins">
                <img src={m.image_url} alt={m.label || 'Map page'} loading="lazy" />
              </button>
              <input className="cmt-input cmt-maplabel" placeholder="Label — e.g. Section C blocks 1-9"
                value={labels[m.id] ?? (m.label || '')}
                onChange={e => setLabels(prev => ({ ...prev, [m.id]: e.target.value }))}
                onBlur={() => saveLabel(m)}
                onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="cmt-pincount">{pinCount.get(m.id) ? `${pinCount.get(m.id)} grave pin${pinCount.get(m.id) === 1 ? '' : 's'}` : ''}</span>
                <button type="button" className="cmt-mapdel" onClick={() => remove(m)} title="Delete this page">Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {viewer && (
        <PinViewer
          map={viewer}
          pins={pins.filter(p => p.map_id === viewer.id)}
          openOrders={openOrders || []}
          onAddPin={(orderId, x, y) => addPin(viewer, orderId, x, y)}
          onRemovePin={removePin}
          onOpenOrder={onOpenOrder}
          onClose={() => setViewer(null)}
        />
      )}
    </section>
  )
}

// Full-size map page with the grave pins on it. Pick an order, click the map
// where the grave is — the pin carries the family name and disappears on its
// own once that order closes out (read-time filter in listMapPins).
function PinViewer({ map, pins, openOrders, onAddPin, onRemovePin, onOpenOrder, onClose }) {
  const [placingFor, setPlacingFor] = useState('')   // orderId mid-placement
  const [selPinId, setSelPinId] = useState(null)
  const wrapRef = useRef(null)
  const selPin = pins.find(p => p.id === selPinId) || null

  const clickMap = (e) => {
    if (!placingFor || !wrapRef.current) { setSelPinId(null); return }
    const rect = wrapRef.current.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    const y = (e.clientY - rect.top) / rect.height
    onAddPin(placingFor, x, y)
    setPlacingFor('')
  }

  return (
    <div className="cmt-viewer" style={{ cursor: 'default' }} onClick={onClose}>
      <div className="cmt-pv" onClick={e => e.stopPropagation()}>
        <div className="cmt-pv-bar">
          <strong className="cmt-pv-title">{map.label || 'Map page'}</strong>
          <select className="cmt-input" style={{ maxWidth: 260 }} value={placingFor}
            onChange={e => { setPlacingFor(e.target.value); setSelPinId(null) }}>
            <option value="">+ Drop a grave pin — pick the order</option>
            {openOrders.map(o => (
              <option key={o.id} value={o.id}>{famOfOrder(o)}{o.order_number ? ` · ${o.order_number}` : ''}</option>
            ))}
          </select>
          {placingFor && <span className="cmt-pv-hint">Now click the map where the grave is</span>}
          <button type="button" className="cmt-btn" onClick={onClose}>Close</button>
        </div>
        <div className="cmt-pv-scroll">
          <div ref={wrapRef} className={`cmt-pv-wrap${placingFor ? ' placing' : ''}`} onClick={clickMap}>
            <img src={map.image_url} alt={map.label || 'Map'} draggable={false} />
            {pins.map(p => (
              <button key={p.id} type="button"
                className={`cmt-pin${selPinId === p.id ? ' on' : ''}`}
                style={{ left: `${(Number(p.x) || 0) * 100}%`, top: `${(Number(p.y) || 0) * 100}%` }}
                title={p.label || p.order?.primary_lastname || 'Grave pin'}
                onClick={e => { e.stopPropagation(); setSelPinId(id => id === p.id ? null : p.id); setPlacingFor('') }}>
                <span className="cmt-pin-dot" />
                <span className="cmt-pin-tag">{p.label || p.order?.primary_lastname || 'Pin'}</span>
              </button>
            ))}
          </div>
        </div>
        {selPin && (
          <div className="cmt-pv-bar cmt-pv-foot">
            <strong className="cmt-pv-title">{selPin.label || selPin.order?.primary_lastname || 'Grave pin'}</strong>
            <span className="cmt-pv-hint">{selPin.order?.order_number || ''}</span>
            {onOpenOrder && selPin.order?.id && (
              <button type="button" className="cmt-btn" onClick={() => onOpenOrder(selPin.order.id)}>Open order</button>
            )}
            <button type="button" className="cmt-btn cmt-btn-danger-quiet"
              onClick={() => { onRemovePin(selPin); setSelPinId(null) }}>
              Remove pin
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

const CSS = `
  .cmt-wrap { padding: 24px 28px; max-width: 1500px; margin: 0 auto; }
  .cmt-flash { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); z-index: 1200; background: #1D9E75; color: #fff; font-size: 13px; padding: 8px 18px; border-radius: 8px; box-shadow: 0 6px 20px rgba(15,20,25,0.25); }
  .cmt-flash.err { background: #b54040; }
  .cmt-head { margin-bottom: 16px; display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .cmt-dup-pill { font: inherit; font-size: 12.5px; font-weight: 800; padding: 7px 14px; border-radius: 999px; border: 1px solid #b8842a; background: #fdf4e3; color: #8a5a12; cursor: pointer; }
  .cmt-dup-pill:hover { background: #b8842a; color: #fff; }
  .cmt-dup-reset { font: inherit; font-size: 12px; font-weight: 600; border: none; background: none; color: #8a5a12; cursor: pointer; text-decoration: underline; align-self: flex-start; padding: 0; }
  .cmt-title { font-size: 24px; font-weight: 700; color: #0f1419; margin: 0; }
  .cmt-sub { font-size: 13px; color: #7a756a; margin-top: 4px; }
  .cmt-grid { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 18px; align-items: start; }
  @media (max-width: 980px) { .cmt-grid { grid-template-columns: 1fr; } }
  .cmt-list { background: #fff; border: 0.5px solid #e6e2d8; border-radius: 12px; padding: 12px; position: sticky; top: 16px; }
  .cmt-rows { display: flex; flex-direction: column; max-height: 72vh; overflow-y: auto; margin-top: 10px; }
  .cmt-row { font: inherit; text-align: left; background: none; border: none; border-top: 0.5px solid #f1efeb; cursor: pointer; padding: 9px 8px; border-radius: 8px; }
  .cmt-row:first-child { border-top: none; }
  .cmt-row:hover { background: #faf8f4; }
  .cmt-row.on { background: rgba(154,114,9,0.1); }
  .cmt-row-name { display: block; font-size: 13.5px; font-weight: 600; color: #1e2d3d; }
  .cmt-row-sub { display: block; font-size: 11.5px; color: #8a8a85; margin-top: 1px; }
  .cmt-main { min-width: 0; }
  .cmt-detail { display: flex; flex-direction: column; gap: 14px; }
  .cmt-card { background: #fff; border: 0.5px solid #e6e2d8; border-radius: 12px; padding: 16px 18px; }
  .cmt-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
  .cmt-h2 { font-size: 16px; font-weight: 700; color: #1e2d3d; margin: 0; }
  .cmt-input { font: inherit; font-size: 13.5px; padding: 8px 10px; width: 100%; border: 0.5px solid #d8d2c4; border-radius: 7px; background: #fff; color: #2a2a2a; }
  .cmt-input:focus { outline: none; border-color: #9A7209; box-shadow: 0 0 0 2px rgba(154,114,9,0.14); }
  .cmt-info-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-bottom: 10px; }
  .cmt-field { display: flex; flex-direction: column; gap: 4px; }
  .cmt-field > span { font-size: 11px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: #8a8472; }
  .cmt-inline { display: flex; gap: 8px; align-items: center; }
  .cmt-btn { font: inherit; font-size: 12.5px; font-weight: 600; padding: 7px 14px; cursor: pointer; border: 0.5px solid #c9c2b0; border-radius: 7px; background: #fff; color: #2a2a27; text-decoration: none; white-space: nowrap; }
  .cmt-btn:hover:not(:disabled) { border-color: #9A7209; color: #9A7209; }
  .cmt-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .cmt-btn-gold { background: #9A7209; border-color: #9A7209; color: #fff; }
  .cmt-btn-gold:hover:not(:disabled) { background: #7d5d07; color: #fff; }
  .cmt-btn-quiet { border-color: transparent; color: #8a8a85; }
  .cmt-btn-danger { background: #b54040; border-color: #b54040; color: #fff; }
  .cmt-btn-danger:hover:not(:disabled) { background: #983434; border-color: #983434; color: #fff; }
  .cmt-btn-danger-quiet { border-color: transparent; color: #b3261e; }
  .cmt-btn-danger-quiet:hover:not(:disabled) { border-color: #b3261e; color: #b3261e; }
  .cmt-dup { background: #fffaf3; border: 1px solid #e6c98a; border-left: 4px solid #b8842a; border-radius: 12px; padding: 12px 16px; margin-bottom: 16px; display: flex; flex-direction: column; gap: 8px; }
  .cmt-dup-head { font-size: 12px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #8a5a12; }
  .cmt-dup-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .cmt-dup-names { flex: 1; min-width: 200px; font-size: 13.5px; font-weight: 600; color: #2a2a27; white-space: pre-wrap; }
  .cmt-workrows { display: flex; flex-direction: column; }
  .cmt-workrow { display: flex; align-items: baseline; gap: 12px; font: inherit; text-align: left; background: none; border: none; border-top: 0.5px solid #f1efeb; padding: 7px 4px; cursor: pointer; }
  .cmt-workrow:first-child { border-top: none; }
  .cmt-workrow:hover { background: #faf8f4; }
  .cmt-workrow-fam { font-size: 13.5px; font-weight: 600; color: #1e2d3d; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cmt-workrow-num { font-size: 12px; color: #234c8a; font-family: ui-monospace, monospace; }
  .cmt-workrow-status { font-size: 12px; color: #8a8a85; }
  .cmt-workscroll { overflow-x: auto; }
  .cmt-ordbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
  .cmt-ordsearch { flex: 1 1 260px; min-width: 0; font: inherit; font-size: 13.5px; padding: 8px 12px; border: 1px solid #d9d2c0; border-radius: 9px; background: #fff; }
  .cmt-ordchips { display: flex; gap: 6px; flex-wrap: wrap; }
  .cmt-ordchip { font: inherit; font-size: 12.5px; font-weight: 700; padding: 6px 12px; border-radius: 999px; border: 1px solid #d9d2c0; background: #fff; color: #55503f; cursor: pointer; white-space: nowrap; }
  .cmt-ordchip.on { background: #1e2d3d; border-color: #1e2d3d; color: #fff; }
  .cmt-ordgrid { min-width: 980px; }
  .cmt-ordhead, .cmt-ordrow { display: grid; grid-template-columns: minmax(150px, 1.2fr) 92px minmax(130px, 1fr) minmax(170px, 1.6fr) minmax(150px, 1.3fr) 96px 70px; gap: 0 12px; align-items: start; }
  .cmt-ordhead { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #8a8a85; padding: 6px 4px; border-bottom: 1px solid #e6e0d2; }
  .cmt-ordrow { padding: 8px 4px; border-bottom: 0.5px solid #f1efeb; font-size: 13px; }
  .cmt-ordrow:hover { background: #faf8f4; }
  .cmt-ordhead > *, .cmt-ordrow > * { min-width: 0; overflow-wrap: anywhere; }
  .cmt-ordfam { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
  .cmt-ordopen { font: inherit; font-size: 13.5px; font-weight: 700; color: #1e2d3d; background: none; border: none; padding: 0; cursor: pointer; text-align: left; overflow-wrap: anywhere; }
  .cmt-ordopen:hover { text-decoration: underline; }
  .cmt-ordkind { font-size: 10px; font-weight: 800; letter-spacing: 0.04em; border-radius: 999px; padding: 1px 8px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cmt-ordkind-stone { background: #f4ecd6; color: #7a5a08; }
  .cmt-ordkind-bronze { background: #e7effa; color: #1D4F8C; }
  .cmt-ordkind-insc { background: #e3f3ea; color: #15724a; }
  .cmt-ordkind-other { background: #eeece6; color: #6B6456; }
  .cmt-ordsec { color: #55503f; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; }
  .cmt-ordspec { color: #2b2b28; line-height: 1.35; }
  .cmt-ordrow em { font-style: normal; color: #a09a8c; font-size: 12px; }
  .cmt-ordlay { font: inherit; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 8px; border: 1px solid #9A7209; background: #fff; color: #9A7209; cursor: pointer; white-space: nowrap; }
  .cmt-ordlay:hover { background: #9A7209; color: #fff; }
  .cmt-ordstat { font-size: 10.5px; font-weight: 800; letter-spacing: 0.04em; color: #15724a; text-align: right; }
  .cmt-ordstat.closed { color: #8a8a85; }
  .cmt-layscrim { position: fixed; inset: 0; background: rgba(15,20,25,0.72); z-index: 1300; display: flex; align-items: center; justify-content: center; padding: 16px; }
  .cmt-laybox { background: #fff; border-radius: 14px; padding: 14px 16px; width: min(1100px, 100%); max-height: 94vh; display: flex; flex-direction: column; min-width: 0; }
  .cmt-layhead { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 10px; }
  .cmt-laytitle { font-size: 18px; font-weight: 800; color: #1e2d3d; min-width: 0; overflow-wrap: anywhere; }
  .cmt-laytitle small { display: block; font-size: 12.5px; font-weight: 400; color: #6b6256; margin-top: 2px; }
  .cmt-layimg { max-width: 100%; max-height: 80vh; object-fit: contain; align-self: center; }
  .cmt-layframe { width: 100%; height: 80vh; border: 0.5px solid #e6e0d2; border-radius: 8px; }
  .cmt-workrows-o { min-width: 640px; }
  .cmt-workrow-o { display: grid; grid-template-columns: minmax(120px, 1.2fr) 92px minmax(110px, 1fr) minmax(150px, 1.5fr) 100px; align-items: center; }
  .cmt-workrow-o .cmt-workrow-status { text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cmt-workrow-o > * { min-width: 0; }
  .cmt-workrow-sec { font-size: 12.5px; color: #55503f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cmt-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; padding: 14px 18px; }
  .cmt-strip-main { flex: 1 1 240px; min-width: 0; }
  .cmt-strip-main .cmt-h2 { overflow-wrap: anywhere; }
  .cmt-strip-sub { font-size: 12.5px; color: #6b6558; margin-top: 3px; overflow-wrap: anywhere; }
  .cmt-strip-btns { display: flex; flex-wrap: wrap; gap: 8px; }
  .cmt-btn-on { background: #1e2d3d; border-color: #1e2d3d; color: #fff; }
  .cmt-btn-on:hover:not(:disabled) { color: #fff; border-color: #1e2d3d; }
  .cmt-pinline { font-size: 12.5px; color: #6b6256; margin-top: 8px; }
  .cmt-pinline a { color: #9A7209; font-weight: 700; }
  .cmt-hint { font-size: 12px; color: #8a8a85; margin-bottom: 12px; }
  .cmt-empty { font-size: 13px; color: #9a948a; padding: 12px 4px; }
  .cmt-mapsgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
  .cmt-mapcard { display: flex; flex-direction: column; gap: 6px; background: #faf8f4; border: 0.5px solid #eee9dd; border-radius: 10px; padding: 8px; }
  .cmt-mapimg { font: inherit; border: none; background: #fff; border-radius: 7px; padding: 0; cursor: zoom-in; overflow: hidden; }
  .cmt-mapimg img { width: 100%; height: 140px; object-fit: contain; display: block; }
  .cmt-maplabel { font-size: 12.5px; }
  .cmt-mapdel { font: inherit; font-size: 11.5px; font-weight: 600; border: none; background: none; color: #b3261e; cursor: pointer; align-self: flex-end; padding: 2px 4px; }
  .cmt-mapdel:hover { text-decoration: underline; }
  .cmt-viewer { position: fixed; inset: 0; z-index: 1300; background: rgba(15,20,25,0.85); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; cursor: zoom-out; }
  .cmt-viewer img { max-width: 96vw; max-height: 88vh; object-fit: contain; border-radius: 6px; background: #fff; }
  .cmt-viewer-label { color: #fff; font-size: 13px; }
  .cmt-pincount { font-size: 11px; font-weight: 700; color: #9A7209; }
  .cmt-pv { background: #fff; border-radius: 12px; width: min(980px, 96vw); max-height: 92vh; display: flex; flex-direction: column; overflow: hidden; }
  .cmt-pv-bar { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 0.5px solid #e6e2d8; flex-wrap: wrap; }
  .cmt-pv-foot { border-bottom: none; border-top: 0.5px solid #e6e2d8; }
  .cmt-pv-title { font-size: 14px; color: #1e2d3d; flex: 1; min-width: 120px; }
  .cmt-pv-hint { font-size: 12px; font-weight: 700; color: #9A7209; }
  .cmt-pv-scroll { overflow: auto; }
  .cmt-pv-wrap { position: relative; }
  .cmt-pv-wrap img { display: block; width: 100%; height: auto; max-width: none; max-height: none; border-radius: 0; }
  .cmt-pv-wrap.placing { cursor: crosshair; }
  .cmt-pin { position: absolute; transform: translate(-50%, -100%); background: none; border: none; padding: 0 0 2px; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 1px; z-index: 2; }
  .cmt-pin-dot { width: 14px; height: 14px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); background: #9A7209; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.5); }
  .cmt-pin.on .cmt-pin-dot { background: #b3261e; }
  .cmt-pin-tag { font-size: 10px; font-weight: 800; color: #16150F; background: rgba(255,255,255,0.92); border-radius: 4px; padding: 1px 5px; box-shadow: 0 1px 3px rgba(0,0,0,0.35); white-space: nowrap; order: -1; }
`
