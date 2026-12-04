// =============================================================================
// PRAckEmailModal — answer the vendor about their acknowledgements
// =============================================================================
// Paul 2026-12-04: "once confirmed I want to be able to send them an email
// either requesting changes or confirming." Two kinds of letter, one window:
//   Confirm          — the acknowledgements ticked are correct, please proceed
//   Request changes  — the ones ticked differ from our PR, with each difference
// The letter is plain text, fully editable. Preview and send opens ConfirmSend
// (the send-safety gate); nothing goes out before the button there. After the
// send every acknowledgement in the letter is stamped replied.
//   items = [{ ack, prNumber, okLines: [string], diffLines: [string] }]
// =============================================================================
import { useState, useEffect, useMemo } from 'react'
import { listSuppliers, sendShopEmail, getCurrentStaffName } from '../lib/stonebooksData'
import { markAcksReplied } from '../lib/prAcks'
import ConfirmSend from './ConfirmSend'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const splitList = (s) => String(s || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean)
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// The same remembered CC box as the PR email window.
const DEFAULT_CC = 'chelsea@shevcomonuments.com, lonnie@shevcomonuments.com, pauly_vargas@outlook.com'
const CC_KEY = 'sb_pr_email_cc_v1'
const readCc = () => {
  try { const v = JSON.parse(localStorage.getItem(CC_KEY) || 'null'); if (v && typeof v.list === 'string') return { on: v.on !== false, list: v.list } } catch { /* fall through */ }
  return { on: true, list: DEFAULT_CC }
}
const head = (it) => `${it.ack.ack_number ? `Ack ${it.ack.ack_number}` : 'Acknowledgement'} - ${(it.ack.family_name || 'family not read').toUpperCase()}${it.prNumber ? ` (our ${it.prNumber})` : ''}`

function letter(kind, list) {
  if (kind === 'confirm') {
    return [
      'Hello,',
      '',
      `We checked the following acknowledgement${list.length === 1 ? '' : 's'} against our purchase request${list.length === 1 ? '' : 's'} and ${list.length === 1 ? 'it is' : 'they are'} correct. Please proceed.`,
      '',
      ...list.map(it => `- ${head(it)}`),
      '',
      'Thank you.',
    ].join('\n')
  }
  return [
    'Hello,',
    '',
    `We checked the following acknowledgement${list.length === 1 ? '' : 's'} against our purchase request${list.length === 1 ? '' : 's'} and found differences. Please correct ${list.length === 1 ? 'it' : 'them'} and send ${list.length === 1 ? 'a revised acknowledgement' : 'revised acknowledgements'}.`,
    '',
    ...list.flatMap(it => [head(it), ...(it.diffLines.length ? it.diffLines.map(d => `   - ${d}`) : ['   - (type what needs to change)']), '']),
    'Thank you.',
  ].join('\n')
}

