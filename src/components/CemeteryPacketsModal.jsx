// =============================================================================
// CemeteryPacketsModal — upload the cemetery's packets and look at them
// =============================================================================
// CEM-REWORK (2026-12-11), Paul: "I want to be able to upload packets and then
// view them." Every file in the order's storage folder is a packet: the list on
// the left, the picked one shown on the right (PDF or picture), Upload adds as
// many as you pick. The bucket is private, so viewing goes through a signed
// link that lasts ten minutes.
// =============================================================================
import { useState, useEffect, useCallback, useRef } from 'react'
import { listCemeteryPackets, uploadCemeteryPacket, getCemeteryPacketSignedUrl, updateCemeteryOrder } from '../lib/stonebooksData'

const isImage = (f) => /^image\//.test(f.type) || /\.(png|jpe?g|gif|webp|heic)$/i.test(f.name)
const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
const sizeWords = (n) => (!n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const dayWords = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '')

export default function CemeteryPacketsModal({ order, onClose, onChanged }) {
  const [files, setFiles] = useState(null)       // null = loading
  const [pick, setPick] = useState(null)         // path
  const [url, setUrl] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const inputRef = useRef(null)
  const orderId = order?.id
  const legacy = order?.packet_storage_path || null

  const load = useCallback(async (select) => {
    const list = await listCemeteryPackets(orderId, legacy)
    setFiles(list)
    setPick(p => select || (p && list.some(f => f.path === p) ? p : (list[0]?.path || null)))
    return list
  }, [orderId, legacy])
  useEffect(() => { load() }, [load])  // eslint-disable-line react-hooks/set-state-in-effect

  useEffect(() => {
    let cancelled = false
    setUrl(null)  // eslint-disable-line react-hooks/set-state-in-effect
    if (!pick) return
    getCemeteryPacketSignedUrl(pick, 600).then(u => { if (!cancelled) { setUrl(u); if (!u) setErr('Could not open that file.') } })
    return () => { cancelled = true }
  }, [pick])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const upload = async (e) => {
    const list = [...(e.target.files || [])]
    e.target.value = ''
    if (!list.length || !orderId) return
    setBusy(true); setErr(null)
    let last = null
    for (const f of list) {
      const r = await uploadCemeteryPacket(orderId, f)
      if (!r.ok) { setErr(`${f.name}: ${r.error}`); break }
      last = r.path
    }
    // The order page and the wizard still read the one packet path: keep it on the newest file.
    if (last && !legacy) await updateCemeteryOrder(orderId, { packet_storage_path: last })
    await load(last)
    setBusy(false)
    if (last) onChanged?.()
  }

  const cur = (files || []).find(f => f.path === pick) || null
  return (
    <div className="cpk-scrim" onClick={onClose}>
      <div className="cpk-modal" role="dialog" aria-modal="true" aria-label="Packets" onClick={e => e.stopPropagation()}>
        <div className="cpk-head">
          <div className="cpk-head-main">
            <div className="cpk-eyebrow">Packets · PO number</div>
            <div className="cpk-title"><span className="sb-mono">{order?.order_number || 'DRAFT'}</span><span className="cpk-cem">{order?.cemetery_name}</span></div>
          </div>
          <input ref={inputRef} type="file" multiple accept="application/pdf,image/*" style={{ display: 'none' }} onChange={upload} />
          <button type="button" className="cpk-btn cpk-btn-gold" disabled={busy} onClick={() => inputRef.current?.click()}>{busy ? 'Uploading…' : 'Upload packet'}</button>
          <button type="button" className="cpk-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        {err && <div className="cpk-err">{err}</div>}
        <div className="cpk-body">
          <div className="cpk-list">
            {files === null && <div className="cpk-note">Loading…</div>}
            {files !== null && files.length === 0 && <div className="cpk-note">No packet on this order yet. Upload the PDF or pictures the cemetery sent.</div>}
            {(files || []).map(f => (
              <button key={f.path} type="button" className={`cpk-file${f.path === pick ? ' on' : ''}`} onClick={() => { setErr(null); setPick(f.path) }}>
                <span className="cpk-file-name">{f.name}</span>
                <span className="cpk-file-sub">{[dayWords(f.uploadedAt), sizeWords(f.size)].filter(Boolean).join(' · ') || 'Packet'}</span>
              </button>
            ))}
          </div>
          <div className="cpk-view">
            {!cur && files !== null && <div className="cpk-wait">Pick a packet to view it.</div>}
            {cur && !url && !err && <div className="cpk-wait">Opening…</div>}
            {cur && url && isImage(cur) && <img className="cpk-img" src={url} alt={cur.name} />}
            {cur && url && isPdf(cur) && <iframe className="cpk-frame" title={cur.name} src={url} />}
            {cur && url && !isImage(cur) && !isPdf(cur) && <div className="cpk-wait">This file type does not preview here.</div>}
            {cur && url && <a className="cpk-open" href={url} target="_blank" rel="noopener noreferrer">Open in a new tab</a>}
          </div>
        </div>
      </div>
    </div>
  )
}

