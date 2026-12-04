// =============================================================================
// Cemetery rules + documents cards (CEM-RULES, 2026-12-04)
// =============================================================================
// Paul: "by typing in a location I can see what is allowed there — for Alpine
// certain sections are slants only ... I also have pdfs for many cemeteries and
// maps that I would want to scan and upload."
// Rendered inside CemeteriesTab's detail column (the .cmt-* classes come from
// there; this file adds .cmr-*). Rules read from a document arrive NOT
// CONFIRMED and stay tagged until the office confirms them.
// =============================================================================
import { useMemo, useRef, useState } from 'react'
import { getCurrentStaffName } from '../lib/stonebooksData'
import {
  STONE_TYPES, DOC_KINDS, docKindLabel, searchRules, docPageUrl, isImageDoc, isPdfDoc,
  addCemeteryRule, updateCemeteryRule, confirmCemeteryRule, deleteCemeteryRule,
  addCemeteryDocument, updateCemeteryDocument, deleteCemeteryDocument,
} from '../lib/cemeteryRules'

const staffName = async () => {
  const s = await Promise.resolve(getCurrentStaffName()).catch(() => null)
  return typeof s === 'string' ? s : null
}
const shortDate = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
const docTitle = (d) => d?.label || d?.file_name || 'Document'

