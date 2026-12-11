// =============================================================================
// PRAckInbox — vendor acknowledgements from the inbox, on Procurement › Stone
// =============================================================================
// Paul 2026-12-04: "Peerless sends me this email called acks. I want a way
// where it analyzes the attachments and confirms that the orders are
// acknowledged, or a way that I can confirm myself. Should we have a drop box
// and I could upload it, but it should be able to pull them from the email."
//
// The panel finds the supplier's "Acks" emails, reads each PDF (one per
// family), lines it up with the open PR lines and shows PR vs ack side by
// side. The read is a proposal: a person presses Confirm. When every line of a
// PR is confirmed the PR reads ACK. `preload` = smoke mounts only.
// =============================================================================
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { getCurrentStaffName } from '../lib/stonebooksData'
import {
  listOpenPRLines, listAckEmails, listPrAcks, readAckFromEmail, readAckFromUpload, rereadAck,
  matchAck, ackCoverage, confirmPrAck, verifyAckWithoutPr, dismissPrAck, reopenPrAck, ackWindowStart, sameFamily,
} from '../lib/prAcks'
import PRAckEmailModal from './PRAckEmailModal'

const shortDay = (v) => { if (!v) return ''; const d = new Date(String(v).length <= 10 ? `${v}T12:00:00` : v); return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
const specOf = (it) => it.spec_text || it.specs || ''
const lineWords = (it) => [it.item_type, it.size, it.color, specOf(it)].filter(Boolean).join(' · ')
const repliedWords = (a) => a?.replied_at ? `${a.replied_kind === 'changes' ? 'CHANGE REQUESTED' : 'CONFIRMATION SENT'} ${shortDay(a.replied_at).toUpperCase()}` : ''
const ackWords = (a) => a ? ([a.item_type, a.size, a.color, a.finish].filter(Boolean).join(' · ') || a.description || '') : ''

export default function PRAckInbox({ onChanged = null, onCoverage = null, preload = null, standalone = false }) {
  const [nowMs] = useState(() => Date.now())
  const [state, setState] = useState(preload ? { ...preload, loading: false } : { loading: true, prs: [], lines: [], acks: [], files: [], emails: 0 })
  const [err, setErr] = useState(null)
  const [note, setNote] = useState(null)
  const [reading, setReading] = useState(null)        // { done, total }
  const [busy, setBusy] = useState(null)
  const [open, setOpen] = useState(true)
  const [showDone, setShowDone] = useState(false)
  const [mail, setMail] = useState(null)               // 'confirm' | 'changes' while the vendor email window is open
  const [pick, setPick] = useState({})                 // ackId → family key picked by hand
  const stopRef = useRef(false)

  const load = useCallback(async () => {
    const pl = await listOpenPRLines()
    const since = ackWindowStart(pl.prs, Date.now())
    const [em, ak] = await Promise.all([listAckEmails({ since }), listPrAcks({})])
    const firstErr = [pl, em, ak].find(r => !r.ok)
    return { loading: false, prs: pl.prs || [], lines: pl.lines || [], acks: ak.rows || [], files: em.files || [], emails: em.emails || 0, sinceNote: em.note || null, error: firstErr ? firstErr.error : null }
  }, [])
  useEffect(() => {
    if (preload) return
    let alive = true
    load().then(s => { if (alive) { setState(s); if (s.error) setErr(`Could not load the acknowledgements: ${s.error}`) } })
    return () => { alive = false }
  }, [load, preload])
  const refresh = async () => { if (preload) return; const s = await load(); setState(s); if (s.error) setErr(`Could not load the acknowledgements: ${s.error}`) }

  const { prs, lines, acks, files } = state
  const cov = useMemo(() => ackCoverage(acks), [acks])
  const taken = useMemo(() => new Set([...cov.values()].flatMap(s => [...s])), [cov])
  // PDFs in the emails that have no row yet.
  const unread = useMemo(() => {
    const have = new Set(acks.filter(a => a.message_id).map(a => `${a.message_id}|${a.att_idx}`))
    return files.filter(f => !have.has(`${f.messageId}|${f.idx}`))
  }, [files, acks])
  const fresh = acks.filter(a => a.status === 'new')
  const done = acks.filter(a => a.status !== 'new')

  // Tell the PR table how many lines of each open PR are confirmed.
  useEffect(() => {
    if (!onCoverage) return
    const m = {}
    for (const p of prs) {
      const total = lines.filter(l => l.bulk_order_id === p.id).length
      m[p.id] = { total, confirmed: cov.get(p.id)?.size || 0 }
    }
    onCoverage(m)
  }, [prs, lines, cov, onCoverage])

  // Families on open PRs with a line no ack covers yet (the by-hand picker).
  const openFamilies = useMemo(() => {
    const m = new Map()
    for (const l of lines) {
      if (taken.has(l.id) || !l.family_name) continue
      const k = `${l.bulk_order_id}|${l.family_name.toLowerCase().trim()}`
      if (!m.has(k)) m.set(k, { key: k, pr: l.pr, family: l.family_name, lines: [] })
      m.get(k).lines.push(l)
    }
    return [...m.values()].sort((a, b) => a.family.localeCompare(b.family))
  }, [lines, taken])

  const readNew = async () => {
    if (reading || !unread.length) return
    stopRef.current = false
    setErr(null); setNote(null); setReading({ done: 0, total: unread.length })
    let failed = 0, lastErr = null
    for (let i = 0; i < unread.length; i++) {
      if (stopRef.current) break
      const r = await readAckFromEmail(unread[i])
      if (!r.ok || !r.readOk) { failed++; lastErr = r.error || r.readError }
      if (r.ok && r.row) setState(s => ({ ...s, acks: [r.row, ...s.acks.filter(a => a.id !== r.row.id)] }))
      setReading({ done: i + 1, total: unread.length })
    }
    setReading(null)
    if (failed) setErr(`${failed} file${failed === 1 ? '' : 's'} could not be read${lastErr ? ` (${lastErr})` : ''}. ${failed === 1 ? 'It is' : 'They are'} listed below with the PDF so you can check by eye, or press Read again.`)
    else setNote('Read. Check each one below and confirm.')
    refresh()
  }
  const upload = async (fileList) => {
    const list = [...(fileList || [])]
    if (!list.length || reading) return
    setErr(null); setNote(null); setReading({ done: 0, total: list.length })
    let lastErr = null
    for (let i = 0; i < list.length; i++) {
      const r = await readAckFromUpload(list[i], { supplier: prs[0]?.supplier_name || null })
      if (!r.ok || !r.readOk) lastErr = r.error || r.readError
      setReading({ done: i + 1, total: list.length })
    }
    setReading(null)
    if (lastErr) setErr(`Could not read a file: ${lastErr}`)
    refresh()
  }

  const matchOf = (a) => {
    const byHand = pick[a.id] ? openFamilies.find(f => f.key === pick[a.id]) : null
    if (byHand) return matchAck({ ...a, family_name: byHand.family }, lines.filter(l => l.bulk_order_id === byHand.pr?.id), taken)
    return matchAck(a, lines, taken)
  }
  const confirm = async (a, m) => {
    if (busy || !m.pr) return
    const flagged = m.rows.filter(r => r.flags.length)
    if ((flagged.length || m.extra.length) && !window.confirm(`This acknowledgement does not line up exactly:\n\n${[...flagged.map(r => `${r.line.item_type || 'Line'}: ${r.flags.join(', ')}`), ...m.extra.map(x => `On the ack, not on the PR: ${ackWords(x)}`)].join('\n')}\n\nConfirm it anyway? The differences are saved with the confirmation.`)) return
    setBusy(a.id); setErr(null); setNote(null)
    const by = await getCurrentStaffName().catch(() => null)
    const differences = [...flagged.map(r => `${r.line.item_type || 'line'} ${r.line.size || ''}: ${r.flags.join(', ')}`), ...m.extra.map(x => `extra on ack: ${ackWords(x)}`)].join(' | ') || null
    // Lines the ack does not show are not confirmed by it.
    const itemIds = m.rows.filter(r => r.ackLine).map(r => r.line.id)
    const r = await confirmPrAck(a, { bulkOrderId: m.pr.id, itemIds, differences, by })
    setBusy(null)
    if (!r.ok) { setErr(`Could not confirm: ${r.error}`); return }
    setNote(r.prDone ? `${m.pr.po_number}: every line is acknowledged. The PR reads ACK.` : `${a.family_name || 'Acknowledgement'} confirmed on ${m.pr.po_number}.`)
    if (preload) { setState(s => ({ ...s, acks: s.acks.map(x => x.id === a.id ? { ...x, status: 'confirmed', bulk_order_id: m.pr.id, item_ids: itemIds, confirmed_by: by, confirmed_at: new Date().toISOString() } : x) })); return }
    await refresh(); onChanged?.()
  }
  const confirmAllClean = async (list) => {
    if (busy || !list.length) return
    if (!window.confirm(`Confirm ${list.length} acknowledgement${list.length === 1 ? '' : 's'} that line up exactly with the PR (same piece, size, color and quantity)?`)) return
    setBusy('all'); setErr(null); setNote(null)
    const by = await getCurrentStaffName().catch(() => null)
    let n = 0
    for (const { a, m } of list) {
      const r = await confirmPrAck(a, { bulkOrderId: m.pr.id, itemIds: m.rows.map(x => x.line.id), by })
      if (!r.ok) { setErr(`Could not confirm ${a.family_name || 'one'}: ${r.error}`); break }
      n++
    }
    setBusy(null)
    setNote(`${n} confirmed.`)
    await refresh(); onChanged?.()
  }
  const dismiss = async (a) => {
    if (busy) return
    setBusy(a.id); setErr(null)
    const by = await getCurrentStaffName().catch(() => null)
    const r = await dismissPrAck(a.id, { by })
    setBusy(null)
    if (!r.ok) { setErr(`Could not save: ${r.error}`); return }
    if (preload) { setState(s => ({ ...s, acks: s.acks.map(x => x.id === a.id ? { ...x, status: 'dismissed' } : x) })); return }
    refresh()
  }
  const verifyNoPr = async (a) => {
    if (busy) return
    if (!window.confirm('Mark this acknowledgement verified? Use this when you have read the page and it is what you ordered, and there is no PR in Stonebooks for it.')) return
    setBusy(a.id); setErr(null); setNote(null)
    const by = await getCurrentStaffName().catch(() => null)
    const r = await verifyAckWithoutPr(a.id, { by })
    setBusy(null)
    if (!r.ok) { setErr(`Could not save: ${r.error}`); return }
    setNote(`${a.supplier || 'Acknowledgement'} ${a.ack_number || ''} verified.`)
    if (preload) { setState(s => ({ ...s, acks: s.acks.map(x => x.id === a.id ? { ...x, status: 'confirmed', bulk_order_id: null, confirmed_by: by, confirmed_at: new Date().toISOString() } : x) })); return }
    await refresh(); onChanged?.()
  }
  const reopen = async (a) => {
    if (busy) return
    setBusy(a.id); setErr(null)
    const r = await reopenPrAck(a.id)
    setBusy(null)
    if (!r.ok) { setErr(`Could not reopen: ${r.error}`); return }
    if (preload) { setState(s => ({ ...s, acks: s.acks.map(x => x.id === a.id ? { ...x, status: 'new', bulk_order_id: null, item_ids: [] } : x) })); return }
    await refresh(); onChanged?.()
  }
  const reread = async (a) => {
    if (busy) return
    setBusy(a.id); setErr(null)
    const r = await rereadAck(a)
    setBusy(null)
    if (!r.ok) { setErr(`Could not read it: ${r.error}`); return }
    refresh()
  }

  const matched = fresh.map(a => ({ a, m: matchOf(a) }))
  const clean = matched.filter(x => x.m.clean && !x.a.read_error)
  // Families on open PRs that no ack (read or confirmed) speaks for yet.
  const waiting = openFamilies.filter(f => !fresh.some(a => sameFamily(a.family_name, f.family)))
  const prLabel = (id) => prs.find(p => p.id === id)?.po_number || 'a PR'

  // What the vendor email window can speak about: read acks lined up with a PR
  // (differences from the match) and confirmed ones (differences as saved).
  const qtyOf = (x) => Math.max(1, Number(x?.qty ?? x?.quantity) || 1)
  const mailItems = [
    ...matched.filter(x => x.m.pr && !x.a.read_error).map(({ a, m }) => ({
      ack: a, prNumber: m.pr.po_number,
      diffLines: [
        ...m.rows.filter(r => r.flags.length).map(r => `Our PR: ${qtyOf(r.line)} x ${lineWords(r.line)}. Your acknowledgement: ${r.ackLine ? `${qtyOf(r.ackLine)} x ${ackWords(r.ackLine)}` : 'not listed'}. (${r.flags.join(', ')})`),
        ...m.extra.map(x => `On your acknowledgement but not on our PR: ${qtyOf(x)} x ${ackWords(x)}`),
      ],
    })),
    ...done.filter(a => a.status === 'confirmed' && a.bulk_order_id).map(a => ({ ack: a, prNumber: prLabel(a.bulk_order_id), diffLines: a.differences ? String(a.differences).split(' | ').filter(Boolean) : [] })),
  ]
  const mailOpenCount = mailItems.filter(it => !it.ack.replied_at).length
  const mailStart = mailItems.some(it => !it.ack.replied_at && it.ack.status === 'confirmed' && !it.diffLines.length) ? 'confirm' : 'changes'

  if (state.loading) return <div className="pai"><style>{CSS}</style><div className="pai-head"><span className="pai-title">Vendor acknowledgements</span><span className="pai-sub">Checking the inbox…</span></div></div>
  if (!prs.length && !fresh.length && !unread.length && !standalone) return null

  return (
    <div className="pai">
      <style>{CSS}</style>
      <div className="pai-head">
        <button type="button" className="pai-title pai-toggle" onClick={() => setOpen(v => !v)}>Vendor acknowledgements {open ? '▾' : '▸'}</button>
        <span className="pai-counts">
          {unread.length > 0 && <span className="pai-chip pai-chip-new">{unread.length} NEW IN EMAIL</span>}
          {fresh.length > 0 && <span className="pai-chip pai-chip-check">{fresh.length} TO CHECK</span>}
          {waiting.length > 0 && <span className="pai-chip pai-chip-wait">{waiting.length} FAMIL{waiting.length === 1 ? 'Y' : 'IES'} NOT ACKNOWLEDGED</span>}
          {unread.length === 0 && fresh.length === 0 && waiting.length === 0 && <span className="pai-chip pai-chip-ok">ALL OPEN LINES ACKNOWLEDGED</span>}
        </span>
        <span className="pai-btns">
          {unread.length > 0 && (
            <button type="button" className="pai-btn go" disabled={!!reading} onClick={readNew}>
              {reading ? `Reading ${reading.done} of ${reading.total}…` : `Read ${unread.length} new PDF${unread.length === 1 ? '' : 's'}`}
            </button>
          )}
          {reading && <button type="button" className="pai-btn" onClick={() => { stopRef.current = true }}>Stop</button>}
          <label className={`pai-btn${reading ? ' dis' : ''}`}>
            Upload an ack
            <input type="file" accept=".pdf,image/*" multiple hidden disabled={!!reading} onChange={e => { upload(e.target.files); e.target.value = '' }} />
          </label>
          <button type="button" className="pai-btn" disabled={!!reading} onClick={refresh}>Check email</button>
          {mailOpenCount > 0 && <button type="button" className="pai-btn dark" onClick={() => setMail(mailStart)}>Email the vendor</button>}
        </span>
      </div>

      {open && (
        <>
          <div className="pai-sub">
            Emails from your suppliers with a subject starting &ldquo;Acks&rdquo;, or saying acknowledgement or order confirmation, are picked up here ({state.emails} in range, back to the oldest open PR). Each PDF is read and lined up with the PR line for that family. A stock order with no PR shows what the page says so you can verify it. Nothing is confirmed until you press Confirm.
            {state.sinceNote ? ` ${state.sinceNote}` : ''}
          </div>
          {err && <div className="pai-err">{err}</div>}
          {note && <div className="pai-note">{note}</div>}

          {clean.length > 1 && (
            <div className="pai-bulk">
              <span>{clean.length} acknowledgements line up exactly with their PR lines.</span>
              <button type="button" className="pai-btn go" disabled={!!busy} onClick={() => confirmAllClean(clean)}>{busy === 'all' ? 'Saving…' : `Confirm the ${clean.length} that match`}</button>
            </div>
          )}

          {matched.map(({ a, m }) => (
            <div key={a.id} className={`pai-card${a.read_error ? ' bad' : m.pr ? (m.clean ? ' ok' : ' warn') : ' none'}`}>
              <div className="pai-card-head">
                <span className="pai-fam">{a.family_name || (a.read?.lines?.length ? 'Stock order, no family name' : 'No family name read')}</span>
                <span className="pai-meta">
                  {a.ack_number ? `Ack ${a.ack_number}` : 'No ack number'}
                  {a.ack_date ? ` · ${shortDay(a.ack_date)}` : ''}
                  {a.supplier ? ` · ${a.supplier}` : ''}
                  {a.source === 'upload' ? ' · uploaded' : a.email_at ? ` · email ${shortDay(a.email_at)}` : ''}
                </span>
                {a.replied_at && <span className="pai-tag sent">{repliedWords(a)}</span>}
                {a.file_url && <a className="pai-pdf" href={a.file_url} target="_blank" rel="noreferrer">Open the PDF{a.file_name ? ` (${a.file_name})` : ''}</a>}
              </div>
              {a.read_error && <div className="pai-flagline">Could not read this file: {a.read_error}. Open the PDF and confirm by eye, or read it again.</div>}
              {a.read?.notes && <div className="pai-vnote">On the ack: {a.read.notes}</div>}

              {m.pr ? (
                <>
                  <div className="pai-match">
                    <span className={`pai-tag ${m.clean ? 'ok' : 'warn'}`}>{m.clean ? 'MATCHES' : 'CHECK'}</span>
                    <span className="pai-mono">{m.pr.po_number}</span>
                    <span className="pai-meta">{m.pr.supplier_name}{m.candidates.length > 1 ? ` · this family is on ${m.candidates.length} open PRs, the best fit is shown` : ''}</span>
                  </div>
                  <div className="pai-grid">
                    <div className="pai-gh">Your PR says</div><div className="pai-gh">The ack says</div><div className="pai-gh" />
                    {m.rows.map(r => (
                      <FragmentRow key={r.line.id} left={`${Math.max(1, Number(r.line.quantity) || 1)} × ${lineWords(r.line)}`} right={r.ackLine ? `${Math.max(1, Number(r.ackLine.qty) || 1)} × ${ackWords(r.ackLine)}` : ''} sub={r.ackLine?.description && r.ackLine.description !== ackWords(r.ackLine) ? r.ackLine.description : ''} flags={r.flags} />
                    ))}
                    {m.extra.map((x, i) => (
                      <FragmentRow key={`x${i}`} left="" right={`${Math.max(1, Number(x.qty) || 1)} × ${ackWords(x)}`} sub={x.description && x.description !== ackWords(x) ? x.description : ''} flags={['ON THE ACK, NOT ON THE PR']} />
                    ))}
                  </div>
                </>
              ) : (
                <div className="pai-nomatch">
                  {(a.read?.lines || []).length > 0 && (
                    <div className="pai-grid" style={{ gridTemplateColumns: 'minmax(0,1fr) max-content', marginBottom: 8 }}>
                      <div className="pai-gh">The ack says</div><div className="pai-gh">Price</div>
                      {a.read.lines.map((x, i) => (
                        <div key={i} style={{ display: 'contents' }}>
                          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{Math.max(1, Number(x.qty) || 1)} × {x.description || ackWords(x)}</div>
                          <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{x.price || ''}</div>
                        </div>
                      ))}
                      {a.read.total && <><div style={{ fontWeight: 700 }}>Total on the page</div><div style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{a.read.total}</div></>}
                    </div>
                  )}
                  {a.family_name ? <>No open PR line carries the family &ldquo;{a.family_name}&rdquo;.</> : 'No family name on this page and no PR in Stonebooks to line it up with.'}
                  {openFamilies.length > 0 && (
                    <select className="pai-select" value={pick[a.id] || ''} onChange={e => setPick(p => ({ ...p, [a.id]: e.target.value }))}>
                      <option value="">Pick the PR line it belongs to…</option>
                      {openFamilies.map(f => <option key={f.key} value={f.key}>{f.family} · {f.pr?.po_number} · {f.lines.map(l => l.item_type).filter(Boolean).join(' + ')}</option>)}
                    </select>
                  )}
                </div>
              )}

              <div className="pai-acts">
                {pick[a.id] && <button type="button" className="pai-btn" onClick={() => setPick(p => { const n = { ...p }; delete n[a.id]; return n })}>Undo the pick</button>}
                {a.file_url && <button type="button" className="pai-btn" disabled={!!busy || !!reading} onClick={() => reread(a)}>Read again</button>}
                <button type="button" className="pai-btn" disabled={!!busy} onClick={() => dismiss(a)}>Not for a PR here</button>
                {!m.pr && !a.read_error && <button type="button" className="pai-btn" disabled={!!busy} onClick={() => verifyNoPr(a)}>Verified, no PR</button>}
                <button type="button" className="pai-btn go" disabled={!!busy || !m.pr} onClick={() => confirm(a, m)}>{busy === a.id ? 'Saving…' : m.pr ? (m.clean ? 'Confirm' : 'Confirm with differences') : 'Pick a PR line first'}</button>
              </div>
            </div>
          ))}

          {waiting.length > 0 && (
            <div className="pai-waitbox">
              <div className="pai-wait-title">On an open PR, no acknowledgement yet</div>
              <div className="pai-wait-list">
                {waiting.map(f => (
                  <span key={f.key} className="pai-wait">{f.family} <small>{f.pr?.po_number} · {f.lines.map(l => l.item_type).filter(Boolean).join(' + ')}</small></span>
                ))}
              </div>
            </div>
          )}

          {done.length > 0 && (
            <div className="pai-done">
              <button type="button" className="pai-more" onClick={() => setShowDone(v => !v)}>{showDone ? 'Hide' : 'Show'} {done.length} already handled</button>
              {showDone && done.slice(0, 80).map(a => (
                <div key={a.id} className="pai-drow">
                  <span className={`pai-tag ${a.status === 'confirmed' ? 'ok' : 'off'}`}>{a.status === 'confirmed' ? (a.bulk_order_id ? 'CONFIRMED' : 'VERIFIED, NO PR') : 'NOT FOR A PR'}</span>
                  <span className="pai-dfam">{a.family_name || a.file_name || 'Acknowledgement'}<small>{[a.ack_number ? `Ack ${a.ack_number}` : null, a.status === 'confirmed' && a.bulk_order_id ? prLabel(a.bulk_order_id) : null, a.supplier && !a.bulk_order_id ? a.supplier : null, a.confirmed_by, shortDay(a.confirmed_at), a.differences ? `differences: ${a.differences}` : null, a.replied_at ? `${repliedWords(a).toLowerCase()} to ${a.replied_to || 'the vendor'}` : (a.status === 'confirmed' ? 'vendor not emailed yet' : null)].filter(Boolean).join(' · ')}</small></span>
                  {a.file_url && <a className="pai-pdf" href={a.file_url} target="_blank" rel="noreferrer">PDF</a>}
                  <button type="button" className="pai-btn" disabled={!!busy} onClick={() => reopen(a)}>Reopen</button>
                </div>
              ))}
            </div>
          )}
          {mail && (
            <PRAckEmailModal
              items={mailItems}
              supplierName={prs[0]?.supplier_name || mailItems[0]?.ack.supplier || null}
              startKind={mail}
              onClose={() => setMail(null)}
              onSent={(r) => {
                setMail(null)
                if (r.stampError) setErr(`The email went out, but the sent stamp did not save: ${r.stampError}`)
                else setNote(`${r.kind === 'changes' ? 'Change request' : 'Confirmation'} sent to ${r.to} for ${r.count} acknowledgement${r.count === 1 ? '' : 's'}.`)
                refresh()
              }}
            />
          )}
          <div className="pai-foot" title={new Date(nowMs).toString()}>The reader reports what is printed on the page; it can misread. The PDF link is on every row for a look by eye.</div>
        </>
      )}
    </div>
  )
}

function FragmentRow({ left, right, sub, flags }) {
  return (
    <>
      <div className={`pai-cell${left ? '' : ' empty'}`}>{left || 'not on the PR'}</div>
      <div className={`pai-cell${right ? '' : ' empty'}`}>{right || 'not on the ack'}{sub ? <small>{sub}</small> : null}</div>
      <div className="pai-cell pai-flags">{flags.length ? flags.map(f => <span key={f} className="pai-tag warn">{f}</span>) : <span className="pai-tag ok">OK</span>}</div>
    </>
  )
}

const CSS = `
  .pai { border: 1px solid #E2D8C6; background: #fff; border-radius: 12px; padding: 12px 14px; margin: 0 0 14px; min-width: 0; }
  .pai-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .pai-title { font-size: 14px; font-weight: 800; color: #0F1419; }
  .pai-toggle { background: none; border: none; padding: 0; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; }
  .pai-counts { display: flex; gap: 6px; flex-wrap: wrap; min-width: 0; }
  .pai-btns { display: flex; gap: 6px; flex-wrap: wrap; margin-left: auto; }
  .pai-sub { font-size: 12.5px; color: #6B6456; line-height: 1.45; margin-top: 6px; overflow-wrap: anywhere; }
  .pai-chip, .pai-tag { display: inline-block; font-size: 10.5px; font-weight: 800; letter-spacing: 0.04em; border-radius: 999px; padding: 2px 9px; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
  .pai-chip-new { background: #e7effa; color: #1D4F8C; }
  .pai-chip-check { background: #fdf0d3; color: #8a5a12; }
  .pai-chip-wait { background: #fbe4e2; color: #B3261E; }
  .pai-chip-ok, .pai-tag.ok { background: #e3f3ea; color: #15724a; }
  .pai-tag.warn { background: #fdf0d3; color: #8a5a12; }
  .pai-tag.off { background: #eeece6; color: #6B6456; }
  .pai-btn { font: inherit; font-size: 12px; font-weight: 700; padding: 5px 12px; border-radius: 8px; border: 1px solid #d9d2c0; background: #fff; color: #4a443a; cursor: pointer; white-space: nowrap; }
  .pai-btn.go { background: #1D9E75; border-color: #1D9E75; color: #fff; }
  .pai-btn.dark { background: #0F1419; border-color: #0F1419; color: #fff; }
  .pai-tag.sent { background: #e7effa; color: #1D4F8C; }
  .pai-btn:disabled, .pai-btn.dis { opacity: 0.5; cursor: default; }
  .pai-err { font-size: 12.5px; color: #B3261E; background: rgba(179,38,30,0.08); border-radius: 8px; padding: 7px 10px; margin-top: 8px; overflow-wrap: anywhere; }
  .pai-note { font-size: 12.5px; color: #15724a; background: rgba(29,158,117,0.08); border-radius: 8px; padding: 7px 10px; margin-top: 8px; overflow-wrap: anywhere; }
  .pai-bulk { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 13px; background: #f3faf6; border: 1px solid #cfe8da; border-radius: 10px; padding: 8px 12px; margin-top: 10px; }
  .pai-card { border: 1px solid #E2D8C6; border-left: 4px solid #C9C3B4; border-radius: 10px; padding: 10px 12px; margin-top: 10px; min-width: 0; }
  .pai-card.ok { border-left-color: #1D9E75; }
  .pai-card.warn { border-left-color: #D9A21B; }
  .pai-card.none, .pai-card.bad { border-left-color: #B3261E; }
  .pai-card-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; min-width: 0; }
  .pai-fam { font-size: 15px; font-weight: 800; color: #0F1419; overflow-wrap: anywhere; min-width: 0; }
  .pai-meta { font-size: 12px; color: #6B6456; overflow-wrap: anywhere; min-width: 0; }
  .pai-pdf { font-size: 12.5px; font-weight: 700; color: #1D6FA8; margin-left: auto; overflow-wrap: anywhere; min-width: 0; }
  .pai-flagline { font-size: 12.5px; color: #B3261E; margin-top: 6px; overflow-wrap: anywhere; }
  .pai-vnote { font-size: 12.5px; color: #4a443a; background: #FBFAF7; border-radius: 8px; padding: 6px 9px; margin-top: 6px; overflow-wrap: anywhere; }
  .pai-match { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
  .pai-mono { font-family: var(--font-m, 'JetBrains Mono'), Consolas, monospace; font-size: 12.5px; font-weight: 700; }
  .pai-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 0 12px; margin-top: 6px; font-size: 13px; }
  .pai-gh { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #8a8a85; padding: 4px 0; border-bottom: 1px solid #E2D8C6; }
  .pai-cell { padding: 6px 0; border-bottom: 0.5px solid #f0ece2; min-width: 0; overflow-wrap: anywhere; }
  .pai-cell.empty { color: #B3261E; font-style: italic; }
  .pai-cell small { display: block; font-size: 11.5px; color: #8a8a85; }
  .pai-flags { display: flex; gap: 4px; flex-wrap: wrap; align-items: flex-start; justify-content: flex-end; max-width: 240px; }
  .pai-nomatch { font-size: 13px; color: #B3261E; margin-top: 8px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; overflow-wrap: anywhere; }
  .pai-select { font: inherit; font-size: 12.5px; padding: 5px 8px; border-radius: 8px; border: 1px solid #d9d2c0; max-width: 100%; min-width: 0; }
  .pai-acts { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; margin-top: 10px; }
  .pai-waitbox { border: 1px dashed #e3b4af; background: #fff8f7; border-radius: 10px; padding: 9px 12px; margin-top: 10px; }
  .pai-wait-title { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #B3261E; margin-bottom: 6px; }
  .pai-wait-list { display: flex; gap: 6px 14px; flex-wrap: wrap; }
  .pai-wait { font-size: 13px; font-weight: 700; min-width: 0; overflow-wrap: anywhere; }
  .pai-wait small { font-weight: 400; font-size: 11.5px; color: #6B6456; }
  .pai-done { margin-top: 10px; }
  .pai-more { background: none; border: none; padding: 0; font: inherit; font-size: 12px; font-weight: 700; color: #6b5d3a; cursor: pointer; text-decoration: underline; }
  .pai-drow { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; gap: 10px; align-items: center; padding: 6px 0; border-top: 0.5px solid #f0ece2; font-size: 13px; }
  .pai-drow .pai-pdf { margin-left: 0; }
  .pai-dfam { font-weight: 700; min-width: 0; overflow-wrap: anywhere; }
  .pai-dfam small { display: block; font-weight: 400; font-size: 11.5px; color: #6B6456; }
  .pai-foot { font-size: 11.5px; color: #8a8a85; margin-top: 10px; }
  @media (max-width: 760px) { .pai-grid { grid-template-columns: minmax(0, 1fr); } .pai-gh { display: none; } .pai-flags { justify-content: flex-start; max-width: none; } .pai-btns { margin-left: 0; } }
`
