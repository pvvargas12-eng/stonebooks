// =============================================================================
// MyDoors — every cemetery door as its own card, on the phone
// =============================================================================
// CEM-REWORK (2026-12-11), Paul: "in Stonebooks Field I want to see my doors
// then mark complete ... search a name and then be able to mark door complete
// or door cut from there." One card a door: the name on it, the cemetery, the
// order. DOOR CUT moves it to Stick Stencil, COMPLETE finishes it; both are
// the door line's own phases (setComponentPhase), with the 8 second undo.
// `comps` = getProductionComponents() rows (the caller already has them).
// =============================================================================
import { useState } from 'react'
import { setComponentPhase } from '../lib/stonebooksData'
import { phaseLabel, doorNameOf, doorStateOf, doorSearchText, DOOR_DONE_PHASE, DOOR_CUT_PHASE } from '../lib/jobComponents'

const TABS = [['todo', 'To cut'], ['cut', 'Cut'], ['done', 'Done']]

export default function MyDoors({ comps, who, undo, onChanged }) {
  const [tab, setTab] = useState('todo')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(null)
  const actor = who?.name || null

  const doors = (comps || []).filter(c => c.track === 'door' && c.cemetery_order_id)
    .map(c => ({ c, state: doorStateOf(c.current_phase), name: doorNameOf(c), co: c.cemetery_order || {} }))
    .sort((a, b) => String(b.co.submitted_at || '').localeCompare(String(a.co.submitted_at || '')) || (a.c.sort_order ?? 0) - (b.c.sort_order ?? 0))
  const count = (k) => doors.filter(d => d.state === k).length
  const needle = q.trim().toLowerCase()
  const words = (d) => `${d.name} ${d.co.cemetery_name || ''} ${d.co.order_number || ''} ${doorSearchText((d.co.doors || [])[d.c.sort_order])}`.toLowerCase()
  const shown = needle ? doors.filter(d => words(d).includes(needle)) : doors.filter(d => d.state === tab)

  const move = async (d, phase) => {
    if (busy) return
    const from = d.c.current_phase
    setBusy(d.c.id)
    const r = await setComponentPhase(d.c.id, phase, { actor, source: 'field' }).catch(e => ({ ok: false, error: e?.message }))
    setBusy(null)
    await onChanged?.()
    if (r && r.ok === false) { undo?.showError(`${d.name}: ${r.error || 'that move failed'}`); return }
    undo?.show(`${d.name} → ${phaseLabel(phase)}`, async () => { await setComponentPhase(d.c.id, from, { actor, source: 'field' }).catch(() => {}); await onChanged?.() })
  }

  if (!doors.length) return null
  return (
    <div style={{ margin: '0 2px 16px' }}>
      <div className="fl-label">My doors</div>
      <input className="fl-input" type="search" placeholder="Search a name on a door" value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 10 }} />
      {!needle && (
        <div className="fl-seg">
          {TABS.map(([k, label]) => <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label} {count(k)}</button>)}
        </div>
      )}
      {shown.length === 0 && <div className="fl-empty">{needle ? 'No door matches that name.' : tab === 'todo' ? 'No door is waiting to be cut.' : tab === 'cut' ? 'No door is cut and waiting.' : 'No door is complete yet.'}</div>}
      {shown.slice(0, 60).map(d => (
        <div key={d.c.id} className="fl-row" style={{ cursor: 'default' }}>
          <div className="fl-rowtop">
            <span className="fl-fam" style={{ minWidth: 0, overflowWrap: 'anywhere', fontSize: 15.5 }}>{d.name}</span>
            <span className={`fl-chip ${d.state === 'done' ? 'fl-c-good' : d.state === 'cut' ? 'fl-c-info' : 'fl-c-neutral'}`} style={{ flexShrink: 0 }}>
              {d.state === 'done' ? 'COMPLETE' : phaseLabel(d.c.current_phase).toUpperCase()}
            </span>
          </div>
          <div className="fl-spec" style={{ fontFamily: 'inherit', overflowWrap: 'anywhere' }}>
            {[d.co.cemetery_name, d.co.order_number, `door ${(d.c.sort_order ?? 0) + 1}`].filter(Boolean).join(' · ')}
          </div>
          {d.c.qc_issue && <div className="fl-spec" style={{ fontFamily: 'inherit', color: '#B3261E', overflowWrap: 'anywhere' }}>HELD: {d.c.qc_issue}</div>}
          {d.state !== 'done' && (
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              {d.state === 'todo' && <button type="button" className="fl-verb" style={{ flex: 1, height: 48 }} disabled={!!busy} onClick={() => move(d, DOOR_CUT_PHASE)}>Door cut</button>}
              <button type="button" className="fl-verb" style={{ flex: 1, height: 48, background: '#14775A', borderColor: '#14775A', color: '#fff' }} disabled={!!busy} onClick={() => move(d, DOOR_DONE_PHASE)}>
                {busy === d.c.id ? 'Saving…' : 'Complete'}
              </button>
            </div>
          )}
        </div>
      ))}
      {shown.length > 60 && <div className="fl-empty">Showing the first 60. Search a name to narrow it.</div>}
    </div>
  )
}