// ── What is allowed here ────────────────────────────────────────────────────
export function CemeteryRulesCard({ cem, rules, docs, maps, say, onChanged }) {
  const [q, setQ] = useState('')
  const [pickedId, setPickedId] = useState(null)
  const [form, setForm] = useState(null)   // { rule } | { scope } | null
  const [busy, setBusy] = useState(false)

  const sections = useMemo(() => (rules || []).filter(r => r.scope !== 'general'), [rules])
  const general = useMemo(() => (rules || []).filter(r => r.scope === 'general'), [rules])
  const matches = useMemo(() => searchRules(sections, q), [sections, q])
  const sel = matches.find(r => r.id === pickedId) || matches[0] || null
  const docOf = (r) => (docs || []).find(d => d.id === r?.document_id) || null
  const mapOf = (r) => (maps || []).find(m => m.id === r?.map_id) || null

  const confirm = async (r) => {
    if (busy) return
    setBusy(true)
    const res = await confirmCemeteryRule(r.id, { by: await staffName() })
    setBusy(false)
    if (!res.ok) { say(res.error, true); return }
    say('Rule confirmed.')
    onChanged()
  }
  const remove = async (r) => {
    if (!window.confirm(`Delete the rule for "${r.section_name}"? This cannot be undone.`)) return
    const res = await deleteCemeteryRule(r.id)
    if (!res.ok) { say(res.error, true); return }
    say('Rule deleted.')
    onChanged()
  }
  const sourceLine = (r) => {
    const d = docOf(r)
    const parts = []
    if (d) parts.push(`${docTitle(d)}${r.source_page ? `, page ${r.source_page}` : ''}`)
    parts.push(r.confirmed_at ? `confirmed${r.confirmed_by ? ` by ${r.confirmed_by}` : ''}, ${shortDate(r.confirmed_at)}` : 'not confirmed yet')
    return parts.join(' · ')
  }

  return (
    <section className="cmt-card">
      <style>{CSS}</style>
      <div className="cmt-card-head">
        <h2 className="cmt-h2">What is allowed here</h2>
        <button type="button" className="cmt-btn cmt-btn-gold" onClick={() => setForm({ scope: 'section' })}>+ Add a rule</button>
      </div>

      <label className="cmt-field">
        <span>Type a section, block or lot</span>
        <input className="cmt-input cmr-search" placeholder="e.g. Section 12, Block 14A, Veterans, slant"
          value={q} onChange={e => { setQ(e.target.value); setPickedId(null) }} />
      </label>

      {rules === null && <div className="cmt-empty">Loading the rules…</div>}
      {rules !== null && sections.length === 0 && (
        <div className="cmr-none">No section rules on file for {cem.name} yet. Add one by hand, or upload the cemetery's rules sheet under Documents below and have it read in.</div>
      )}

      {sections.length > 0 && (
        <div className="cmr-chips">
          {sections.map(r => (
            <button key={r.id} type="button" className={`cmr-chip${sel?.id === r.id ? ' on' : ''}${r.confirmed_at ? '' : ' wait'}`}
              title={r.confirmed_at ? r.headline || '' : 'Not confirmed yet'}
              onClick={() => { setQ(''); setPickedId(r.id) }}>
              {r.section_name}
            </button>
          ))}
        </div>
      )}

      {sections.length > 0 && !sel && (
        <div className="cmr-none">No rule on file matches "{q.trim()}". Add one by hand, or check the rules sheet under Documents.</div>
      )}

      {sel && (
        <div className="cmr-result">
          <div className="cmr-result-head">
            <span className="cmr-result-name">{sel.section_name}</span>
            {sel.headline && <span className="cmr-headline">{sel.headline}</span>}
            {!sel.confirmed_at && <span className="cmr-wait">Not confirmed</span>}
          </div>
          <div className="cmr-result-body">
            <div className="cmr-col">
              <div className="cmr-lab cmr-lab-ok">Allowed</div>
              {(sel.allowed || []).length === 0 && <div className="cmr-line cmr-muted">Nothing written down.</div>}
              {(sel.allowed || []).map((a, i) => <div key={i} className="cmr-line">{a}</div>)}
              <div className="cmr-lab cmr-lab-no" style={{ marginTop: 14 }}>Not allowed</div>
              {(sel.not_allowed || []).length === 0 && <div className="cmr-line cmr-muted">Nothing written down.</div>}
              {(sel.not_allowed || []).map((a, i) => <div key={i} className="cmr-line cmr-line-no">{a}</div>)}
            </div>
            <div className="cmr-col cmr-col-facts">
              <div className="cmr-lab">Sizes and details</div>
              {(sel.facts || []).length === 0 && <div className="cmr-line cmr-muted">Nothing written down.</div>}
              {(sel.facts || []).map((f, i) => (
                <div key={i} className="cmr-fact"><span className="cmr-fact-k">{f.k}</span><span className="cmr-fact-v">{f.v}</span></div>
              ))}
              {sel.note && <div className="cmr-note">{sel.note}</div>}
              {(sel.aliases || []).length > 0 && <div className="cmr-note cmr-muted">Also written as: {sel.aliases.join(', ')}</div>}
            </div>
          </div>
          <div className="cmr-result-foot">
            <span className="cmr-source">Source: {sourceLine(sel)}</span>
            {docOf(sel) && <a href={docPageUrl(docOf(sel), sel.source_page)} target="_blank" rel="noreferrer">Open the page</a>}
            {mapOf(sel) && <a href={mapOf(sel).image_url} target="_blank" rel="noreferrer">Show on the map</a>}
            {!sel.confirmed_at && <button type="button" className="cmt-btn cmt-btn-gold" disabled={busy} onClick={() => confirm(sel)}>Confirm</button>}
            <button type="button" className="cmt-btn" onClick={() => setForm({ rule: sel })}>Edit rule</button>
            <button type="button" className="cmt-btn cmt-btn-danger-quiet" onClick={() => remove(sel)}>Delete</button>
          </div>
        </div>
      )}

      <div className="cmr-general-head">
        <span className="cmr-lab" style={{ margin: 0 }}>Applies to the whole cemetery</span>
        <button type="button" className="cmt-btn cmt-btn-quiet" onClick={() => setForm({ scope: 'general' })}>+ Add</button>
      </div>
      {general.length === 0 && <div className="cmr-line cmr-muted">Nothing yet — permit, work hours, what must be done before we set.</div>}
      {general.length > 0 && (
        <div className="cmr-general">
          {general.map(g => (
            <button key={g.id} type="button" className={`cmr-gen${g.confirmed_at ? '' : ' wait'}`} onClick={() => setForm({ rule: g })} title="Edit">
              <span className="cmr-gen-k">{g.section_name}{g.confirmed_at ? '' : ' · not confirmed'}</span>
              <span className="cmr-gen-v">{g.note || g.headline || '—'}</span>
            </button>
          ))}
        </div>
      )}

      {form && (
        <RuleForm cem={cem} rule={form.rule || null} scope={form.rule?.scope || form.scope} docs={docs || []} maps={maps || []} say={say}
          onClose={() => setForm(null)}
          onSaved={(r) => { setForm(null); if (r?.scope !== 'general') { setQ(''); setPickedId(r?.id || null) } onChanged() }}
          onDelete={form.rule ? async () => { await remove(form.rule); setForm(null) } : null} />
      )}
    </section>
  )
}

const FACT_SEED = ['Largest size', 'Base', 'Foundation', 'Colors']

