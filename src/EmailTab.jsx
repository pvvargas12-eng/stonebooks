// =============================================================================
// Stonebooks — Email Command Center (Slice 1: the shell)
// =============================================================================
// The Email tab as a CRM operations surface, not a basic mailbox. Four zones:
//   • Smart buckets rail — Inbox / Needs reply / Customer replies / Unlinked /
//     Photos / Sent are data-backed today; the CRM-event buckets (Layout
//     approvals, Contracts, Quotes, Closeout, Waiting-on-X …) show as a roadmap
//     with a "soon" tag and light up as their engine slices land.
//   • Universal search — filters the list by sender, subject, snippet, customer
//     name (CRM-semantic search comes in a later slice).
//   • Message list — the selected bucket's customer threads.
//   • Reading pane + CRM brain — the thread, plus the customer/order context
//     (contract / quote / balance / warnings) so you never leave the tab.
//
// Reads shevcoteam's mail from the `messages` table (getEmailThreadsWorkspace).
// Sending stays on the shop Gmail via sendShopEmail. No migration.
// =============================================================================

import { useState, useEffect, useMemo, useRef } from 'react'
import {
  getEmailThreadsWorkspace, getMessageThread, getCustomerBrain, getEmailTasks, aiDraftEmail,
  sendShopEmail, syncInbox, markThreadRead, getEmailSignature, photoAttachment, setThreadJunk,
  getEmailSenders, saveEmailSender, classifyAttachment, ATTACH_KIND_LABELS, hydrateEmailAttachment,
  rowBalanceDue, statusInfo, customerName, fmtUSD, properName,
  getOrderById, getProofVersionsByOrder,
  buildCompletionEmailDraft, completionEmailHtml, getActiveStaffUser, getDropOffDefaultForOrder,
} from './lib/stonebooksData'
import { generateApprovalSheetPDF } from './SalesMode'
import { computeDieBaseTrade } from './DesignPacket'
import { supabase } from './lib/supabase'

// Sidebar buckets. `key` = data-backed + clickable now; `soon` = roadmap only.
const BUCKET_GROUPS = [
  { label: 'Queue', items: [
    { key: 'tasks', label: 'Review queue' },
  ] },
  { label: 'Mail', items: [
    { key: 'inbox', label: 'Inbox' },
    { key: 'needs_reply', label: 'Needs reply', tone: 'amber' },
    { key: 'unlinked', label: 'Unlinked', tone: 'red' },
    // Every closeout (completion) email that went out, with the replies on top.
    { key: 'closeout_sent', label: 'Closeout emails' },
  ] },
  { label: 'Replies', items: [
    { key: 'customer_replies', label: 'Customer replies' },
    { key: 'vendor_replies', label: 'Vendor replies' },
  ] },
  { label: 'Documents', items: [
    { key: 'la', filter: 'layout', label: 'Layout approvals' },
    { key: 'ct', filter: 'contract', label: 'Contracts' },
    { key: 'qu', filter: 'quote', label: 'Quotes' },
    { key: 'rp', filter: 'payments', label: 'Receipts / payments' },
    { key: 'photos', label: 'Photos & files' },
    { key: 'cp', filter: 'permit', label: 'Cemetery / permits' },
    { key: 'co', filter: 'closeout', label: 'Ready to close out' },
  ] },
  { label: 'Workflow', items: [
    { key: 'production_questions', label: 'Production questions', tone: 'amber' },
    { key: 'waiting_customer', label: 'Waiting on customer' },
    { key: 'waiting_vendor', label: 'Waiting on vendor' },
  ] },
  { label: 'System', items: [
    { key: 'sent', label: 'Sent' },
    { key: 'drafts', label: 'Drafts' },
    { key: 'junk', label: 'Junk / spam' },
    { key: 'failed', label: 'Failed / attention', tone: 'red' },
  ] },
]
const BUCKET_LABEL = {
  tasks: 'Review queue',
  inbox: 'Inbox', needs_reply: 'Needs reply', customer_replies: 'Customer replies', closeout_sent: 'Closeout emails',
  vendor_replies: 'Vendor replies', production_questions: 'Production questions',
  waiting_customer: 'Waiting on customer', waiting_vendor: 'Waiting on vendor',
  unlinked: 'Unlinked', photos: 'Photos & files', sent: 'Sent', junk: 'Junk / spam',
  drafts: 'Drafts', failed: 'Failed / attention',
}
// Task-type filter chips (order = display order); only types with tasks show.
const TASK_TYPE_LABELS = {
  deposit: 'Deposit', balance_due: 'Balance', quote: 'Quote', layout: 'Layout', contract: 'Contract',
  followup: 'Follow-up', install: 'Install', photo: 'Photos', closeout: 'Closeout', permit: 'Permit', vendor: 'Vendor',
}

// Semantic CRM search — recognize intent phrases and answer from the task
// queue ("unsigned contracts" is a CRM question, not a text match). Returns
// { types, minAmount?, label } on a hit, null to fall through to literal search.
function parseSemanticQuery(raw) {
  const s = (raw || '').trim().toLowerCase()
  if (!s) return null
  const m = s.match(/(?:over|above|more than|>=?)\s*\$?([\d,]+)/)
  const amount = m ? parseFloat(m[1].replace(/,/g, '')) : null
  const has = (...words) => words.some(w => s.includes(w))
  if (has('unsigned contract', 'contracts to sign', 'contract to sign', 'needs signature', 'awaiting signature', 'not signed')) return { types: ['contract'], label: 'Contracts awaiting signature' }
  if (has('balance due', 'balances due', 'outstanding balance', 'unpaid balance', 'owes money', 'who owes')) return { types: ['balance_due'], minAmount: amount, label: amount ? `Balances due over ${fmtUSD(amount)}` : 'Balances due' }
  if (has('deposit needed', 'needs deposit', 'no deposit yet', 'deposits needed', 'waiting on deposit')) return { types: ['deposit'], label: 'Deposits needed' }
  if (has('follow-ups due', 'follow ups due', 'followups', 'overdue follow')) return { types: ['followup'], label: 'Follow-ups due' }
  if (has('ready to close', 'closeouts', 'close out', 'thank-you emails')) return { types: ['closeout'], label: 'Ready to close out' }
  if (has('permit approved', 'permits approved', 'permit updates')) return { types: ['permit'], label: 'Permit updates' }
  if (has('layouts to send', 'layout ready', 'proof ready', 'proofs to send', 'unsent proofs')) return { types: ['layout'], label: 'Layouts to send' }
  if (has('installs scheduled', 'install scheduled', 'upcoming installs', 'installation scheduled')) return { types: ['install'], label: 'Installs scheduled' }
  if (has('photos in', 'completion photos', 'photos received', 'finished photos')) return { types: ['photo'], label: 'Completion photos in' }
  if (has('vendor orders', 'supplier orders', 'purchase orders', 'pos to send')) return { types: ['vendor'], label: 'Vendor orders to send' }
  if (has('quotes to send', 'quote approved', 'approved quotes')) return { types: ['quote'], label: 'Quotes to send' }
  if (amount != null && has('due', 'owed', 'balance')) return { types: ['balance_due', 'deposit'], minAmount: amount, label: `Amounts due over ${fmtUSD(amount)}` }
  return null
}

function matchBucket(t, b) {
  switch (b) {
    case 'inbox': return t.hasInbound
    case 'needs_reply': return t.latestDirection === 'inbound'
    case 'customer_replies': return t.matched && t.hasInbound
    case 'vendor_replies': return t.vendor && t.hasInbound
    case 'production_questions': return t.inProduction && t.latestDirection === 'inbound'
    case 'waiting_customer': return t.matched && !t.vendor && t.latestDirection === 'outbound'
    case 'waiting_vendor': return t.vendor && t.latestDirection === 'outbound'
    case 'unlinked': return !t.matched && !t.vendor
    case 'closeout_sent': return !!t.closeout
    case 'photos': return t.hasAttachments
    case 'sent': return t.hasOutbound
    default: return true
  }
}
function matchSearch(t, q) {
  if (!q) return true
  const s = q.toLowerCase()
  return [t.name, t.contact, t.latestSubject, t.latestSnippet, t.orderNumber, t.cemetery, t.phone]
    .some(x => (x == null ? '' : String(x)).toLowerCase().includes(s))
}