export default function PRAckEmailModal({ items, supplierName = null, startKind = 'confirm', onClose, onSent }) {
  const [kind, setKind] = useState(startKind)
  // Default ticks: Confirm = confirmed with nothing different; Request changes
  // = anything with a difference. Either can be changed by hand.
  const pool = useMemo(() => (items || []).filter(it => !it.ack.replied_at), [items])
  const defaults = (k) => new Set(pool.filter(it => k === 'confirm' ? (it.ack.status === 'confirmed' && it.diffLines.length === 0) : it.diffLines.length > 0).map(it => it.ack.id))
  const [picked, setPicked] = useState(() => defaults(startKind))
  const list = pool.filter(it => picked.has(it.ack.id))
  const [to, setTo] = useState('')
  const [ccOn, setCcOn] = useState(() => readCc().on)
  const [cc, setCc] = useState(() => readCc().list)
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [touched, setTouched] = useState(false)
  const [gate, setGate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)

  useEffect(() => {
    let alive = true
    listSuppliers().then(r => {
      if (!alive) return
      const want = String(supplierName || '').toLowerCase()
      const s = (r.rows || []).find(x => x.email && String(x.name || '').toLowerCase() === want) || (r.rows || []).find(x => x.email && want && String(x.name || '').toLowerCase().includes(want))
      if (s?.email) setTo(t => t || s.email)
    }).catch(() => {})
    return () => { alive = false }
  }, [supplierName])

  const stdSubject = kind === 'confirm' ? 'Acknowledgements confirmed - Shevchenko Monuments' : 'Acknowledgements: changes needed - Shevchenko Monuments'
  const stdMessage = letter(kind, list)
  const subj = touched ? subject : stdSubject
  const msg = touched ? message : stdMessage
  const edit = (patch) => { setTouched(true); setSubject(patch.subject ?? subj); setMessage(patch.message ?? msg) }
  const switchKind = (k) => { if (k === kind) return; if (touched && !window.confirm('Switching the kind of letter replaces what you typed. Go on?')) return; setKind(k); setPicked(defaults(k)); setTouched(false) }
  const toggle = (id) => { if (touched && !window.confirm('Changing the list rewrites the letter and replaces what you typed. Go on?')) return; setTouched(false); setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }) }

  const toList = splitList(to)
  const ccList = ccOn ? splitList(cc) : []
  const toValid = toList.length > 0 && toList.every(a => EMAIL_RE.test(a))
  const ccValid = ccList.every(a => EMAIL_RE.test(a))
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1a1a1a;line-height:1.5;white-space:pre-wrap">${esc(msg)}</div>`

  const send = async (edited) => {
    if (!toValid || !ccValid || !list.length) return
    setBusy(true); setErr(null)
    try {
      const res = await sendShopEmail({ to: toList.join(', '), cc: ccList.length ? ccList.join(', ') : undefined, subject: subj, html: edited?.html || html, text: edited?.text || msg })
      if (!res?.ok) { setErr(res?.error || 'The email did not send.'); setGate(false); setBusy(false); return }
      const by = await getCurrentStaffName().catch(() => null)
      const st = await markAcksReplied(list.map(it => it.ack.id), { kind, to: toList.join(', '), by })
      setBusy(false); setGate(false)
      onSent?.({ kind, to: toList.join(', '), count: list.length, stampError: st.ok ? null : st.error })
    } catch (e) {
      setBusy(false); setGate(false); setErr(String(e?.message || e))
    }
  }

  return (
    <div className="pae-scrim" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose?.() }}>
      <style>{CSS}</style>
      <div className="pae" role="dialog" aria-label="Email the vendor about acknowledgements">
        <div className="pae-head">
          <div>
            <div className="pae-eyebrow">EMAIL THE VENDOR</div>
            <div className="pae-title">About their acknowledgements</div>
          </div>
          <button type="button" className="pae-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="pae-kinds">
          <button type="button" className={`pae-kind${kind === 'confirm' ? ' on ok' : ''}`} onClick={() => switchKind('confirm')}>Confirm: they are correct</button>
          <button type="button" className={`pae-kind${kind === 'changes' ? ' on warn' : ''}`} onClick={() => switchKind('changes')}>Request changes</button>
        </div>

        <div className="pae-label">Acknowledgements in this letter ({list.length} of {pool.length})</div>
        <div className="pae-list">
          {pool.length === 0 && <div className="pae-empty">Every acknowledgement already has a reply on record.</div>}
          {pool.map(it => (
            <label key={it.ack.id} className="pae-item">
              <input type="checkbox" checked={picked.has(it.ack.id)} onChange={() => toggle(it.ack.id)} />
              <span className="pae-item-main">
                {it.ack.family_name || 'Family not read'}
                <small>{[it.ack.ack_number ? `Ack ${it.ack.ack_number}` : null, it.prNumber, it.ack.status === 'confirmed' ? 'confirmed' : 'not confirmed yet', it.diffLines.length ? `${it.diffLines.length} difference${it.diffLines.length === 1 ? '' : 's'}` : 'no differences'].filter(Boolean).join(' · ')}</small>
              </span>
            </label>
          ))}
        </div>

        <div className="pae-row"><span>To</span><input type="text" value={to} onChange={e => setTo(e.target.value)} placeholder="vendor email" /></div>
        <div className="pae-row">
          <label className="pae-cc"><input type="checkbox" checked={ccOn} onChange={e => setCcOn(e.target.checked)} /><span>CC</span></label>
          <input type="text" value={cc} disabled={!ccOn} onChange={e => setCc(e.target.value)} placeholder="copy these people, separated by commas" />
        </div>
        <div className="pae-row"><span>Subject</span><input type="text" value={subj} onChange={e => edit({ subject: e.target.value })} /></div>
        <textarea className="pae-msg" value={msg} onChange={e => edit({ message: e.target.value })} rows={12} />
        {touched && <button type="button" className="pae-link" onClick={() => setTouched(false)}>Reset to the standard letter</button>}

        {err && <div className="pae-err">{err}</div>}
        <div className="pae-acts">
          <span className="pae-hint">{!list.length ? 'Tick at least one acknowledgement.' : !toValid ? 'Type the vendor email.' : !ccValid ? 'A CC address does not read as an email.' : 'Nothing is sent until you press send on the next screen.'}</span>
          <button type="button" className="pae-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="pae-btn go" disabled={busy || !list.length || !toValid || !ccValid || !msg.trim()} onClick={() => setGate(true)}>Preview and send</button>
        </div>
      </div>

      {gate && (
        <ConfirmSend
          open
          to={toList.join(', ')}
          cc={ccList.length ? ccList.join(', ') : null}
          subject={subj}
          html={html}
          text={msg}
          busy={busy}
          confirmLabel="Send to vendor"
          warning="This goes OUT to the vendor and everyone on CC the moment you press send."
          onConfirm={send}
          onClose={() => !busy && setGate(false)}
        />
      )}
    </div>
  )
}