function RuleForm({ cem, rule, scope, docs, maps, say, onClose, onSaved, onDelete }) {
  const general = scope === 'general'
  const [name, setName] = useState(rule?.section_name || '')
  const [aliases, setAliases] = useState((rule?.aliases || []).join(', '))
  const [headline, setHeadline] = useState(rule?.headline || '')
  const [allowed, setAllowed] = useState((rule?.allowed || []).join('\n'))
  const [notAllowed, setNotAllowed] = useState((rule?.not_allowed || []).join('\n'))
  const [okTypes, setOkTypes] = useState(() => new Set(rule?.allowed_types || []))
  const [noTypes, setNoTypes] = useState(() => new Set(rule?.banned_types || []))
  const [facts, setFacts] = useState(() => (rule?.facts?.length ? rule.facts.map(f => ({ k: f.k || '', v: f.v || '' })) : FACT_SEED.map(k => ({ k, v: '' }))))
  const [note, setNote] = useState(rule?.note || '')
  const [docId, setDocId] = useState(rule?.document_id || '')
  const [page, setPage] = useState(rule?.source_page ? String(rule.source_page) : '')
  const [mapId, setMapId] = useState(rule?.map_id || '')
  const [busy, setBusy] = useState(false)

  // Three states per type: allowed → not allowed → not said.
  const cycle = (code) => {
    const ok = new Set(okTypes), no = new Set(noTypes)
    if (ok.has(code)) { ok.delete(code); no.add(code) } else if (no.has(code)) no.delete(code); else ok.add(code)
    setOkTypes(ok); setNoTypes(no)
  }

  const save = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    const body = general
      ? { scope: 'general', section_name: name, note, document_id: docId, source_page: page }
      : {
        scope: 'section', section_name: name, aliases: aliases.split(','), headline,
        allowed, not_allowed: notAllowed, allowed_types: [...okTypes], banned_types: [...noTypes],
        facts: facts.filter(f => f.v.trim()), note, document_id: docId, source_page: page, map_id: mapId,
      }
    const res = rule ? await updateCemeteryRule(rule.id, body) : await addCemeteryRule(cem.id, body, { by: await staffName() })
    setBusy(false)
    if (!res.ok) { say(res.error, true); return }
    say(rule ? 'Rule saved.' : 'Rule added.')
    onSaved(res.rule)
  }

  return (
    <div className="cmt-viewer" style={{ cursor: 'default', alignItems: 'center' }} onClick={busy ? undefined : onClose}>
      <div className="cmt-card cmr-form" onClick={e => e.stopPropagation()}>
        <h2 className="cmt-h2" style={{ marginBottom: 12 }}>
          {rule ? 'Edit rule' : 'Add a rule'} · {general ? 'whole cemetery' : 'one section'} · {cem.name}
        </h2>
        {general ? (
          <>
            <label className="cmt-field cmr-gap"><span>What the rule is about</span>
              <input className="cmt-input" autoFocus placeholder="e.g. Work hours, Permit, Before we set" value={name} onChange={e => setName(e.target.value)} />
            </label>
            <label className="cmt-field cmr-gap"><span>The rule</span>
              <textarea className="cmt-input" rows={3} placeholder="e.g. Weekdays only, no setting on Saturdays" value={note} onChange={e => setNote(e.target.value)} />
            </label>
          </>
        ) : (
          <>
            <div className="cmr-two">
              <label className="cmt-field"><span>Section, block or lot</span>
                <input className="cmt-input" autoFocus placeholder="e.g. Section 12" value={name} onChange={e => setName(e.target.value)} />
              </label>
              <label className="cmt-field"><span>Also written as (commas)</span>
                <input className="cmt-input" placeholder="e.g. Sec 12A, Garden of Peace" value={aliases} onChange={e => setAliases(e.target.value)} />
              </label>
            </div>
            <label className="cmt-field cmr-gap"><span>The short answer</span>
              <input className="cmt-input" placeholder="e.g. SLANTS ONLY" value={headline} onChange={e => setHeadline(e.target.value)} />
            </label>
            <div className="cmt-field cmr-gap">
              <span>Stone types — click once for allowed, twice for not allowed, again to clear</span>
              <div className="cmr-chips" style={{ marginTop: 2 }}>
                {STONE_TYPES.map(t => (
                  <button key={t.code} type="button" onClick={() => cycle(t.code)}
                    className={`cmr-type${okTypes.has(t.code) ? ' ok' : noTypes.has(t.code) ? ' no' : ''}`}>
                    {t.label}{okTypes.has(t.code) ? ' · allowed' : noTypes.has(t.code) ? ' · not allowed' : ''}
                  </button>
                ))}
              </div>
            </div>
            <div className="cmr-two">
              <label className="cmt-field"><span>Allowed — one per line</span>
                <textarea className="cmt-input" rows={4} value={allowed} onChange={e => setAllowed(e.target.value)} />
              </label>
              <label className="cmt-field"><span>Not allowed — one per line</span>
                <textarea className="cmt-input" rows={4} value={notAllowed} onChange={e => setNotAllowed(e.target.value)} />
              </label>
            </div>
            <div className="cmt-field cmr-gap">
              <span>Sizes and details</span>
              {facts.map((f, i) => (
                <div key={i} className="cmr-factrow">
                  <input className="cmt-input" aria-label="Detail name" placeholder="Name" value={f.k} onChange={e => setFacts(a => a.map((x, j) => j === i ? { ...x, k: e.target.value } : x))} />
                  <input className="cmt-input" aria-label="Detail" placeholder="e.g. 2-0 x 0-10 x 1-4" value={f.v} onChange={e => setFacts(a => a.map((x, j) => j === i ? { ...x, v: e.target.value } : x))} />
                </div>
              ))}
              <button type="button" className="cmt-btn cmt-btn-quiet" style={{ alignSelf: 'flex-start' }} onClick={() => setFacts(a => [...a, { k: '', v: '' }])}>+ Another detail</button>
            </div>
            <label className="cmt-field cmr-gap"><span>Notes</span>
              <textarea className="cmt-input" rows={2} value={note} onChange={e => setNote(e.target.value)} />
            </label>
          </>
        )}
        <div className="cmr-two">
          <label className="cmt-field"><span>Where it is written</span>
            <select className="cmt-input" value={docId} onChange={e => setDocId(e.target.value)}>
              <option value="">— no document —</option>
              {docs.map(d => <option key={d.id} value={d.id}>{docTitle(d)}</option>)}
            </select>
          </label>
          <label className="cmt-field"><span>Page</span>
            <input className="cmt-input" inputMode="numeric" placeholder="e.g. 3" value={page} onChange={e => setPage(e.target.value)} />
          </label>
        </div>
        {!general && maps.length > 0 && (
          <label className="cmt-field cmr-gap"><span>Map page that shows it</span>
            <select className="cmt-input" value={mapId} onChange={e => setMapId(e.target.value)}>
              <option value="">— none —</option>
              {maps.map(m => <option key={m.id} value={m.id}>{m.label || 'Map page'}</option>)}
            </select>
          </label>
        )}
        <div className="cmr-form-foot">
          {onDelete && <button type="button" className="cmt-btn cmt-btn-danger-quiet" disabled={busy} onClick={onDelete}>Delete</button>}
          <span style={{ flex: 1 }} />
          <button type="button" className="cmt-btn cmt-btn-quiet" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="cmt-btn cmt-btn-gold" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save rule'}</button>
        </div>
      </div>
    </div>
  )
}