function fromName(raw) {
  if (!raw) return '—'
  const m = String(raw).match(/^\s*"?(.*?)"?\s*<(.+?)>\s*$/)
  if (m && m[1]) return m[1]
  if (m && m[2]) return m[2]
  return raw
}
function fromEmail(raw) {
  const m = String(raw || '').match(/<(.+?)>/)
  return m ? m[1] : (raw || '')
}
function emailDate(str) {
  if (!str) return ''
  try {
    const d = new Date(str)
    if (isNaN(d.getTime())) return str
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch { return str }
}

export default function EmailTab() {
  const [threads, setThreads] = useState([])
  const [counts, setCounts] = useState({})
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(null)
  const [bucket, setBucket] = useState('tasks')
  const [q, setQ] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState(null)
  const [reading, setReading] = useState(null)  // { key, name, contact, customerId, threadKey, matched, busy, messages, err }
  const [brain, setBrain] = useState(null)       // { customer, orders } | null
  const [composer, setComposer] = useState(null)
  const [signature, setSignature] = useState('')
  const [senders, setSenders] = useState([])
  const [senderId, setSenderId] = useState('')
  const [sigModal, setSigModal] = useState(false)
  const [railCollapsed, setRailCollapsed] = useState(() => { try { return localStorage.getItem('cc_rail_collapsed') === '1' } catch { return false } })
  const toggleRail = () => setRailCollapsed(c => { const n = !c; try { localStorage.setItem('cc_rail_collapsed', n ? '1' : '0') } catch { /* ignore */ } return n })
  const [junkOverride, setJunkOverride] = useState(() => { try { return JSON.parse(localStorage.getItem('cc_junk') || '{}') } catch { return {} } })
  const junkOf = (t) => (junkOverride[t.key] !== undefined ? junkOverride[t.key] : !!t.junk)
  // Mark junk: instant local override (localStorage cache) + a shared DB write
  // so every staff member sees the same decision (needs the is_junk migration;
  // silently degrades to local-only until it's applied).
  const markJunk = (t, val) => {
    setJunkOverride(prev => { const n = { ...prev, [t.key]: val }; try { localStorage.setItem('cc_junk', JSON.stringify(n)) } catch { /* ignore */ } return n })
    if (t.messageIds?.length) setThreadJunk({ messageIds: t.messageIds, junk: val })
  }
  const [drafts, setDrafts] = useState(() => { try { return JSON.parse(localStorage.getItem('cc_drafts') || '[]') } catch { return [] } })
  const [failed, setFailed] = useState(() => { try { return JSON.parse(localStorage.getItem('cc_failed') || '[]') } catch { return [] } })
  const persistDrafts = (list) => { setDrafts(list); try { localStorage.setItem('cc_drafts', JSON.stringify(list)) } catch { /* ignore */ } }
  const persistFailed = (list) => { setFailed(list); try { localStorage.setItem('cc_failed', JSON.stringify(list)) } catch { /* ignore */ } }
  const saveDraft = () => {
    if (!composer) return
    const d = { id: composer.draftId || crypto.randomUUID(), to: composer.to || '', subject: composer.subject || '', body: composer.body || '', customerId: composer.customerId || null }
    persistDrafts([d, ...drafts.filter(x => x.id !== d.id)])
    setComposer(null)
  }
  const resumeDraft = (d) => setComposer({ to: d.to, subject: d.subject, body: d.body, customerId: d.customerId || null, draftId: d.id, attachments: [], busy: false, error: null, sent: false })
  const retryFailed = (f) => { persistFailed(failed.filter(x => x.id !== f.id)); setComposer({ to: f.to, subject: f.subject, body: f.body, customerId: null, attachments: [], busy: false, error: null, sent: false }) }
  const [tasks, setTasks] = useState([])
  const [taskSort, setTaskSort] = useState('priority')
  const [taskFilter, setTaskFilter] = useState('all')
  const [attachKind, setAttachKind] = useState('all')   // Photos & files bucket sub-filter
  const [attBusy, setAttBusy] = useState(null)           // `${msgId}:${idx}` while an attachment fetches
  const [attPreview, setAttPreview] = useState(null)     // { name, url, contentType } in-app preview
  const [snoozed, setSnoozed] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('cc_snoozed') || '[]')) } catch { return new Set() }
  })

  useEffect(() => {
    let cancelled = false
    getEmailThreadsWorkspace().then(res => {
      if (cancelled) return
      if (!res.ok) { setErr(res.error || 'Could not load mail'); setThreads([]) }
      else { setThreads(res.threads); setCounts(res.counts) }
      setLoading(false)
    })
    getEmailSignature().then(s => { if (!cancelled) setSignature(s?.signature_text || '') })
    getEmailTasks().then(res => { if (!cancelled && res.ok) setTasks(res.tasks) })
    getEmailSenders().then(list => {
      if (cancelled) return
      setSenders(list)
      let saved = ''
      try { saved = localStorage.getItem('cc_sender') || '' } catch { /* ignore */ }
      // The person this computer is pinned to sends as themselves (their
      // signature), when a sender identity carries their name.
      const me = getActiveStaffUser()
      const mine = me ? list.find(s => String(s.name || '').toLowerCase().startsWith(me.toLowerCase())) : null
      setSenderId(mine?.id || list.find(s => s.id === saved)?.id || list[0]?.id || '')
    })
    return () => { cancelled = true }
  }, [])

  const reload = async () => {
    setLoading(true); setErr(null)
    const res = await getEmailThreadsWorkspace()
    if (!res.ok) { setErr(res.error || 'Could not load mail'); setThreads([]) }
    else { setThreads(res.threads); setCounts(res.counts) }
    setLoading(false)
  }

  // SELF-SYNC (2026-07-20): the Vercel cron silently stopped firing on Jul 14
  // and the inbox froze for six days — so the tab no longer trusts it. Poke
  // /api/email/sync on open and every 90s while mounted; when messages moved,
  // quietly refresh the list. Fire-and-forget, silent on failure — the cron
  // (whenever it's alive) stays the overnight backstop.
  useEffect(() => {
    let cancelled = false
    let timer = null
    const poke = async () => {
      try {
        const { data } = await supabase.auth.getSession()
        const token = data?.session?.access_token
        const r = await fetch('/api/email/sync', { headers: token ? { authorization: `Bearer ${token}` } : {} })
        const j = await r.json().catch(() => null)
        const processed = (j?.results || []).reduce((n, m) => n + (m.processed || 0), 0)
        if (!cancelled && processed > 0) {
          const res = await getEmailThreadsWorkspace()
          if (!cancelled && res.ok) { setThreads(res.threads); setCounts(res.counts) }
        }
      } catch { /* silent — sync retries on the next tick */ }
      if (!cancelled) timer = setTimeout(poke, 90000)
    }
    poke()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [])

  const visible = useMemo(() => {
    const query = q.trim()
    if (query) return threads.filter(t => matchSearch(t, q))   // universal: search EVERY thread, any bucket
    const list = threads.filter(t => {
      const j = (junkOverride[t.key] !== undefined ? junkOverride[t.key] : !!t.junk)
      if (bucket === 'junk') return j
      if (!matchBucket(t, bucket)) return false
      if (j && bucket !== 'sent') return false   // junk is hidden from the inbound buckets
      if (bucket === 'photos' && attachKind !== 'all' && !(t.attachKinds || []).includes(attachKind)) return false
      return true
    })
    // Closeout emails: the families who wrote back float to the top.
    if (bucket === 'closeout_sent') {
      list.sort((a, b) => (b.closeout?.replyAt ? 1 : 0) - (a.closeout?.replyAt ? 1 : 0)
        || (Date.parse(b.closeout?.replyAt || b.closeout?.sentAt) || 0) - (Date.parse(a.closeout?.replyAt || a.closeout?.sentAt) || 0))
    }
    return list
  }, [threads, bucket, q, junkOverride, attachKind])
  // Per-kind thread counts for the Photos & files sub-filter chips.
  const attachKindCounts = useMemo(() => {
    const m = {}
    for (const t of threads) {
      const j = (junkOverride[t.key] !== undefined ? junkOverride[t.key] : !!t.junk)
      if (j || !t.hasAttachments) continue
      for (const k of (t.attachKinds || [])) m[k] = (m[k] || 0) + 1
    }
    return m
  }, [threads, junkOverride])
  const msgCounts = useMemo(() => {
    const c = { inbox: 0, needs_reply: 0, customer_replies: 0, vendor_replies: 0, production_questions: 0, waiting_customer: 0, waiting_vendor: 0, unlinked: 0, photos: 0, sent: 0, junk: 0, closeout_sent: 0, closeout_replies: 0 }
    for (const t of threads) {
      const j = (junkOverride[t.key] !== undefined ? junkOverride[t.key] : !!t.junk)
      if (j) c.junk++
      const inb = !j
      if (t.hasInbound && inb) c.inbox++
      if (t.latestDirection === 'inbound' && inb) c.needs_reply++
      if (t.matched && t.hasInbound && inb) c.customer_replies++
      if (t.vendor && t.hasInbound && inb) c.vendor_replies++
      if (t.inProduction && t.latestDirection === 'inbound' && inb) c.production_questions++
      if (t.matched && !t.vendor && t.latestDirection === 'outbound' && inb) c.waiting_customer++
      if (t.vendor && t.latestDirection === 'outbound' && inb) c.waiting_vendor++
      if (!t.matched && !t.vendor && inb) c.unlinked++
      if (t.hasAttachments && inb) c.photos++
      if (t.hasOutbound) c.sent++
      if (t.closeout) { c.closeout_sent++; if (t.closeout.replyAt) c.closeout_replies++ }
    }
    return c
  }, [threads, junkOverride])
  const activeTasks = useMemo(() => tasks.filter(t => !snoozed.has(t.key)), [tasks, snoozed])
  const typeCounts = useMemo(() => {
    const m = {}
    for (const t of activeTasks) m[t.type] = (m[t.type] || 0) + 1
    return m
  }, [activeTasks])
  const semantic = useMemo(() => parseSemanticQuery(q), [q])
  const visibleTasks = useMemo(() => {
    const cmp = {
      priority: (a, b) => b.priority - a.priority,
      amount: (a, b) => (b.amount || 0) - (a.amount || 0),
      name: (a, b) => (a.name || '').localeCompare(b.name || ''),
      type: (a, b) => (a.type || '').localeCompare(b.type || '') || b.priority - a.priority,
    }[taskSort] || ((a, b) => b.priority - a.priority)
    let list
    if (semantic) {
      list = activeTasks.filter(t => semantic.types.includes(t.type)
        && (semantic.minAmount == null || (t.amount || 0) >= semantic.minAmount))
    } else {
      list = taskFilter === 'all' ? activeTasks
        : taskFilter === 'payments' ? activeTasks.filter(t => t.type === 'deposit' || t.type === 'balance_due')
          : activeTasks.filter(t => t.type === taskFilter)
      const query = q.trim().toLowerCase()
      if (query) list = list.filter(t => [t.name, t.orderNumber, t.reason, t.label].some(x => (x == null ? '' : String(x)).toLowerCase().includes(query)))
    }
    return [...list].sort(cmp)
  }, [activeTasks, taskSort, taskFilter, q, semantic])

  const snooze = (key) => setSnoozed(prev => {
    const n = new Set(prev); n.add(key)
    try { localStorage.setItem('cc_snoozed', JSON.stringify([...n])) } catch { /* ignore */ }
    return n
  })

  // Open the composer prefilled from a task (a simple template; staff edit + send).
  const openTaskDraft = (task) => {
    const first = (task.name || '').trim().split(/\s+/)[0] || 'there'
    const ord = task.orderNumber ? ` (${task.orderNumber})` : ''
    const bodies = {
      balance_due: `Hi ${first},\n\nWe hope you're doing well. This is a friendly reminder that a balance of ${fmtUSD(task.amount)} remains on your order${ord}. Whenever it's convenient, you can send payment by check or Zelle to shevcoteam@gmail.com.\n\nPlease let us know if you have any questions — we're always glad to help.`,
      followup: `Hi ${first},\n\nJust following up on the estimate we put together for you${ord}. We'd be glad to help you move forward whenever you're ready, and we're happy to answer questions or make adjustments.\n\nPlease let us know how you'd like to proceed.`,
      // ONE closeout letter everywhere (Paul 2026-10-27) — the completion email
      // with the review links; sends through completionEmailHtml (see send()).
      closeout: buildCompletionEmailDraft({ order_number: task.orderNumber, service_types: task.serviceTypes }, { first_name: first }).body,
      deposit: `Hi ${first},\n\nThank you for choosing Shevchenko Monuments for your order${ord}. To begin work, we ask for ${task.payInFull ? `payment in full of ${fmtUSD(task.amount || 0)}` : `a 50% deposit of ${fmtUSD((task.amount || 0) / 2)}`}. You can send it by check or Zelle to shevcoteam@gmail.com and we'll get started right away.\n\nPlease let us know if you have any questions.`,
      permit: `Hi ${first},\n\nGood news — the cemetery permit for your order${ord} has been approved, so we're clear to move forward with the work. We'll keep you posted as we progress.\n\nPlease reach out anytime with questions.`,
      layout: `Hi ${first},\n\nYour monument layout is ready for your review${ord} — the layout approval sheet is attached with the design and specs. Please look over the lettering, dates, and design and let us know if everything looks right or if you'd like any changes. Once you approve, we'll move into production.`,
      vendor: `Hello${task.name && task.name !== 'Supplier' ? ` ${task.name} team` : ''},\n\nPlease find our order${ord} below. Kindly confirm receipt and let us know the expected delivery timeline.\n\nThank you,\nShevchenko Monuments`,
      contract: `Hi ${first},\n\nYour contract for order${ord} is ready for your signature. Please review the details and sign at your convenience so we can begin the work. If you have any questions before signing, we're glad to help.\n\nThank you.`,
      quote: `Hi ${first},\n\nThank you for your patience — your quote for order${ord} is ready for your review. Please take a look and let us know if you'd like to move forward or have any questions; we're glad to walk through anything with you.\n\nWe appreciate the opportunity to help.`,
      install: `Hi ${first},\n\nGood news — the installation for your order${ord} is scheduled for ${task.installDateText || 'the date we discussed'}. We wanted to confirm the date with you ahead of time; our crew will take great care with every detail.\n\nIf anything about the date doesn't work, or you have any questions, please don't hesitate to reach out.`,
      photo: `Hi ${first},\n\nYour memorial${ord} is complete, and we've attached a photo so you can see the finished work. We hope it brings you and your family comfort.\n\nA balance of ${fmtUSD(task.amount)} remains on the order — whenever it's convenient, you can send payment by check or Zelle to shevcoteam@gmail.com. Please reach out with any questions.`,
    }
    const body = bodies[task.type] || bodies.followup
    const subject = task.type === 'closeout' ? buildCompletionEmailDraft({ order_number: task.orderNumber, service_types: task.serviceTypes }, { first_name: first }).subject : task.subject
    const willAttach = task.type === 'layout' ? !!(task.orderId || task.fileUrl) : !!task.fileUrl
    setComposer({ to: task.email || '', subject, body, mode: task.type, customerId: task.customerId || null, attachments: [], attaching: willAttach, busy: false, error: null, sent: false })
    // Drop-off closeouts (the cemetery installs it) read differently — the
    // order's jobs decide; swap the letter in only while it is still untouched.
    if (task.type === 'closeout' && task.orderId) {
      getDropOffDefaultForOrder(task.orderId).then(d => {
        if (!d) return
        const alt = buildCompletionEmailDraft({ order_number: task.orderNumber, service_types: task.serviceTypes }, { first_name: first }, { dropOff: true }).body
        setComposer(c => (c && c.mode === 'closeout' && c.body === body) ? { ...c, body: alt } : c)
      }).catch(() => {})
    }
    // Pull the real file(s) in the background and attach: layout tasks get the
    // generated approval-sheet PDF (+ the raw proof image as a fallback);
    // everything else keeps its single task file (photo / vendor order sheet).
    if (task.type === 'layout' && task.orderId) {
      buildLayoutAttachments(task).then(atts => {
        setComposer(c => (c ? { ...c, attaching: false, attachments: atts } : c))
      })
    } else if (task.fileUrl) {
      photoAttachment(task.fileUrl, task.fileName).then(att => {
        setComposer(c => (c ? { ...c, attaching: false, attachments: att ? [att] : [] } : c))
      })
    }
  }

  // Layout task → the SAME approval sheet the Design Packet previews (one spec
  // source, generated from the current proof version + live order). Falls back
  // to the raw proof image when the sheet can't be generated, so the draft is
  // never left empty-handed.
  const buildLayoutAttachments = async (task) => {
    const atts = []
    try {
      const [order, versions] = await Promise.all([
        getOrderById(task.orderId),
        getProofVersionsByOrder(task.orderId),
      ])
      const v = (versions || []).find(x => x.is_current) || (versions || [])[0]
      if (order && v) {
        const { die, base } = computeDieBaseTrade(order)
        const fallbackImageUrl = (versions || []).find(x => x.layout_image_url)?.layout_image_url || null
        const res = await generateApprovalSheetPDF(v, {
          order, balance: rowBalanceDue(order), die, base,
          signatureImageUrl: null, fallbackImageUrl, returnDoc: true,
        })
        if (res?.doc) {
          const contentBase64 = String(res.doc.output('datauristring')).split(',')[1] || ''
          if (contentBase64) {
            atts.push({
              filename: `Layout approval - Order ${order.order_number || ''}.pdf`.replace(/\s+/g, ' ').trim(),
              contentBase64, contentType: 'application/pdf',
            })
          }
        }
      }
    } catch (e) { console.warn('[email] layout approval sheet:', e?.message || e) }
    if (!atts.length && task.fileUrl) {
      const img = await photoAttachment(task.fileUrl, task.fileName)
      if (img) atts.push(img)
    }
    return atts
  }

  // Keyboard layer — Ctrl/Cmd+K or "/" focuses search; Escape walks the stack
  // (composer handles its own Escape; then reading pane, then search query).
  const searchRef = useRef(null)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); searchRef.current?.focus(); return
      }
      const typing = /^(input|textarea|select)$/i.test(e.target?.tagName || '')
      if (e.key === '/' && !typing) { e.preventDefault(); searchRef.current?.focus(); return }
      if (e.key === 'Escape' && !composer) {
        if (attPreview) { setAttPreview(null) }
        else if (reading) { setReading(null); setBrain(null) }
        else if (q) { setQ('') }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [composer, reading, q, attPreview])

  // One task card — shared by the Review queue and semantic search results.
  const renderTaskCard = (t) => (
    <div key={t.key} className="cc-task">
      <button type="button" className="cc-task-x" onClick={() => snooze(t.key)} aria-label="Clear task" title="Clear this task">×</button>
      <div className="cc-task-top">
        <span className={`cc-task-tag cc-tag-${t.type}`}>{t.label}</span>
        <span className="cc-task-ord">{t.orderNumber || 'DRAFT'}</span>
      </div>
      <div className="cc-task-name">{t.name}</div>
      <div className="cc-task-reason">{t.reason}</div>
      <div className="cc-task-actions">
        <button type="button" className="cc-btn cc-btn-primary" onClick={() => openTaskDraft(t)} disabled={!t.email}>Draft</button>
        {!t.email && <span className="cc-task-warn">no email on file</span>}
      </div>
    </div>
  )

  const syncMsgTimer = useRef(null)
  const flashSyncMsg = (text, sticky = false) => {
    setSyncMsg(text)
    if (syncMsgTimer.current) clearTimeout(syncMsgTimer.current)
    if (!sticky) syncMsgTimer.current = setTimeout(() => setSyncMsg(null), 6000)
  }
  useEffect(() => () => { if (syncMsgTimer.current) clearTimeout(syncMsgTimer.current) }, [])
  const sync = async () => {
    setSyncing(true); setSyncMsg(null)
    const res = await syncInbox()
    setSyncing(false)
    if (!res.ok) { flashSyncMsg(`Sync failed — ${res.error || 'error'}`, true); return }
    flashSyncMsg(`Synced — ${res.processed} new message${res.processed === 1 ? '' : 's'}`)
    reload()
  }

  const openThread = async (t) => {
    setReading({ key: t.key, name: t.name, contact: t.contact, customerId: t.customerId, threadKey: t.threadKey, matched: t.matched, junk: t.junk, messageIds: t.messageIds || [], busy: true, messages: [], err: null })
    setBrain(null)
    if (t.unread > 0) {
      markThreadRead({ customerId: t.customerId, threadKey: t.threadKey })
      setThreads(ts => ts.map(x => x.key === t.key ? { ...x, unread: 0 } : x))
    }
    const res = await getMessageThread({ customerId: t.customerId, threadKey: t.threadKey })
    setReading(r => r && r.key === t.key
      ? (res.ok ? { ...r, busy: false, messages: res.messages } : { ...r, busy: false, err: res.error || 'Could not load thread' })
      : r)
    if (t.customerId) {
      const b = await getCustomerBrain(t.customerId)
      setBrain(prev => (b.ok ? { customer: b.customer, orders: b.orders } : prev))
    }
  }

  // Reply headers (to / Re: subject / threading refs) — shared by the manual
  // Reply button and the AI reply drafter.
  const buildReplyComposer = () => {
    if (!reading || !reading.messages.length) return null
    const msgs = reading.messages
    const last = [...msgs].reverse().find(m => m.gmailMessageId) || msgs[msgs.length - 1]
    const lastInbound = [...msgs].reverse().find(m => m.direction === 'inbound')
    const replyTo = fromEmail((lastInbound || last)?.from) || reading.contact || ''
    const subj = (last.subject || '').replace(/^(re:\s*)+/i, '')
    const refs = msgs.map(m => m.gmailMessageId).filter(Boolean)
    return {
      to: replyTo, subject: subj ? `Re: ${subj}` : 'Re:', body: '',
      customerId: reading.customerId || null,
      inReplyTo: last.gmailMessageId || null, references: refs,
      busy: false, error: null, sent: false,
    }
  }
  const replyToThread = () => { const c = buildReplyComposer(); if (c) setComposer(c) }

  // AI reply — sends the live thread + a CRM summary (orders, balances,
  // contract/quote state) to the ai-draft function; opens the composer
  // prefilled. A human always reviews and sends.
  const [aiReplyBusy, setAiReplyBusy] = useState(false)
  const aiReply = async () => {
    const base = buildReplyComposer()
    if (!base || aiReplyBusy) return
    setAiReplyBusy(true)
    const msgs = [...reading.messages].slice(-8).reverse()   // newest first
    const thread = msgs.map(m => ({
      direction: m.direction, from_email: m.from, to_email: m.to,
      subject: m.subject, body: (m.body || '').slice(0, 400),
    }))
    const crmLines = []
    if (brain?.customer) crmLines.push(`Customer: ${properName(customerName(brain.customer))}`)
    else crmLines.push(`Sender: ${reading.name || reading.contact || 'unknown'} (not linked to a CRM customer)`)
    for (const o of (brain?.orders || []).slice(0, 4)) {
      const bal = rowBalanceDue(o)
      crmLines.push(`Order ${o.order_number || 'draft'}: ${String(o.status || '').replace(/_/g, ' ')}`
        + (o.cemetery?.name ? ` · ${o.cemetery.name}` : '')
        + ` · ${o.signed_at ? 'contract signed' : 'contract not signed'}`
        + (o.quote_status ? ` · quote ${o.quote_status}` : '')
        + ` · ${bal > 0 ? `${fmtUSD(bal)} balance due` : 'paid in full'}`)
    }
    const res = await aiDraftEmail({ customerId: reading.customerId || undefined, mode: 'reply', thread, crmLines })
    setAiReplyBusy(false)
    if (!res.ok) { flashSyncMsg(`AI draft failed — ${res.error}`, true); return }
    setComposer({ ...base, subject: res.subject || base.subject, body: res.body || '' })
  }

  const openComposer = () => setComposer({ to: '', subject: '', body: '', busy: false, error: null, sent: false })
  const closeComposer = () => setComposer(c => (c && c.busy ? c : null))
  const send = async () => {
    if (!composer) return
    const to = composer.to.trim(), subject = composer.subject.trim()
    if (!to || !subject || composer.busy) return
    setComposer(c => ({ ...c, busy: true, error: null }))
    // If a sender is chosen, append THEIR signature and tell the backend not to
    // add the shared one; otherwise fall back to the shop signature.
    const sender = senders.find(s => s.id === senderId)
    // The closeout letter carries its own signature block and the review
    // links — no sender / mailbox signature stacks under it.
    const isCloseout = composer.mode === 'closeout'
    const useOwn = !isCloseout && !!sender?.signature_text
    const finalText = useOwn ? `${composer.body ? composer.body + '\n\n' : ''}-- \n${sender.signature_text}` : composer.body
    const res = await sendShopEmail({
      to, subject, text: finalText, includeSignature: !useOwn && !isCloseout,
      html: isCloseout ? completionEmailHtml(composer.body || '') : undefined,
      attachments: (composer.attachments && composer.attachments.length) ? composer.attachments : undefined,
      customerId: composer.customerId || null,
      inReplyTo: composer.inReplyTo || null, references: composer.references || null,
    })
    if (!res.ok) {
      persistFailed([{ id: crypto.randomUUID(), to, subject, body: composer.body || '', error: res.error || 'Send failed', at: new Date().toISOString() }, ...failed])
      setComposer(c => ({ ...c, busy: false, error: res.error || 'Send failed' })); return
    }
    if (composer.draftId) persistDrafts(drafts.filter(d => d.id !== composer.draftId))
    setComposer(c => ({ ...c, busy: false, sent: true }))
    reload()
  }

  return (
    <div className="cc-page">
      <style>{CC_CSS}</style>

      <header className="cc-top">
        <div className="cc-brandwrap">
          <h1 className="cc-title">Email</h1>
          <span className="cc-badge">Command center</span>
        </div>
        <div className="cc-search">
          <span className="cc-search-ic" aria-hidden="true">⌕</span>
          <input
            ref={searchRef}
            className="cc-search-input"
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ('') } }}
            placeholder='Search customers, orders, senders… or ask: "balance due over $500"'
          />
          {q ? <button type="button" className="cc-search-clear" onClick={() => setQ('')} aria-label="Clear search">×</button>
            : <span className="cc-search-kbd" aria-hidden="true">Ctrl K</span>}
        </div>
        <div className="cc-top-actions">
          <button type="button" className="cc-btn" onClick={sync} disabled={syncing || loading}>{syncing ? 'Syncing…' : 'Sync'}</button>
          <button type="button" className="cc-btn" onClick={reload} disabled={loading}>Refresh</button>
          <button type="button" className="cc-btn" onClick={() => setSigModal(true)}>Signatures</button>
          <button type="button" className="cc-btn cc-btn-primary" onClick={openComposer}>Compose</button>
        </div>
      </header>

      {syncMsg && <div className="cc-syncmsg">{syncMsg}</div>}

      <div className={`cc-body${railCollapsed ? ' cc-rail-collapsed' : ''}`}>
        {railCollapsed
          ? <button type="button" className="cc-rail-reopen" onClick={toggleRail} title="Show buckets" aria-label="Show buckets">☰</button>
          : <button type="button" className="cc-rail-collapse" onClick={toggleRail} title="Hide buckets" aria-label="Hide buckets">‹</button>}
        {/* Smart buckets */}
        <aside className="cc-rail">
          {BUCKET_GROUPS.map(g => (
            <div key={g.label} className="cc-rail-group">
              <div className="cc-rail-label">{g.label}</div>
              {g.items.map(item => {
                if (item.soon) return (
                  <div key={item.label} className="cc-brow cc-brow-soon" title="Coming in a later slice">
                    <span className="cc-brow-name">{item.label}</span>
                    <span className="cc-soon">soon</span>
                  </div>
                )
                const isTaskBucket = item.key === 'tasks' || !!item.filter
                const filt = item.key === 'tasks' ? 'all' : (item.filter || null)
                const on = isTaskBucket ? (bucket === 'tasks' && taskFilter === filt) : (bucket === item.key)
                const cnt = item.key === 'tasks' ? activeTasks.length
                  : item.key === 'drafts' ? drafts.length
                    : item.key === 'failed' ? failed.length
                      : item.filter === 'payments' ? ((typeCounts.deposit || 0) + (typeCounts.balance_due || 0))
                        : item.filter ? (typeCounts[item.filter] || 0)
                          : item.key === 'closeout_sent' ? ((msgCounts.closeout_replies || 0) || (msgCounts.closeout_sent || 0))
                            : (msgCounts[item.key] ?? counts[item.key])
                // Closeout emails: the badge turns red and counts the REPLIES
                // while any family has written back; otherwise it counts sends.
                const tone = item.key === 'tasks' ? 'amber'
                  : item.key === 'closeout_sent' ? ((msgCounts.closeout_replies || 0) > 0 ? 'red' : null)
                    : item.tone
                const go = isTaskBucket
                  ? () => { setBucket('tasks'); setTaskFilter(filt); setReading(null); setBrain(null) }
                  : () => { setBucket(item.key); setReading(null); setBrain(null) }
                return (
                  <button key={item.key} type="button" className={`cc-brow${on ? ' on' : ''}`} onClick={go}>
                    {tone && <span className={`cc-dot cc-dot-${tone}`} aria-hidden="true" />}
                    <span className="cc-brow-name">{item.label}</span>
                    {cnt > 0 && <span className={`cc-count${tone ? ` cc-count-${tone}` : ''}`}>{cnt}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </aside>

        {/* Message list */}
        <section className="cc-list">
          <div className="cc-list-head">
            <span className="cc-list-title">{q.trim() ? (semantic ? semantic.label : 'Search results') : (BUCKET_LABEL[bucket] || 'Inbox')}</span>
            <span className="cc-list-sub">{
              q.trim() ? ((semantic || bucket === 'tasks')
                ? `${visibleTasks.length} task${visibleTasks.length === 1 ? '' : 's'}`
                : `${visible.length} match${visible.length === 1 ? '' : 'es'}`)
                : bucket === 'tasks' ? `${visibleTasks.length} task${visibleTasks.length === 1 ? '' : 's'}`
                  : bucket === 'drafts' ? `${drafts.length} draft${drafts.length === 1 ? '' : 's'}`
                    : bucket === 'failed' ? `${failed.length} failed`
                      : loading ? 'Loading…' : `${visible.length} thread${visible.length === 1 ? '' : 's'}`
            }</span>
            {bucket === 'tasks' && (
              <select className="cc-sort" value={taskSort} onChange={e => setTaskSort(e.target.value)} aria-label="Sort tasks">
                <option value="priority">Sort: Priority</option>
                <option value="amount">Sort: Amount due</option>
                <option value="name">Sort: Customer A–Z</option>
                <option value="type">Sort: Task type</option>
              </select>
            )}
          </div>
          {bucket === 'tasks' && activeTasks.length > 0 && (
            <div className="cc-tfilter">
              <button type="button" className={`cc-tchip${taskFilter === 'all' ? ' on' : ''}`} onClick={() => setTaskFilter('all')}>All {activeTasks.length}</button>
              {Object.keys(TASK_TYPE_LABELS).filter(ty => typeCounts[ty]).map(ty => (
                <button type="button" key={ty} className={`cc-tchip${taskFilter === ty ? ' on' : ''}`} onClick={() => setTaskFilter(ty)}>{TASK_TYPE_LABELS[ty]} {typeCounts[ty]}</button>
              ))}
            </div>
          )}
          {bucket === 'photos' && Object.keys(attachKindCounts).length > 0 && (
            <div className="cc-tfilter">
              <button type="button" className={`cc-tchip${attachKind === 'all' ? ' on' : ''}`} onClick={() => setAttachKind('all')}>All</button>
              {Object.keys(ATTACH_KIND_LABELS).filter(k => attachKindCounts[k]).map(k => (
                <button type="button" key={k} className={`cc-tchip${attachKind === k ? ' on' : ''}`} onClick={() => setAttachKind(k)}>{ATTACH_KIND_LABELS[k]} {attachKindCounts[k]}</button>
              ))}
            </div>
          )}
          {err && <div className="cc-error">{err}<div className="cc-error-hint">Make sure the mailbox is connected and the Gmail functions are deployed.</div></div>}
          <div className="cc-list-scroll">
            {(q.trim() && semantic) ? (
              visibleTasks.length === 0 ? (
                <div className="cc-empty">No matching tasks right now.</div>
              ) : visibleTasks.map(renderTaskCard)
            ) : bucket === 'drafts' ? (
              drafts.length === 0 ? <div className="cc-empty">No saved drafts.</div> : drafts.map(d => (
                <div key={d.id} className="cc-sys-card">
                  <div className="cc-sys-top"><span className="cc-sys-subj">{d.subject || '(no subject)'}</span><button type="button" className="cc-sys-x" onClick={() => persistDrafts(drafts.filter(x => x.id !== d.id))} aria-label="Discard draft">×</button></div>
                  <div className="cc-sys-to">To: {d.to || '—'}</div>
                  <div className="cc-sys-body">{(d.body || '').slice(0, 120) || '(empty)'}</div>
                  <div className="cc-task-actions"><button type="button" className="cc-btn cc-btn-primary" onClick={() => resumeDraft(d)}>Resume</button></div>
                </div>
              ))
            ) : bucket === 'failed' ? (
              failed.length === 0 ? <div className="cc-empty">No failed sends.</div> : failed.map(f => (
                <div key={f.id} className="cc-sys-card">
                  <div className="cc-sys-top"><span className="cc-sys-subj">{f.subject || '(no subject)'}</span><button type="button" className="cc-sys-x" onClick={() => persistFailed(failed.filter(x => x.id !== f.id))} aria-label="Dismiss">×</button></div>
                  <div className="cc-sys-to">To: {f.to || '—'}</div>
                  <div className="cc-sys-err">{f.error}</div>
                  <div className="cc-task-actions"><button type="button" className="cc-btn cc-btn-primary" onClick={() => retryFailed(f)}>Retry</button></div>
                </div>
              ))
            ) : bucket === 'tasks' ? (
              visibleTasks.length === 0 ? (
                <div className="cc-empty">No tasks right now — you’re all caught up.</div>
              ) : visibleTasks.map(renderTaskCard)
            ) : loading ? (
              Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="cc-skel-row" aria-hidden="true">
                  <div className="cc-skel cc-skel-line" style={{ width: `${52 + (i % 3) * 14}%` }} />
                  <div className="cc-skel cc-skel-line dim" style={{ width: `${70 - (i % 4) * 9}%` }} />
                </div>
              ))
            ) : visible.length === 0 && !err ? (
              <div className="cc-empty">{q ? 'No threads match your search.' : 'Nothing here.'}</div>
            ) : (
              visible.map(t => (
                <button
                  key={t.key}
                  type="button"
                  className={`cc-row${t.unread > 0 ? ' unread' : ''}${reading?.key === t.key ? ' active' : ''}`}
                  onClick={() => openThread(t)}
                >
                  <div className="cc-row-top">
                    <span className="cc-row-from">
                      {t.unread > 0 && <span className="cc-unread-dot" aria-hidden="true" />}
                      {t.name}
                    </span>
                    <span className="cc-row-date">{emailDate(t.latestDate)}</span>
                  </div>
                  <div className="cc-row-subject">{t.latestSubject || '(no subject)'}</div>
                  <div className="cc-row-bottom">
                    <span className="cc-row-snippet">{t.latestSnippet}</span>
                    {t.orderNumber && <span className="cc-tag">{t.orderNumber}</span>}
                    {t.vendor && <span className="cc-tag cc-tag-vendor-thread">vendor</span>}
                    {!t.matched && !t.vendor && <span className="cc-tag cc-tag-warn">unlinked</span>}
                    {t.closeout && <span className={`cc-tag ${t.closeout.replyAt ? 'cc-tag-unread' : 'cc-tag-closeout'}`}>{t.closeout.replyAt ? 'closeout reply' : 'closeout sent'}</span>}
                    {(t.attachKinds || []).slice(0, 3).map(k => <span key={k} className={`cc-tag cc-tag-att-${k}`}>{ATTACH_KIND_LABELS[k]}</span>)}
                    {t.unread > 0 && <span className="cc-tag cc-tag-unread">{t.unread}</span>}
                  </div>
                </button>
              ))
            )}
          </div>
        </section>

        {/* Reading pane + CRM brain */}
        <section className="cc-detail">
          <div className="cc-read">
            {!reading ? (
              <div className="cc-read-empty">Select a thread to read it here.</div>
            ) : (
              <>
                <div className="cc-read-head">
                  <div>
                    <div className="cc-read-name">{reading.name || 'Conversation'}</div>
                    {reading.contact && <div className="cc-read-contact">{reading.contact}</div>}
                  </div>
                  <div className="cc-read-head-actions">
                    <button type="button" className="cc-btn cc-btn-primary" onClick={replyToThread} disabled={reading.busy}>Reply</button>
                    <button type="button" className="cc-btn cc-btn-ai" onClick={aiReply} disabled={reading.busy || aiReplyBusy} title="Draft a reply from the thread + CRM context — you review before sending">{aiReplyBusy ? 'Drafting…' : 'AI reply'}</button>
                    <button type="button" className="cc-btn" onClick={() => markJunk(reading, !junkOf(reading))}>{junkOf(reading) ? 'Not junk' : 'Mark junk'}</button>
                    <button type="button" className="cc-btn" onClick={() => { setReading(null); setBrain(null) }}>Close</button>
                  </div>
                </div>
                <div className="cc-read-body">
                  {reading.busy ? (
                    <div aria-hidden="true">
                      <div className="cc-skel cc-skel-msg" />
                      <div className="cc-skel cc-skel-msg dim" style={{ width: '85%' }} />
                    </div>
                  ) : reading.err ? (
                    <div className="cc-error">{reading.err}</div>
                  ) : reading.messages.length === 0 ? (
                    <div className="cc-empty">No messages in this thread yet.</div>
                  ) : (
                    reading.messages.map(msg => (
                      <div key={msg.id} className={`cc-msg${msg.direction === 'outbound' ? ' out' : ''}`}>
                        <div className="cc-msg-meta">
                          <span className="cc-msg-from">{msg.direction === 'outbound' ? 'Shevchenko Monuments' : fromName(msg.from)}</span>
                          {msg.subject && <span className="cc-msg-subj">{msg.subject}</span>}
                          <span className="cc-msg-date">{emailDate(msg.date)}</span>
                        </div>
                        <div className="cc-msg-body">{msg.body || '(no text body)'}</div>
                        {(msg.attachments || []).length > 0 && (
                          <div className="cc-msg-attach">
                            {msg.attachments.map((a, i) => {
                              const kind = classifyAttachment(a)
                              const busyKey = `${msg.id}:${i}`
                              return (
                                <button
                                  key={i}
                                  type="button"
                                  className={`cc-msg-attach-chip cc-att-${kind}`}
                                  title={`Open ${ATTACH_KIND_LABELS[kind].toLowerCase()} attachment`}
                                  disabled={attBusy === busyKey}
                                  onClick={async () => {
                                    if (a.url) { setAttPreview({ name: a.displayName || a.filename || 'Attachment', url: a.url, contentType: a.contentType }); return }
                                    setAttBusy(busyKey)
                                    const res = await hydrateEmailAttachment({ messageId: msg.id, idx: i })
                                    setAttBusy(null)
                                    if (!res.ok) { flashSyncMsg(`Attachment failed — ${res.error}`, true); return }
                                    setAttPreview({ name: a.displayName || a.filename || 'Attachment', url: res.url, contentType: a.contentType })
                                  }}
                                >
                                  <span className="cc-att-kind">{ATTACH_KIND_LABELS[kind]}</span>
                                  {attBusy === busyKey ? 'Opening…' : (a.filename || 'attachment')}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>

          <aside className="cc-brain">
            {!reading ? (
              <div className="cc-brain-empty">CRM context appears here.</div>
            ) : !reading.matched ? (
              <div className="cc-brain-pad">
                <div className="cc-brain-warn"><strong>Not linked to a customer.</strong> This email’s sender didn’t match anyone on file.</div>
                <div className="cc-brain-hint">Linking &amp; the full CRM brain arrive with the next slices.</div>
              </div>
            ) : !brain ? (
              <div className="cc-brain-pad" aria-hidden="true">
                <div className="cc-skel cc-skel-avatar" />
                <div className="cc-skel cc-skel-line" style={{ width: '60%' }} />
                <div className="cc-skel cc-skel-line dim" style={{ width: '80%' }} />
              </div>
            ) : (
              <div className="cc-brain-pad">
                <div className="cc-brain-cust">
                  <div className="cc-avatar">{initials(brain.customer)}</div>
                  <div>
                    <div className="cc-brain-name">{brain.customer ? properName(customerName(brain.customer)) : reading.name}</div>
                    <div className="cc-brain-contact">{brain.customer?.email || reading.contact}</div>
                    {brain.customer?.phone_primary && <div className="cc-brain-contact">{brain.customer.phone_primary}</div>}
                  </div>
                </div>

                {brainWarnings(brain).length > 0 && (
                  <div className="cc-brain-sec">
                    <div className="cc-brain-seclabel">Warnings</div>
                    {brainWarnings(brain).map((w, i) => (
                      <div key={i} className={`cc-warn cc-warn-${w.tone}`}>{w.text}</div>
                    ))}
                  </div>
                )}

                <div className="cc-brain-sec">
                  <div className="cc-brain-seclabel">Orders · {brain.orders.length}</div>
                  {brain.orders.length === 0 ? (
                    <div className="cc-brain-hint">No orders on file.</div>
                  ) : brain.orders.slice(0, 4).map(o => {
                    const si = statusInfo(o.status)
                    const bal = rowBalanceDue(o)
                    return (
                      <div key={o.id} className="cc-order">
                        <div className="cc-order-top">
                          <span className="cc-order-num">#{o.order_number || 'DRAFT'}</span>
                          <span className="cc-order-status" style={{ '--sc': si?.color || '#8a8a85' }}>{si?.label || o.status}</span>
                        </div>
                        {o.cemetery?.name && <div className="cc-order-cem">{o.cemetery.name}</div>}
                        <div className="cc-order-chips">
                          <span className={`cc-schip ${o.signed_at ? 'ok' : 'mut'}`}>{o.signed_at ? 'Contract signed' : 'Not signed'}</span>
                          {o.quote_status && <span className="cc-schip mut">Quote: {o.quote_status}</span>}
                          <span className={`cc-schip ${bal > 0 ? 'amber' : 'ok'}`}>{bal > 0 ? `${fmtUSD(bal)} due` : 'Paid'}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </aside>
        </section>
      </div>

      {/* Compose / reply modal */}
      {composer && (
        <div className="cc-modal-overlay" onClick={closeComposer}>
          <div
            className="cc-composer"
            onClick={e => e.stopPropagation()}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.stopPropagation(); closeComposer() }
              else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !composer.sent) send()
            }}
          >
            <div className="cc-composer-title">{composer.inReplyTo ? 'Reply' : composer.draftId ? 'Draft' : 'New email'}</div>
            {composer.sent ? (
              <>
                <div className="cc-ok">✓ Sent to {composer.to}</div>
                <div className="cc-composer-actions">
                  <button type="button" className="cc-btn cc-btn-primary" onClick={() => setComposer(null)}>Done</button>
                </div>
              </>
            ) : (
              <>
                {senders.length > 0 && (
                  <label className="cc-field"><span>From (signs as)</span>
                    <select className="cc-input" value={senderId} onChange={e => { setSenderId(e.target.value); try { localStorage.setItem('cc_sender', e.target.value) } catch { /* ignore */ } }}>
                      {senders.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select></label>
                )}
                <label className="cc-field"><span>To</span>
                  <input type="email" className="cc-input" value={composer.to} onChange={e => setComposer(c => ({ ...c, to: e.target.value }))} placeholder="recipient@example.com" /></label>
                <label className="cc-field"><span>Subject</span>
                  <input type="text" className="cc-input" value={composer.subject} onChange={e => setComposer(c => ({ ...c, subject: e.target.value }))} placeholder="Subject" /></label>
                <label className="cc-field"><span>Message</span>
                  <textarea className="cc-input" rows={8} value={composer.body} onChange={e => setComposer(c => ({ ...c, body: e.target.value }))} placeholder="Write your message…" /></label>
                {composer.attaching && <div className="cc-attach-note">Attaching file…</div>}
                {(composer.attachments || []).length > 0 && (
                  <div className="cc-attach-row">
                    {composer.attachments.map((a, i) => (
                      <span key={i} className="cc-attach-chip">{a.filename}<button type="button" onClick={() => setComposer(c => ({ ...c, attachments: c.attachments.filter((_, j) => j !== i) }))} aria-label="Remove attachment">×</button></span>
                    ))}
                  </div>
                )}
                {(() => {
                  const sender = senders.find(s => s.id === senderId)
                  const sig = sender?.signature_text || signature
                  if (!sig) return null
                  return (
                    <div className="cc-sig">
                      <div className="cc-sig-label">Signature — {sender ? sender.name : 'shop'} · added automatically</div>
                      <div className="cc-sig-body">{sig}</div>
                    </div>
                  )
                })()}
                {composer.error && <div className="cc-error">{composer.error}</div>}
                <div className="cc-composer-actions">
                  <button type="button" className="cc-btn" onClick={closeComposer} disabled={composer.busy}>Cancel</button>
                  <button type="button" className="cc-btn" onClick={saveDraft} disabled={composer.busy}>Save draft</button>
                  <button type="button" className="cc-btn cc-btn-primary" onClick={send} disabled={composer.busy || !composer.to.trim() || !composer.subject.trim()}>{composer.busy ? 'Sending…' : 'Send'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* In-app attachment preview — no downloads, no popup blockers */}
      {attPreview && (
        <div className="cc-modal-overlay" onClick={() => setAttPreview(null)}>
          <div className="cc-att-preview" onClick={e => e.stopPropagation()}>
            <div className="cc-att-preview-head">
              <span className="cc-att-preview-name">{attPreview.name}</span>
              <a className="cc-btn" href={attPreview.url} target="_blank" rel="noopener noreferrer">Open full size</a>
              <button type="button" className="cc-btn" onClick={() => setAttPreview(null)}>Close</button>
            </div>
            {/^image\//i.test(attPreview.contentType || '') ? (
              <img className="cc-att-preview-img" src={attPreview.url} alt={attPreview.name} />
            ) : /pdf/i.test(attPreview.contentType || '') ? (
              <iframe className="cc-att-preview-frame" src={attPreview.url} title={attPreview.name} />
            ) : (
              <div className="cc-att-preview-other">No inline preview for this file type — use “Open full size”.</div>
            )}
          </div>
        </div>
      )}

      {sigModal && (
        <SignaturesModal
          senders={senders}
          onClose={() => setSigModal(false)}
          onSaved={() => getEmailSenders().then(setSenders)}
        />
      )}
    </div>
  )
}

// Signatures settings — each person edits + saves their own signature. Local
// draft state so edits are live; Save persists via saveEmailSender.
function SignaturesModal({ senders, onClose, onSaved }) {
  const [items, setItems] = useState(() => senders.map(s => ({ ...s })))
  const [savingId, setSavingId] = useState(null)
  const [msg, setMsg] = useState(null)
  const setField = (id, k, v) => setItems(its => its.map(s => (s.id === id ? { ...s, [k]: v } : s)))
  const save = async (s) => {
    setSavingId(s.id); setMsg(null)
    const res = await saveEmailSender({ id: s.id, name: s.name, title: s.title, phone: s.phone, reply_to: s.reply_to, signature_text: s.signature_text })
    setSavingId(null)
    if (!res.ok) { setMsg({ id: s.id, text: res.error || 'Save failed', ok: false }); return }
    setMsg({ id: s.id, text: 'Saved', ok: true })
    onSaved?.()
  }
  return (
    <div className="cc-modal-overlay" onClick={onClose}>
      <div className="cc-composer cc-sig-modal" onClick={e => e.stopPropagation()}>
        <div className="cc-composer-title">Signatures</div>
        <div className="cc-sig-hint">Each person edits and saves their own signature. It’s added automatically when they’re the sender.</div>
        {items.length === 0 ? (
          <div className="cc-empty">No senders yet — apply the email_senders migration in Supabase.</div>
        ) : items.map(s => (
          <div key={s.id} className="cc-sender-edit">
            <div className="cc-sender-head">
              <span className="cc-sender-name">{s.name}</span>
              <input className="cc-input cc-sender-title" value={s.title || ''} onChange={e => setField(s.id, 'title', e.target.value)} placeholder="Title (e.g. Family Care)" />
            </div>
            <textarea className="cc-input" rows={4} value={s.signature_text || ''} onChange={e => setField(s.id, 'signature_text', e.target.value)} placeholder="Email signature…" />
            <div className="cc-sender-actions">
              {msg?.id === s.id && <span className={msg.ok ? 'cc-sender-ok' : 'cc-sender-err'}>{msg.ok ? '✓ ' : ''}{msg.text}</span>}
              <button type="button" className="cc-btn cc-btn-primary" onClick={() => save(s)} disabled={savingId === s.id}>{savingId === s.id ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        ))}
        <div className="cc-composer-actions"><button type="button" className="cc-btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  )
}

function initials(c) {
  if (!c) return '—'
  const a = (c.first_name || '').trim()[0] || ''
  const b = (c.last_name || '').trim()[0] || ''
  return (a + b).toUpperCase() || '—'
}

// Warnings for the CRM brain — computed from the customer + their orders.
function brainWarnings(brain) {
  const out = []
  if (!brain?.customer?.email) out.push({ tone: 'red', text: 'No customer email on file' })
  const open = (brain?.orders || []).length
  if (open > 1) out.push({ tone: 'amber', text: `Customer has ${open} orders` })
  const due = (brain?.orders || []).reduce((s, o) => s + rowBalanceDue(o), 0)
  if (due > 0) out.push({ tone: 'amber', text: `${fmtUSD(due)} balance due` })
  return out
}

const CC_CSS = `
  .cc-page { background: var(--sb-canvas, #F7F6F3); min-height: 100%; padding: 20px 0 48px; color: #2A2118; }
  .cc-top { display: flex; align-items: center; gap: 14px; padding: 0 28px 14px; }
  .cc-brandwrap { display: flex; align-items: baseline; gap: 9px; flex-shrink: 0; }
  .cc-title { font-family: var(--sb-font-display, 'Fraunces', Georgia, serif); font-size: 28px; font-weight: 600; margin: 0; letter-spacing: -0.01em; }
  .cc-badge { font-size: 11px; font-weight: 600; color: #876307; background: rgba(154,114,9,0.1); border-radius: 999px; padding: 3px 10px; }
  .cc-search { flex: 1; display: flex; align-items: center; gap: 8px; background: #fff; border: 0.5px solid #E2D8C6; border-radius: 10px; padding: 9px 13px; min-width: 0; }
  .cc-search-ic { color: #8a8a85; font-size: 16px; }
  .cc-search-input { flex: 1; border: none; outline: none; font: inherit; font-size: 14px; background: none; color: #2A2118; min-width: 0; }
  .cc-search-clear { border: none; background: none; color: #8a8a85; font-size: 18px; cursor: pointer; line-height: 1; padding: 0 2px; }
  .cc-top-actions { display: flex; gap: 8px; flex-shrink: 0; }
  .cc-btn { font: inherit; font-size: 13px; font-weight: 500; padding: 8px 14px; border-radius: 8px; border: 0.5px solid #d8d6d1; background: #fff; color: #222; cursor: pointer; }
  .cc-btn:hover:not(:disabled) { background: #f4f2ee; }
  .cc-btn:disabled { opacity: 0.5; cursor: default; }
  .cc-btn-primary { background: #9A7209; border-color: #9A7209; color: #fff; }
  .cc-btn-primary:hover:not(:disabled) { background: #876307; }
  .cc-btn-ai { border-color: rgba(154,114,9,0.45); color: #876307; background: rgba(154,114,9,0.06); }
  .cc-btn-ai:hover:not(:disabled) { background: rgba(154,114,9,0.14); }
  .cc-chips { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; padding: 0 28px 12px; }
  .cc-chips-lead { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #8a8a85; font-weight: 600; }
  .cc-chip { font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 7px; border: 0.5px solid #E2D8C6; background: #fff; color: #444; cursor: pointer; }
  .cc-chip:hover { background: #faf8f4; border-color: #9A7209; }
  .cc-syncmsg { margin: 0 28px 12px; font-size: 12.5px; color: #876307; background: rgba(154,114,9,0.07); border: 0.5px solid rgba(154,114,9,0.25); border-radius: 8px; padding: 8px 12px; }

  .cc-body { position: relative; display: grid; grid-template-columns: 210px 340px 1fr; gap: 0; margin: 0 28px; background: #fff; border: 0.5px solid #E2D8C6; border-radius: 14px; overflow: hidden; }
  @media (max-width: 1100px) { .cc-body { grid-template-columns: 190px 300px 1fr; } }
  .cc-body.cc-rail-collapsed { grid-template-columns: 0 340px 1fr; }
  @media (max-width: 1100px) { .cc-body.cc-rail-collapsed { grid-template-columns: 0 300px 1fr; } }
  .cc-rail-collapsed .cc-rail { overflow: hidden; padding: 0; }
  .cc-rail-collapse { position: absolute; top: 8px; left: 178px; z-index: 6; width: 22px; height: 22px; border-radius: 6px; border: none; background: rgba(255,255,255,0.1); color: #cfc9bf; font-size: 15px; line-height: 1; cursor: pointer; }
  .cc-rail-collapse:hover { background: rgba(255,255,255,0.2); color: #fff; }
  @media (max-width: 1100px) { .cc-rail-collapse { left: 158px; } }
  .cc-rail-reopen { position: absolute; top: 12px; left: 10px; z-index: 20; width: 30px; height: 30px; border-radius: 7px; border: 0.5px solid #E2D8C6; background: #fff; color: #444; font-size: 14px; cursor: pointer; }
  .cc-rail-reopen:hover { background: #f4f2ee; }
  .cc-rail-collapsed .cc-list-head { padding-left: 50px; }

  .cc-rail { background: #0F1419; padding: 8px 8px 16px; max-height: calc(100vh - 210px); overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(230,185,85,0.5) rgba(255,255,255,0.06); }
  .cc-rail::-webkit-scrollbar { width: 9px; }
  .cc-rail::-webkit-scrollbar-track { background: rgba(255,255,255,0.05); }
  .cc-rail::-webkit-scrollbar-thumb { background: rgba(230,185,85,0.45); border-radius: 5px; border: 2px solid #0F1419; }
  .cc-rail::-webkit-scrollbar-thumb:hover { background: rgba(230,185,85,0.7); }
  .cc-rail-group { margin-bottom: 4px; }
  .cc-rail-label { font-size: 10px; letter-spacing: 0.09em; text-transform: uppercase; color: #8a8272; padding: 11px 10px 4px; font-weight: 600; }
  .cc-brow { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; font: inherit; font-size: 12.5px; color: #d8d2c6; background: none; border: none; border-radius: 8px; padding: 7px 10px; cursor: pointer; }
  .cc-brow:hover { background: rgba(255,255,255,0.05); }
  .cc-brow.on { background: rgba(184,134,11,0.18); color: #fff; }
  .cc-brow-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cc-brow-soon { cursor: default; color: #6f6a5f; }
  .cc-brow-soon:hover { background: none; }
  .cc-soon { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.06em; color: #6f6a5f; border: 0.5px solid #33302a; border-radius: 5px; padding: 1px 5px; }
  .cc-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
  .cc-dot-amber { background: #d9a441; } .cc-dot-red { background: #d76d63; }
  .cc-count { font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: rgba(255,255,255,0.09); color: #cfc9bf; }
  .cc-count-amber { background: rgba(183,121,31,0.28); color: #e9b45f; }
  .cc-count-red { background: rgba(179,38,30,0.28); color: #e79892; }

  .cc-list { border-left: 0.5px solid #ECE3D2; border-right: 0.5px solid #ECE3D2; display: flex; flex-direction: column; min-width: 0; }
  .cc-list-head { display: flex; align-items: baseline; gap: 8px; padding: 13px 16px 10px; border-bottom: 0.5px solid #ECE3D2; }
  .cc-sort { margin-left: auto; font: inherit; font-size: 12px; padding: 4px 8px; border-radius: 7px; border: 0.5px solid #E2D8C6; background: #fff; color: #444; cursor: pointer; }
  .cc-tfilter { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 16px; border-bottom: 0.5px solid #f1efeb; }
  .cc-tchip { font: inherit; font-size: 11.5px; padding: 3px 10px; border-radius: 999px; border: 0.5px solid #E2D8C6; background: #fff; color: #6b6256; cursor: pointer; }
  .cc-tchip:hover { background: #faf8f4; }
  .cc-tchip.on { background: #0F1419; border-color: #0F1419; color: #fff; }
  .cc-list-title { font-size: 15px; font-weight: 600; }
  .cc-list-sub { font-size: 12px; color: #8a8a85; margin-left: 8px; }
  .cc-list-scroll { overflow-y: auto; max-height: calc(100vh - 258px); }
  .cc-row { display: block; width: 100%; text-align: left; font: inherit; background: none; border: none; border-bottom: 0.5px solid #f1efeb; padding: 11px 16px; cursor: pointer; }
  .cc-row:hover { background: #faf8f4; }
  .cc-row.active { background: rgba(154,114,9,0.06); }
  .cc-row.unread { background: #fffdf7; }
  .cc-row-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .cc-row-from { font-size: 13.5px; color: #222; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cc-row.unread .cc-row-from, .cc-row.unread .cc-row-subject { font-weight: 700; }
  .cc-unread-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #9A7209; margin-right: 6px; vertical-align: middle; }
  .cc-row-date { font-size: 11.5px; color: #8a8a85; flex-shrink: 0; }
  .cc-row-subject { font-size: 13px; color: #333; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cc-row-bottom { display: flex; align-items: center; gap: 6px; margin-top: 3px; }
  .cc-row-snippet { font-size: 12px; color: #8a8a85; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
  .cc-tag { font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 5px; background: #f1efeb; color: #7a7468; flex-shrink: 0; }
  .cc-tag-warn { background: rgba(179,38,30,0.08); color: #b3261e; }
  .cc-tag-unread { background: #9A7209; color: #fff; }
  .cc-tag-vendor-thread { background: rgba(29,158,117,0.12); color: #0f6e56; }

  .cc-detail { display: flex; min-width: 0; }
  .cc-read { flex: 1; min-width: 0; display: flex; flex-direction: column; max-height: calc(100vh - 210px); }
  .cc-read-empty, .cc-brain-empty { color: #8a8a85; font-size: 14px; padding: 70px 22px; text-align: center; margin: auto; }
  .cc-read-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 0.5px solid #ECE3D2; }
  .cc-read-name { font-size: 15px; font-weight: 600; }
  .cc-read-contact { font-size: 12.5px; color: #8a7f6c; margin-top: 2px; }
  .cc-read-head-actions { display: flex; gap: 8px; }
  .cc-read-body { padding: 6px 18px 18px; overflow-y: auto; flex: 1; }
  .cc-msg { padding: 13px 0; border-bottom: 0.5px solid #f1efeb; }
  .cc-msg.out { background: #faf7f1; margin: 0 -18px; padding: 13px 18px; }
  .cc-msg-meta { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; margin-bottom: 6px; }
  .cc-msg-from { font-size: 13px; font-weight: 600; }
  .cc-msg-subj { font-size: 12px; color: #8a7f6c; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .cc-msg-date { font-size: 11.5px; color: #8a8a85; margin-left: auto; }
  .cc-msg-body { font-size: 13.5px; color: #333; white-space: pre-wrap; word-break: break-word; line-height: 1.5; }
  .cc-msg-attach { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .cc-msg-attach-chip { font: inherit; font-size: 11.5px; color: #876307; background: rgba(154,114,9,0.1); border: 0.5px solid rgba(154,114,9,0.25); border-radius: 7px; padding: 4px 9px; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .cc-msg-attach-chip:hover:not(:disabled) { background: rgba(154,114,9,0.18); text-decoration: underline; }
  .cc-msg-attach-chip:disabled { opacity: 0.6; cursor: default; }
  .cc-att-kind { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; padding: 1px 5px; border-radius: 4px; background: rgba(0,0,0,0.06); }
  .cc-msg-attach-chip.cc-att-contract { color: #993c1d; background: rgba(216,90,48,0.08); border-color: rgba(216,90,48,0.3); }
  .cc-msg-attach-chip.cc-att-payment { color: #1f7a3d; background: rgba(31,122,61,0.08); border-color: rgba(31,122,61,0.3); }
  .cc-msg-attach-chip.cc-att-permit { color: #5a3aa8; background: rgba(107,70,193,0.08); border-color: rgba(107,70,193,0.3); }
  .cc-msg-attach-chip.cc-att-layout { color: #99355a; background: rgba(212,83,126,0.08); border-color: rgba(212,83,126,0.3); }
  .cc-msg-attach-chip.cc-att-document { color: #52616e; background: rgba(82,97,110,0.08); border-color: rgba(82,97,110,0.3); }
  .cc-tag-att-photo { background: rgba(154,114,9,0.12); color: #876307; }
  .cc-tag-att-contract { background: rgba(216,90,48,0.12); color: #993c1d; }
  .cc-tag-att-payment { background: rgba(31,122,61,0.1); color: #1f7a3d; }
  .cc-tag-att-permit { background: rgba(107,70,193,0.12); color: #5a3aa8; }
  .cc-tag-att-layout { background: rgba(212,83,126,0.1); color: #99355a; }
  .cc-tag-att-document { background: rgba(82,97,110,0.1); color: #52616e; }
  .cc-att-preview { background: #fff; border-radius: 14px; padding: 16px; width: min(860px, 94vw); max-height: 92vh; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 12px 48px rgba(0,0,0,0.25); }
  .cc-att-preview-head { display: flex; align-items: center; gap: 10px; }
  .cc-att-preview-name { flex: 1; font-size: 14px; font-weight: 600; color: #222; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cc-att-preview-img { max-width: 100%; max-height: 76vh; object-fit: contain; border-radius: 10px; align-self: center; }
  .cc-att-preview-frame { width: 100%; height: 76vh; border: 0.5px solid #E2D8C6; border-radius: 10px; background: #f6f4ef; }
  .cc-att-preview-other { padding: 40px 0; text-align: center; color: #8a8a85; font-size: 13.5px; }

  .cc-brain { width: 288px; flex-shrink: 0; border-left: 0.5px solid #ECE3D2; background: #FCFAF6; max-height: calc(100vh - 210px); overflow-y: auto; }
  @media (max-width: 1100px) { .cc-brain { width: 240px; } }
  .cc-brain-pad { padding: 14px 15px; }
  .cc-brain-cust { display: flex; align-items: center; gap: 10px; padding-bottom: 12px; border-bottom: 0.5px solid #ECE3D2; }
  .cc-avatar { width: 36px; height: 36px; border-radius: 50%; background: rgba(154,114,9,0.1); color: #876307; font-weight: 700; font-size: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .cc-brain-name { font-size: 13.5px; font-weight: 600; }
  .cc-brain-contact { font-size: 11.5px; color: #8a7f6c; }
  .cc-brain-sec { padding: 12px 0; border-bottom: 0.5px solid #ECE3D2; }
  .cc-brain-seclabel { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #9a8a5e; font-weight: 700; margin-bottom: 7px; }
  .cc-brain-hint { font-size: 11.5px; color: #8a8a85; }
  .cc-warn { font-size: 11.5px; border-radius: 7px; padding: 6px 8px; margin-bottom: 5px; }
  .cc-warn-red { color: #b3261e; background: rgba(179,38,30,0.07); }
  .cc-warn-amber { color: #8a5a12; background: rgba(183,121,31,0.13); }
  .cc-brain-warn { font-size: 12px; color: #8a5a12; background: rgba(183,121,31,0.12); border-radius: 8px; padding: 9px 10px; margin-bottom: 8px; }
  .cc-order { padding: 9px 0; border-bottom: 0.5px solid #f1efeb; }
  .cc-order:last-child { border-bottom: none; }
  .cc-order-top { display: flex; justify-content: space-between; align-items: center; }
  .cc-order-num { font-size: 12.5px; font-weight: 600; font-family: ui-monospace, monospace; }
  .cc-order-status { font-size: 10.5px; font-weight: 600; padding: 1px 7px; border-radius: 5px; color: var(--sc); background: color-mix(in srgb, var(--sc) 12%, transparent); }
  .cc-order-cem { font-size: 11.5px; color: #8a7f6c; margin: 2px 0 5px; }
  .cc-order-chips { display: flex; gap: 5px; flex-wrap: wrap; }
  .cc-schip { font-size: 10.5px; font-weight: 500; padding: 2px 7px; border-radius: 5px; }
  .cc-schip.ok { background: rgba(31,122,61,0.1); color: #1f7a3d; }
  .cc-schip.amber { background: rgba(183,121,31,0.13); color: #8a5a12; }
  .cc-schip.mut { background: #f1efeb; color: #7a7468; }

  .cc-empty { color: #8a8a85; font-size: 13.5px; padding: 34px 0; text-align: center; }
  .cc-search-kbd { font-size: 10.5px; font-weight: 600; color: #a89f8d; border: 0.5px solid #E2D8C6; border-radius: 5px; padding: 1px 6px; letter-spacing: 0.04em; flex-shrink: 0; }
  .cc-skel { border-radius: 6px; background: linear-gradient(90deg, #efece6 25%, #f7f5f1 50%, #efece6 75%); background-size: 200% 100%; animation: cc-shimmer 1.4s ease infinite; }
  .cc-skel.dim { opacity: 0.6; }
  .cc-skel-row { padding: 13px 16px; border-bottom: 0.5px solid #EFEAE0; }
  .cc-skel-line { height: 11px; margin: 5px 0; }
  .cc-skel-avatar { width: 38px; height: 38px; border-radius: 50%; margin-bottom: 12px; }
  .cc-skel-msg { height: 74px; margin: 12px 0; border-radius: 12px; }
  @keyframes cc-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
  .cc-btn:focus-visible, .cc-brow:focus-visible, .cc-row:focus-visible, .cc-tchip:focus-visible, .cc-search-input:focus-visible {
    outline: 2px solid rgba(154,114,9,0.55); outline-offset: 1px; border-radius: 8px;
  }
  .cc-error { font-size: 13px; color: #b3261e; background: rgba(179,38,30,0.06); border: 0.5px solid rgba(179,38,30,0.3); border-radius: 8px; padding: 10px 12px; margin: 12px 16px; }
  .cc-error-hint { font-size: 12px; color: #8a8a85; margin-top: 4px; }

  .cc-modal-overlay { position: fixed; inset: 0; background: rgba(15,20,25,0.5); display: flex; align-items: center; justify-content: center; z-index: 1000; }
  .cc-composer { background: #fff; border-radius: 12px; padding: 22px; width: min(560px, 94vw); box-shadow: 0 12px 48px rgba(0,0,0,0.2); }
  .cc-composer-title { font-size: 16px; font-weight: 600; margin-bottom: 14px; }
  .cc-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
  .cc-field > span { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #8a8a85; font-weight: 600; }
  .cc-input { width: 100%; box-sizing: border-box; font: inherit; font-size: 13.5px; padding: 9px 12px; border-radius: 8px; border: 0.5px solid #d8d6d1; resize: vertical; }
  .cc-input:focus-visible { outline: 2px solid #9A7209; outline-offset: 1px; }
  .cc-composer-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
  .cc-sig { margin-top: 4px; padding: 10px 12px; background: #faf7f1; border: 0.5px solid #ece3d2; border-radius: 8px; }
  .cc-sig-label { font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.07em; color: #9a8a5e; font-weight: 700; margin-bottom: 4px; }
  .cc-sig-body { font-size: 12.5px; color: #6b6256; white-space: pre-wrap; line-height: 1.45; }
  .cc-ok { font-size: 13px; color: #1f7a3d; background: rgba(31,122,61,0.07); border: 0.5px solid rgba(31,122,61,0.3); border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; }
  .cc-attach-note { font-size: 12px; color: #8a8a85; margin: 4px 0 8px; }
  .cc-attach-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 10px; }
  .cc-attach-chip { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #876307; background: rgba(154,114,9,0.1); border: 0.5px solid rgba(154,114,9,0.25); border-radius: 7px; padding: 5px 10px; }
  .cc-attach-chip button { border: none; background: none; color: #9a8a5e; font-size: 15px; line-height: 1; cursor: pointer; padding: 0; }
  .cc-attach-chip button:hover { color: #b3261e; }
  .cc-sig-modal { max-height: 86vh; overflow-y: auto; width: min(620px, 95vw); }
  .cc-sig-hint { font-size: 12px; color: #8a8a85; margin-bottom: 14px; }
  .cc-sender-edit { border: 0.5px solid #ece3d2; border-radius: 10px; padding: 12px; margin-bottom: 12px; }
  .cc-sender-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
  .cc-sender-name { font-size: 14px; font-weight: 700; min-width: 84px; }
  .cc-sender-title { flex: 1; }
  .cc-sender-actions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 8px; }
  .cc-sender-ok { font-size: 12px; color: #1f7a3d; }
  .cc-sender-err { font-size: 12px; color: #b3261e; }
  .cc-task { position: relative; border-bottom: 0.5px solid #f1efeb; padding: 12px 16px; }
  .cc-task:hover { background: #faf8f4; }
  .cc-task-x { position: absolute; top: 8px; right: 10px; border: none; background: none; color: #b3aea2; font-size: 18px; line-height: 1; cursor: pointer; padding: 2px 6px; border-radius: 6px; }
  .cc-task-x:hover { color: #b3261e; background: rgba(179,38,30,0.07); }
  .cc-task-top { display: flex; align-items: center; gap: 8px; margin-bottom: 5px; }
  .cc-task-tag { font-size: 10.5px; font-weight: 700; padding: 2px 8px; border-radius: 6px; text-transform: uppercase; letter-spacing: 0.04em; }
  .cc-tag-balance_due { background: rgba(183,121,31,0.14); color: #8a5a12; }
  .cc-tag-followup { background: rgba(37,99,235,0.1); color: #1f52a8; }
  .cc-tag-closeout { background: rgba(31,122,61,0.1); color: #1f7a3d; }
  .cc-tag-deposit { background: rgba(154,114,9,0.14); color: #876307; }
  .cc-tag-permit { background: rgba(107,70,193,0.12); color: #5a3aa8; }
  .cc-tag-layout { background: rgba(212,83,126,0.1); color: #99355a; }
  .cc-tag-vendor { background: rgba(29,158,117,0.12); color: #0f6e56; }
  .cc-tag-contract { background: rgba(216,90,48,0.12); color: #993c1d; }
  .cc-tag-quote { background: rgba(83,74,183,0.1); color: #3c3489; }
  .cc-tag-install { background: rgba(14,116,144,0.1); color: #0e7490; }
  .cc-tag-photo { background: rgba(154,114,9,0.12); color: #876307; }
  .cc-task-ord { margin-left: auto; margin-right: 22px; font-family: ui-monospace, monospace; font-size: 11.5px; color: #8a8a85; }
  .cc-task-name { font-size: 14px; font-weight: 600; }
  .cc-task-reason { font-size: 12.5px; color: #6b6256; margin: 2px 0 9px; }
  .cc-task-actions { display: flex; align-items: center; gap: 7px; }
  .cc-task-actions .cc-btn { padding: 6px 12px; }
  .cc-task-warn { font-size: 11px; color: #b3261e; }
  .cc-sys-card { border-bottom: 0.5px solid #f1efeb; padding: 12px 16px; }
  .cc-sys-card:hover { background: #faf8f4; }
  .cc-sys-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .cc-sys-subj { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cc-sys-x { border: none; background: none; color: #b3aea2; font-size: 17px; line-height: 1; cursor: pointer; padding: 0 4px; }
  .cc-sys-x:hover { color: #b3261e; }
  .cc-sys-to { font-size: 12px; color: #8a8a85; margin: 2px 0; }
  .cc-sys-body { font-size: 12.5px; color: #6b6256; margin-bottom: 9px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cc-sys-err { font-size: 12px; color: #b3261e; background: rgba(179,38,30,0.07); border-radius: 6px; padding: 5px 8px; margin: 4px 0 9px; }
`