const styles = `
  .cpk-scrim{ position:fixed; inset:0; background:rgba(15,20,25,.5); z-index:1050; display:flex; align-items:center; justify-content:center; padding:18px; }
  .cpk-modal{ background:var(--sb-surface,#fff); color:var(--sb-text,#111); border-radius:12px; width:min(1100px,100%); height:min(92vh,1000px); display:flex; flex-direction:column; overflow:hidden; min-width:0; box-shadow:0 24px 64px rgba(15,20,25,.3); }
  .cpk-head{ display:flex; align-items:center; gap:10px; padding:14px 18px; border-bottom:.5px solid var(--sb-border,#e4e0d8); }
  .cpk-head-main{ flex:1; min-width:0; }
  .cpk-eyebrow{ font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--sb-text-muted,#73777e); }
  .cpk-title{ font-size:18px; font-weight:600; display:flex; gap:10px; align-items:baseline; min-width:0; }
  .cpk-cem{ font-size:14px; font-weight:400; color:var(--sb-text-muted,#73777e); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
  .cpk-btn{ font:inherit; font-size:13px; padding:8px 14px; border-radius:7px; border:.5px solid var(--sb-border,#e4e0d8); background:var(--sb-surface,#fff); color:var(--sb-text,#111); cursor:pointer; white-space:nowrap; }
  .cpk-btn:disabled{ opacity:.55; cursor:not-allowed; }
  .cpk-btn-gold{ background:#9A7209; border-color:#9A7209; color:#fff; font-weight:600; }
  .cpk-x{ border:none; background:none; font-size:24px; line-height:1; color:var(--sb-text-muted,#73777e); cursor:pointer; padding:2px 6px; }
  .cpk-err{ font-size:12.5px; padding:8px 18px; color:#b54040; background:#fbeaea; overflow-wrap:anywhere; }
  .cpk-body{ flex:1; min-height:0; display:flex; }
  .cpk-list{ width:270px; flex-shrink:0; overflow-y:auto; border-right:.5px solid var(--sb-border,#e4e0d8); padding:10px; display:flex; flex-direction:column; gap:6px; }
  .cpk-note{ font-size:13px; color:var(--sb-text-muted,#73777e); padding:8px; }
  .cpk-file{ font:inherit; text-align:left; border:.5px solid var(--sb-border,#e4e0d8); background:var(--sb-surface,#fff); border-radius:8px; padding:9px 11px; cursor:pointer; display:flex; flex-direction:column; gap:2px; min-width:0; color:var(--sb-text,#111); }
  .cpk-file.on{ border-color:#9A7209; background:#fbf6e6; }
  .cpk-file-name{ font-size:13px; font-weight:600; overflow-wrap:anywhere; }
  .cpk-file-sub{ font-size:11.5px; color:var(--sb-text-muted,#73777e); }
  .cpk-view{ flex:1; min-width:0; background:#6b6b6b; position:relative; display:flex; align-items:center; justify-content:center; overflow:auto; }
  .cpk-frame{ width:100%; height:100%; border:none; display:block; background:#fff; }
  .cpk-img{ max-width:100%; max-height:100%; object-fit:contain; display:block; }
  .cpk-wait{ color:#fff; font-size:14px; padding:20px; text-align:center; }
  .cpk-open{ position:absolute; right:12px; bottom:12px; font-size:12.5px; font-weight:600; background:#fff; color:#111; border-radius:7px; padding:7px 12px; text-decoration:none; box-shadow:0 2px 8px rgba(0,0,0,.25); }
  @media (max-width:760px){ .cpk-scrim{ padding:0; } .cpk-modal{ height:100vh; border-radius:0; } .cpk-body{ flex-direction:column; } .cpk-list{ width:auto; max-height:34vh; border-right:none; border-bottom:.5px solid var(--sb-border,#e4e0d8); } }
`
if (typeof document !== 'undefined' && !document.getElementById('cpk-styles')) {
  const tag = document.createElement('style'); tag.id = 'cpk-styles'; tag.textContent = styles
  document.head.appendChild(tag)
}