const CSS = `
  .pae-scrim { position: fixed; inset: 0; background: rgba(15,20,25,0.5); z-index: 1300; display: flex; align-items: flex-start; justify-content: center; padding: 5vh 16px 16px; overflow-y: auto; }
  .pae { background: #fff; border: 0.5px solid #E2D8C6; border-radius: 14px; padding: 18px 20px; width: 100%; max-width: 720px; box-shadow: 0 18px 50px rgba(15,20,25,0.25); min-width: 0; }
  .pae-head { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
  .pae-eyebrow { font-size: 10.5px; font-weight: 800; letter-spacing: 0.11em; color: #9A7209; }
  .pae-title { font-size: 17px; font-weight: 800; color: #0F1419; margin-top: 2px; }
  .pae-x { font: inherit; font-size: 22px; line-height: 1; background: none; border: none; color: #8a8a85; cursor: pointer; padding: 2px 6px; }
  .pae-kinds { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .pae-kind { font: inherit; font-size: 13px; font-weight: 700; padding: 8px 14px; border-radius: 9px; border: 1px solid #d9d2c0; background: #fff; color: #4a443a; cursor: pointer; }
  .pae-kind.on.ok { background: #1D9E75; border-color: #1D9E75; color: #fff; }
  .pae-kind.on.warn { background: #B7791F; border-color: #B7791F; color: #fff; }
  .pae-label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #8a8a85; margin-bottom: 4px; }
  .pae-list { border: 0.5px solid #E2D8C6; border-radius: 10px; max-height: 190px; overflow-y: auto; margin-bottom: 12px; }
  .pae-empty { font-size: 13px; color: #8a8a85; padding: 10px 12px; }
  .pae-item { display: flex; gap: 10px; align-items: flex-start; padding: 7px 12px; border-bottom: 0.5px solid #f0ece2; cursor: pointer; min-width: 0; }
  .pae-item:last-child { border-bottom: none; }
  .pae-item input { width: 15px; height: 15px; margin-top: 2px; accent-color: #9A7209; flex: none; }
  .pae-item-main { font-size: 13px; font-weight: 700; min-width: 0; overflow-wrap: anywhere; }
  .pae-item-main small { display: block; font-weight: 400; font-size: 11.5px; color: #6B6456; }
  .pae-row { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
  .pae-row > span, .pae-cc { flex: 0 0 64px; font-size: 12px; color: #73777e; }
  .pae-cc { display: flex; align-items: center; gap: 6px; cursor: pointer; }
  .pae-cc input { width: 15px; height: 15px; accent-color: #9A7209; flex: none; }
  .pae-row input[type=text] { flex: 1; min-width: 0; font: inherit; font-size: 13px; padding: 7px 10px; border-radius: 8px; border: 0.5px solid #E2D8C6; }
  .pae-msg { width: 100%; box-sizing: border-box; font: inherit; font-size: 13px; line-height: 1.5; padding: 10px 12px; border-radius: 10px; border: 0.5px solid #E2D8C6; resize: vertical; }
  .pae-link { background: none; border: none; padding: 0; margin-top: 4px; font: inherit; font-size: 12px; font-weight: 700; color: #6b5d3a; cursor: pointer; text-decoration: underline; }
  .pae-err { font-size: 12.5px; color: #B3261E; background: rgba(179,38,30,0.08); border-radius: 8px; padding: 7px 10px; margin-top: 8px; overflow-wrap: anywhere; }
  .pae-acts { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 12px; }
  .pae-hint { font-size: 12px; color: #8a8a85; margin-right: auto; min-width: 0; overflow-wrap: anywhere; }
  .pae-btn { font: inherit; font-size: 13px; font-weight: 700; padding: 8px 16px; border-radius: 9px; border: 0.5px solid #E2D8C6; background: #fff; cursor: pointer; white-space: nowrap; }
  .pae-btn.go { background: #0F1419; border-color: #0F1419; color: #fff; }
  .pae-btn:disabled { opacity: 0.5; cursor: default; }
`