// ── Documents ───────────────────────────────────────────────────────────────
export function CemeteryDocumentsCard({ cem, docs, rules, say, onChanged }) {
  const [kind, setKind] = useState('rules')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(null)
  const [labels, setLabels] = useState({})
  const fileRef = useRef(null)

  const ruleCount = useMemo(() => {
    const m = new Map()
    for (const r of (rules || [])) if (r.document_id) m.set(r.document_id, (m.get(r.document_id) || 0) + 1)
    return m
  }, [rules])

  const onFiles = async (files) => {
    if (!files?.length) return
    setBusy(true)
    const by = await staffName()
    let done = 0
    for (const file of files) {
      setProgress(`${done + 1} / ${files.length}`)
      const label = String(file.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
      const r = await addCemeteryDocument(cem.id, file, { kind, label, by })
      if (!r.ok) say(`${file.name}: ${r.error}`, true); else done++
    }
    setProgress(null); setBusy(false)
    if (done) say(`${done} document${done === 1 ? '' : 's'} uploaded.`)
    onChanged()
  }
  const saveLabel = async (d) => {
    const v = labels[d.id]
    if (v === undefined || v === (d.label || '')) return
    const r = await updateCemeteryDocument(d.id, { label: v })
    if (!r.ok) { say(r.error, true); return }
    onChanged()
  }
  const setDocKind = async (d, k) => {
    const r = await updateCemeteryDocument(d.id, { kind: k })
    if (!r.ok) { say(r.error, true); return }
    onChanged()
  }
  const remove = async (d) => {
    const n = ruleCount.get(d.id) || 0
    if (!window.confirm(`Delete "${docTitle(d)}"?${n ? ` ${n} rule${n === 1 ? '' : 's'} read from it stay, without the link to the page.` : ''} The file is removed for everyone.`)) return
    const r = await deleteCemeteryDocument(d)
    if (!r.ok) { say(r.error, true); return }
    onChanged()
  }

  return (
    <section className="cmt-card">
      <div className="cmt-card-head" style={{ flexWrap: 'wrap' }}>
        <h2 className="cmt-h2">Documents {docs ? `(${docs.length})` : ''}</h2>
        <div className="cmt-inline" style={{ flexWrap: 'wrap' }}>
          <select className="cmt-input" style={{ width: 'auto' }} aria-label="Kind of document" value={kind} onChange={e => setKind(e.target.value)}>
            {DOC_KINDS.map(k => <option key={k.code} value={k.code}>{k.label}</option>)}
          </select>
          <button type="button" className="cmt-btn cmt-btn-gold" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? `Uploading ${progress || '…'}` : '+ Upload PDFs or pictures'}
          </button>
          <input ref={fileRef} type="file" accept="application/pdf,image/*" multiple style={{ display: 'none' }}
            onChange={e => { onFiles([...e.target.files]); e.target.value = '' }} />
        </div>
      </div>
      <div className="cmt-hint">Rules sheets, price lists and blank forms — scans and phone pictures are fine. Map pictures go under Map pages below, where the grave pins live.</div>
      {docs === null && <div className="cmt-empty">Loading…</div>}
      {docs && docs.length === 0 && <div className="cmt-empty">No documents yet.</div>}
      {docs && docs.length > 0 && (
        <div className="cmt-mapsgrid">
          {docs.map(d => (
            <div key={d.id} className="cmt-mapcard">
              <a className="cmr-docthumb" href={d.file_url} target="_blank" rel="noreferrer" title="Open">
                {isImageDoc(d) ? <img src={d.file_url} alt={docTitle(d)} loading="lazy" /> : <span>{isPdfDoc(d) ? 'PDF' : 'FILE'}</span>}
              </a>
              <input className="cmt-input cmt-maplabel" aria-label="Document name" value={labels[d.id] ?? (d.label || d.file_name || '')}
                onChange={e => setLabels(p => ({ ...p, [d.id]: e.target.value }))}
                onBlur={() => saveLabel(d)} onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }} />
              <select className="cmt-input cmt-maplabel" aria-label="Kind" value={d.kind} onChange={e => setDocKind(d, e.target.value)}>
                {DOC_KINDS.map(k => <option key={k.code} value={k.code}>{k.label}</option>)}
              </select>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span className="cmt-pincount">{ruleCount.get(d.id) ? `${ruleCount.get(d.id)} rule${ruleCount.get(d.id) === 1 ? '' : 's'} from it` : docKindLabel(d.kind)}</span>
                <button type="button" className="cmt-mapdel" onClick={() => remove(d)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

const CSS = `
  .cmr-search { font-size: 16px; padding: 12px 14px; border: 1.5px solid #9A7209; background: #fffdf7; }
  .cmr-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .cmr-chip { font: inherit; font-size: 12.5px; font-weight: 600; padding: 7px 12px; border-radius: 999px; border: 0.5px solid #d8d2c4; background: #fff; color: #3d3a30; cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cmr-chip:hover { border-color: #9A7209; }
  .cmr-chip.on { background: #1e2d3d; border-color: #1e2d3d; color: #fff; }
  .cmr-chip.wait { border-style: dashed; border-width: 1px; }
  .cmr-none { margin-top: 12px; padding: 14px 16px; border: 1px dashed #c9c2b0; border-radius: 10px; font-size: 13.5px; color: #55503f; overflow-wrap: anywhere; }
  .cmr-result { margin-top: 14px; border: 0.5px solid #e6e2d8; border-radius: 10px; overflow: hidden; }
  .cmr-result-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 16px; background: #1e2d3d; color: #fff; }
  .cmr-result-name { flex: 1 1 200px; min-width: 0; font-size: 17px; font-weight: 700; overflow-wrap: anywhere; }
  .cmr-headline { font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; padding: 5px 11px; border-radius: 999px; background: #f4d98a; color: #3d2f00; max-width: 100%; overflow-wrap: anywhere; }
  .cmr-wait { font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; padding: 4px 9px; border-radius: 5px; background: #fdf1f0; color: #8f1d17; white-space: nowrap; }
  .cmr-result-body { display: flex; flex-wrap: wrap; }
  .cmr-col { flex: 1 1 260px; min-width: 0; padding: 14px 16px; box-sizing: border-box; }
  .cmr-col-facts { background: #faf8f4; }
  .cmr-lab { font-size: 11px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; color: #6b6558; margin-bottom: 6px; }
  .cmr-lab-ok { color: #1f6b3d; }
  .cmr-lab-no { color: #a3231c; }
  .cmr-line { font-size: 14px; font-weight: 600; color: #1e2d3d; padding: 5px 0; border-bottom: 0.5px solid #f1efeb; overflow-wrap: anywhere; }
  .cmr-line-no { color: #a3231c; }
  .cmr-muted { color: #8a8472; font-weight: 400; font-size: 13px; }
  .cmr-fact { display: flex; gap: 10px; padding: 5px 0; border-bottom: 0.5px solid #ece8de; font-size: 13.5px; }
  .cmr-fact-k { flex: 0 0 110px; color: #6b6558; overflow-wrap: anywhere; }
  .cmr-fact-v { flex: 1; min-width: 0; font-weight: 600; color: #1e2d3d; overflow-wrap: anywhere; }
  .cmr-note { font-size: 12.5px; color: #55503f; margin-top: 10px; overflow-wrap: anywhere; white-space: pre-line; }
  .cmr-result-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 10px 16px; border-top: 0.5px solid #e6e2d8; font-size: 12.5px; color: #55503f; }
  .cmr-result-foot a { color: #9A7209; font-weight: 700; white-space: nowrap; }
  .cmr-source { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; }
  .cmr-general-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 16px 0 6px; }
  .cmr-general { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; }
  .cmr-gen { font: inherit; text-align: left; display: flex; flex-direction: column; gap: 2px; min-width: 0; border: 0.5px solid #e6e2d8; border-radius: 9px; padding: 10px 12px; background: #fff; cursor: pointer; }
  .cmr-gen:hover { border-color: #9A7209; }
  .cmr-gen.wait { border-style: dashed; border-width: 1px; }
  .cmr-gen-k { font-size: 11.5px; color: #6b6558; overflow-wrap: anywhere; }
  .cmr-gen-v { font-size: 13.5px; font-weight: 600; color: #1e2d3d; overflow-wrap: anywhere; white-space: pre-line; }
  .cmr-form { max-width: 720px; width: 100%; max-height: 90vh; overflow-y: auto; cursor: default; box-sizing: border-box; }
  .cmr-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-bottom: 10px; }
  .cmr-gap { margin-bottom: 10px; }
  .cmr-factrow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 8px; }
  .cmr-type { font: inherit; font-size: 12.5px; font-weight: 600; padding: 7px 11px; border-radius: 7px; border: 0.5px solid #d8d2c4; background: #fff; color: #3d3a30; cursor: pointer; white-space: nowrap; }
  .cmr-type.ok { background: #e6f4ec; border-color: #bfe0cb; color: #17532f; }
  .cmr-type.no { background: #fdf1f0; border-color: #dda9a4; color: #8f1d17; }
  .cmr-form-foot { display: flex; align-items: center; gap: 8px; margin-top: 14px; }
  .cmr-docthumb { display: flex; align-items: center; justify-content: center; height: 110px; border-radius: 7px; background: #fff; border: 0.5px solid #ece8de; overflow: hidden; text-decoration: none; color: #6b6558; font-family: ui-monospace, monospace; font-size: 13px; font-weight: 700; }
  .cmr-docthumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .cmr-check { justify-self: start; max-width: 100%; font-size: 10.5px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; padding: 3px 8px; border-radius: 5px; border: 1px solid #e2dcce; background: #f1efeb; color: #4a4636; overflow-wrap: anywhere; }
  .cmr-check-ok { background: #e6f4ec; color: #17532f; border-color: #bfe0cb; }
  .cmr-check-bad { background: #fdf1f0; color: #8f1d17; border-color: #dda9a4; }
`
