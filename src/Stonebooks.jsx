// =============================================================================
// 📚 Stonebooks — Staff app shell
// =============================================================================
// Top-level Stonebooks component. Owns:
//   - Auth gate (shows login when not signed in)
//   - Theme + design-token injection
//   - Sidebar navigation with profile photo + display name
//   - Tab routing (Today / Customers / Orders / Calendar / Reports / Settings)
//   - Sales Mode launch (lives inside Stonebooks)
// =============================================================================

import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react'
import {
  getUser, signInWithPassword, signInWithMagicLink, signOut,
  onAuthStateChange, updatePassword,
} from './lib/auth'
import { buildThemeCSS, loadTheme, saveTheme } from './lib/stonebooksTheme'
import { getUserSettings, upsertUserSettings, uploadProfilePhoto, fmtUSD, getEmailSignature, saveEmailSignature, getDueOpenTaskCount, getJobLinkIds, countOpenHotListItems, getCloseoutReplyCount } from './lib/stonebooksData'
import { loadSalesOptions } from './lib/salesOptions'
import { loadEmployees, getActiveEmployees } from './lib/employees'
import { redeemFieldLinkIfPresent } from './field/fieldLink'
import { getActiveStaffUser, setActiveStaffUser } from './lib/stonebooksData'
import { setSelectedHub } from './lib/workspaceState'
import SalesOptionsSettings from './components/SalesOptionsSettings'
import FieldAppSettings from './components/FieldAppSettings'
import StaffSettings from './components/StaffSettings'
import { getMyPartnerContext, getTradeUpdatesCount } from './lib/vendorsData'
// Sprint J1-P1 Today Commit B — Today extracted to its own file as part of
// the sectioning refactor. Stonebooks.jsx no longer holds Today's UI.
import TodayTab from './TodayTab'

// ── Code-split tabs (perf pass 2026-07-15) ──────────────────────────────────
// Every tab except Today (the landing surface) loads on first visit instead
// of shipping in the entry bundle — the app was one ~2MB chunk before this.
// loadPricingConfig moved to a dynamic import for the same reason: it drags
// the ~1MB orderRates chunk, which now rides with the tabs that price things.
const SalesMode = lazy(() => import('./SalesMode'))
const CemeteryOrderWizard = lazy(() => import('./CemeteryOrderWizard'))
const CustomersTab = lazy(() => import('./CustomersTab'))
const OrdersTab = lazy(() => import('./OrdersTab'))
const CemeteryOrdersTab = lazy(() => import('./CemeteryOrdersTab'))
const JobsTab = lazy(() => import('./JobsTab'))
const PermitBuilderTab = lazy(() => import('./PermitBuilderTab'))
const CemeteriesTab = lazy(() => import('./CemeteriesTab'))
const CalendarTab = lazy(() => import('./CalendarTab'))
const SchedulerTab = lazy(() => import('./SchedulerTab'))
const ReportsTab = lazy(() => import('./ReportsTab'))
const PaymentsTab = lazy(() => import('./PaymentsTab'))
const AccountingTab = lazy(() => import('./AccountingTab'))
const VendorsTab = lazy(() => import('./VendorsTab'))
const InventoryTab = lazy(() => import('./InventoryTab'))
const EmailTab = lazy(() => import('./EmailTab'))
const FixLog = lazy(() => import('./FixLog'))
const ReconciliationTab = lazy(() => import('./ReconciliationTab'))
const OrderForm = lazy(() => import('./OrderForm'))
const PricingSettings = lazy(() => import('./components/PricingSettings'))
const HotListTab = lazy(() => import('./HotListTab'))
// INQUIRIES-1 (2026-10-08): website form submissions get their own tab.
const InquiriesTab = lazy(() => import('./InquiriesTab'))
const TeamMeetingTab = lazy(() => import('./TeamMeetingTab'))
// QUOTE-GEN (2026-10-16): Tools → Quote Generator (sheet math + the supplier books).
const QuoteGeneratorTab = lazy(() => import('./QuoteGeneratorTab'))
const StorageSettings = lazy(() => import('./components/StorageSettings'))
const CatalogIntakeSettings = lazy(() => import('./components/CatalogIntakeSettings'))

const TabFallback = () => <div className="sb-loading">Loading…</div>

// Stonebooks v2 — Workspace transition W-0 + W-1. The Command Surface is the
// first keystone primitive: a ⌘K / Ctrl+K / "/" overlay that finds entities
// and dispatches actions via the sb:cmd event bus. Lives ABOVE the existing
// tabbed app and dispatches commands the shell routes to the existing nav /
// drill-in mechanisms. Sidebar and tabs continue to function unchanged.
import CommandSurface from './CommandSurface'
import { useCommandSurface } from './lib/useCommandSurface'
import { subscribeCommand, refreshEntityIndex } from './lib/commandSurface'
import { setPendingSub } from './lib/deepLink'

// =============================================================================
// LOGO COMPONENTS
// =============================================================================

function StonebooksWordmark({ size = 20, color = 'currentColor' }) {
  // Lowercase wordmark — geometric sans, tight tracking. Matches the
  // brand image: stonebooks rendered as live text in Inter (system fallback
  // to other geometric sans). Tight letter-spacing matches the logo's feel.
  return (
    <span style={{
      fontFamily: 'var(--sb-font-sans)',
      fontSize: size,
      fontWeight: 500,
      letterSpacing: '-0.035em',
      color,
      lineHeight: 1,
      userSelect: 'none',
      display: 'inline-block',
    }}>stonebooks</span>
  )
}

function StonebooksMark({ size = 32, dark = true }) {
  // The S3 mark — used as favicon, app icon, avatar fallback
  return (
    <div style={{
      width: size,
      height: size,
      borderRadius: size * 0.18,
      background: dark ? '#0f1419' : '#fff',
      color: dark ? '#fff' : '#0f1419',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'var(--sb-font-mono)',
      fontSize: size * 0.45,
      fontWeight: 500,
      letterSpacing: '-0.04em',
      userSelect: 'none',
    }}>S3</div>
  )
}

// =============================================================================
// LOGIN SCREEN
// =============================================================================

function LoginScreen() {
  const [mode, setMode] = useState('password') // 'password' | 'magic'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [magicSent, setMagicSent] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!email) { setErr('Email required'); return }
    setBusy(true); setErr(null)

    if (mode === 'password') {
      if (!password) { setErr('Password required'); setBusy(false); return }
      const r = await signInWithPassword(email, password)
      if (!r.ok) setErr(r.error)
      // On success, onAuthStateChange fires and the parent re-renders
    } else {
      const r = await signInWithMagicLink(email)
      if (!r.ok) setErr(r.error)
      else setMagicSent(true)
    }
    setBusy(false)
  }

  if (magicSent) {
    return (
      <div className="sb-login-root">
        <div className="sb-login-card">
          <div className="sb-login-mark"><StonebooksWordmark size={28} /></div>
          <div className="sb-login-title">Check your email</div>
          <div className="sb-login-sub">
            A sign-in link is on its way to <strong>{email}</strong>.
            Click it to continue.
          </div>
          <button
            type="button"
            className="sb-link"
            onClick={() => { setMagicSent(false); setMode('password') }}
          >Use a password instead</button>
        </div>
      </div>
    )
  }

  return (
    <div className="sb-login-root">
      <form className="sb-login-card" onSubmit={handleSubmit}>
        <div className="sb-login-mark"><StonebooksWordmark size={28} /></div>
        <div className="sb-login-title">Sign in</div>

        <label className="sb-label">Email</label>
        <input
          type="email"
          className="sb-input"
          value={email}
          onChange={e => setEmail(e.target.value)}
          autoFocus
          autoComplete="email"
          placeholder="you@shop.com"
          disabled={busy}
        />

        {mode === 'password' && (
          <>
            <label className="sb-label">Password</label>
            <input
              type="password"
              className="sb-input"
              value={password}
              onChange={e => setPassword(e.target.value)}
              autoComplete="current-password"
              disabled={busy}
            />
          </>
        )}

        {err && <div className="sb-login-err">{err}</div>}

        <button type="submit" className="sb-btn-primary" disabled={busy}>
          {busy ? 'Signing in…' : (mode === 'password' ? 'Sign in' : 'Send magic link')}
        </button>

        <button
          type="button"
          className="sb-link sb-login-toggle"
          onClick={() => { setMode(mode === 'password' ? 'magic' : 'password'); setErr(null) }}
        >
          {mode === 'password' ? 'Use a magic link instead' : 'Use a password instead'}
        </button>
      </form>
    </div>
  )
}

// =============================================================================
// MAIN SHELL
// =============================================================================

const NAV_PRIMARY = [
  // HOT-LIST-2 (2026-09-17): the Hot List sits ABOVE Today, in its own hot
  // color (see .sb-nav-item-hot) — Paul: "so it stands out".
  { key: 'hotlist',   label: 'Hot List' },
  { key: 'today',     label: 'Today' },
  // TEAM-MEETING-1 (2026-10-06): the Monday/Friday meeting + A/B week plans.
  { key: 'teammeeting', label: 'Team Meeting' },
  { key: 'customers', label: 'Customers' },
  { key: 'orders',    label: 'Sales' },
  // INQUIRIES-1 (2026-10-08): website form submissions, answered here —
  // out of the Sales reminders list (Paul: "they are critical... be quick").
  { key: 'inquiries', label: 'Inquiries' },
  { key: 'cemetery-orders', label: 'Cemetery Orders' },
  { key: 'jobs',      label: 'Jobs' },
  { key: 'permitbuilder', label: 'Permit Builder' },
  { key: 'cemeteries', label: 'Cemeteries' },
  { key: 'scheduler', label: 'Scheduler' },
  { key: 'calendar',  label: 'Calendar' },
  { key: 'email',     label: 'Email' },
  { key: 'payments',  label: 'Payments' },
  { key: 'accounting', label: 'Accounting' },
  { key: 'vendors',   label: 'Vendors' },
  { key: 'inventory', label: 'Inventory' },
  // Profit moved INSIDE Accounting (Paul 2026-09-17); Reports moved to Tools.
]

const NAV_SECONDARY = [
  { key: 'sales',     label: '+ New sale' },
  { key: 'quote',     label: 'Quote Generator' },
  { key: 'catalog',   label: 'Catalog' },
  { key: 'reports',   label: 'Reports' },
  { key: 'reconcile', label: 'Reconcile' },
  { key: 'fixlog',    label: 'Fix Log' },
  { key: 'settings',  label: 'Settings' },
]

// Full-screen order-type chooser shown on a fresh "+ New sale". Two big cards:
// Family sale (existing SalesMode wizard) vs Cemetery order (CemeteryOrderWizard).
const _chooserCard = {
  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, width: 280,
  padding: '32px 24px', background: 'var(--sb-surface)', border: '0.5px solid var(--sb-border)',
  borderRadius: 12, cursor: 'pointer', font: 'inherit', textAlign: 'center',
  boxShadow: '0 1px 3px rgba(15,20,25,0.06)',
}
function OrderTypeChooser({ onPickFamily, onPickCemetery, onClose }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--sb-bg, #f5f4f1)', zIndex: 900,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 24, padding: 24 }}>
      <button type="button" onClick={onClose}
        style={{ position: 'absolute', top: 24, right: 24, background: 'transparent',
          border: '0.5px solid var(--sb-border)', borderRadius: 6, padding: '8px 14px',
          cursor: 'pointer', font: 'inherit', color: 'var(--sb-text-muted)' }}>Close</button>
      <h1 style={{ fontSize: 24, fontWeight: 500, color: 'var(--sb-text)', margin: 0 }}>What kind of order?</h1>
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', justifyContent: 'center' }}>
        <button type="button" onClick={onPickFamily} style={_chooserCard}>
          <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--sb-text)' }}>Family sale</div>
          <div style={{ fontSize: 13, color: 'var(--sb-text-muted)', maxWidth: 240 }}>
            A monument, bronze, inscription, or other memorial for a family.
          </div>
        </button>
        <button type="button" onClick={onPickCemetery} style={_chooserCard}>
          <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--sb-text)' }}>Cemetery order</div>
          <div style={{ fontSize: 13, color: 'var(--sb-text-muted)', maxWidth: 240 }}>
            Door / panel work ordered by a cemetery. One PO per order, N doors.
          </div>
        </button>
      </div>
    </div>
  )
}

export default function Stonebooks() {
  const [user, setUser] = useState(undefined)  // undefined = loading; null = signed out; object = signed in
  // Vendor portal binding — undefined = resolving; null = staff; object = partner.
  // A partner-mapped auth user gets the external portal instead of the staff app.
  const [portal, setPortal] = useState(undefined)
  // Staff signal: count of partner-submitted vendor requests awaiting triage,
  // shown as a badge on the Vendors nav item (visible from any tab).
  const [vendorAlertCount, setVendorAlertCount] = useState(0)
  // Lead work signal: open tasks due-today-or-overdue, badged on the Sales nav item.
  const [leadTaskCount, setLeadTaskCount] = useState(0)
  // Hot List open-item count — the red badge on the Hot List nav item.
  const [hotCount, setHotCount] = useState(0)
  // Untouched website inquiries — the red badge on the Inquiries nav item.
  const [inquiryCount, setInquiryCount] = useState(0)
  // Families who wrote back after their closeout email (unread) — the red
  // badge on the Email nav item (Paul 2026-10-27: "notifications with responses").
  const [closeoutReplyCount, setCloseoutReplyCount] = useState(0)
  // Vendor acknowledgements waiting (new PDFs in the inbox + read, not confirmed)
  // — the badge on the Inventory nav item (Paul 2026-12-04).
  const [ackCount, setAckCount] = useState(0)
  const [theme, setTheme] = useState(loadTheme())
  // /?tab=payments style deep links — the phone app's MORE screen opens
  // desktop sections this way. Unknown keys fall back to today.
  const [tab, setTab] = useState(() => {
    try {
      const t = new URLSearchParams(window.location.search).get('tab')
      if (t && [...NAV_PRIMARY, ...NAV_SECONDARY].some(n => n.key === t)) return t
    } catch { /* ignore */ }
    return 'today'
  })
  const [navCollapsed, setNavCollapsed] = useState(() => { try { return localStorage.getItem('sb_nav_collapsed') === '1' } catch { return false } })
  const [navWidth, setNavWidth] = useState(() => { try { return Number(localStorage.getItem('sb_nav_width')) || 240 } catch { return 240 } })
  const toggleNav = () => setNavCollapsed(c => { const n = !c; try { localStorage.setItem('sb_nav_collapsed', n ? '1' : '0') } catch { /* ignore */ } return n })
  const startNavResize = (e) => {
    e.preventDefault()
    const startX = e.clientX, startW = navWidth
    const onMove = (ev) => setNavWidth(Math.min(360, Math.max(160, startW + (ev.clientX - startX))))
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      setNavWidth(w => { try { localStorage.setItem('sb_nav_width', String(w)) } catch { /* ignore */ } return w })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }
  const [salesOpen, setSalesOpen] = useState(false)
  const [salesOrderId, setSalesOrderId] = useState(null)   // when set, open Sales Mode with that order pre-loaded
  const [salesCemeteryId, setSalesCemeteryId] = useState(null)  // when set, resume the cemetery wizard on that draft
  const [salesCemeteryEdit, setSalesCemeteryEdit] = useState(false)  // true → wizard opens in edit mode (submitted order)
  const [salesCemeteryStep, setSalesCemeteryStep] = useState(null)  // 'pricing' → cemetery wizard lands on the Review page (CEM-INVOICE)
  const [salesKind, setSalesKind] = useState(null)         // null = show order-type chooser; 'family' | 'cemetery'
  const [salesStep, setSalesStep] = useState(null)         // optional wizard step key to open on (e.g. 'sign' after an unlock)
  // New Order form (single-screen, type-aware). orderFormId null = new, set = edit.
  const [orderFormOpen, setOrderFormOpen] = useState(false)
  const [orderFormId, setOrderFormId] = useState(null)
  const [profile, setProfile] = useState(null)  // user_settings row
  const [selectedCustomerId, setSelectedCustomerId] = useState(null)  // for customer drill-in across tabs
  // Sprint J1-P1 Today Commit B — for job drill-in from Today operational items.
  // Mirrors the selectedCustomerId pattern. JobsTab uses this as initialJobId
  // to auto-open the job detail when the user clicks an operational item.
  const [selectedJobId, setSelectedJobId] = useState(null)
  // PROFIT-DRILLDOWN — "View full job" routing from Profit tab → cemetery detail.
  const [selectedCemeteryOrderId, setSelectedCemeteryOrderId] = useState(null)

  // v2 W-1 — Command Surface state. `useCommandSurface` registers the global
  // ⌘K / Ctrl+K / "/" key listeners and returns the open/close handle.
  const cmd = useCommandSurface()

  // v2 W-1 — Queue request relay. When the operator types e.g. "stones" in
  // the Command Surface, we land in the Jobs tab and signal which queue
  // should be opened. JobsTab reads this via the `initialQueue` prop and
  // clears it on consumption. Same pattern as `selectedJobId`.
  const [pendingQueue, setPendingQueue] = useState(null)
  const [ordersQueue, setOrdersQueue] = useState(null)   // Workflow Hubs → Orders pre-filter

  // Permit Hub → Permit Builder deep link. A window event instead of threading
  // a prop through JobsTab → JobsDepartmentView → PermitHub. OrderDetail's
  // "Make permit" sends the same event with { orderId } — the builder opens
  // straight on that order (MAKE-PERMIT, 2026-10-20).
  const [permitBuilderFor, setPermitBuilderFor] = useState(null)
  useEffect(() => {
    const go = (e) => { setPermitBuilderFor(e?.detail?.orderId || null); setTab('permitbuilder') }
    window.addEventListener('sb-open-permit-builder', go)
    return () => window.removeEventListener('sb-open-permit-builder', go)
  }, [])
  // Website form submissions → draft leads + Sales follow-up tasks (WEB-LEAD-1,
  // 2026-08-03). Dynamic import on purpose — websiteLeads drags the SalesMode
  // chunk (saveOrder) and must never ride in the entry bundle. First sweep 20s
  // after boot, then every 3 minutes; claim-before-create in the module makes
  // several open desks safe.
  useEffect(() => {
    const run = () => { import('./lib/websiteLeads').then(m => m.sweepWebsiteLeadForms()).catch(() => {}) }
    const t0 = setTimeout(run, 20000)
    const iv = setInterval(run, 3 * 60 * 1000)
    return () => { clearTimeout(t0); clearInterval(iv) }
  }, [])
  const [orderDetailId, setOrderDetailId] = useState(null) // ITEM 5 — Jobs Admin Hub closeout → OrderDetail
  // Where the OrderDetail back button returns to when the order was opened
  // from another surface (Design hub / Jobs / Reconcile) — "go back to where I
  // last was" (Paul, 2026-07-22). Null = the normal Orders-list back.
  const [orderDetailReturn, setOrderDetailReturn] = useState(null)
  const [orderDetailAction, setOrderDetailAction] = useState(null) // optional auto-action on open (e.g. 'email')

  // Open Sales Mode — either fresh (no id) or with a specific order
  const openSales = (orderId = null, step = null) => {
    setSalesOrderId(orderId)
    setSalesStep(orderId ? step : null)
    // Resuming an existing order goes straight into the family wizard; a fresh
    // "+ New sale" leaves salesKind null so the order-type chooser shows first.
    setSalesKind(orderId ? 'family' : null)
    setSalesOpen(true)
  }
  // Resume an existing cemetery draft straight into the cemetery wizard.
  const openCemeteryResume = (cemeteryOrderId) => {
    setSalesCemeteryId(cemeteryOrderId)
    setSalesCemeteryEdit(false)
    setSalesKind('cemetery')
    setSalesOpen(true)
  }
  // Fresh cemetery order straight from the Cemetery Orders tab (Paul
  // 2026-08-03: "i have 16 doors to do I need to be able to create new
  // cemetery order in HERE") — skips the order-type chooser.
  const openCemeteryNew = () => {
    setSalesCemeteryId(null)
    setSalesCemeteryEdit(false)
    setSalesKind('cemetery')
    setSalesOpen(true)
  }
  // Edit a submitted cemetery order — wizard opens in edit mode (doors editor).
  const openCemeteryEdit = (cemeteryOrderId, step = null) => {
    setSalesCemeteryId(cemeteryOrderId)
    setSalesCemeteryEdit(true)
    setSalesCemeteryStep(step === 'pricing' ? 'pricing' : null)
    setSalesKind('cemetery')
    setSalesOpen(true)
  }
  const closeSales = () => {
    setSalesOpen(false)
    setSalesOrderId(null)
    setSalesStep(null)
    setSalesCemeteryId(null)
    setSalesCemeteryStep(null)
    setSalesCemeteryEdit(false)
    setSalesKind(null)
  }
  // New Order form — id null = new; an order id = edit (replaces "Edit in Sales Portal").
  const openOrderForm = (id = null) => { setOrderFormId(id); setOrderFormOpen(true) }
  const closeOrderForm = () => { setOrderFormOpen(false); setOrderFormId(null) }

  const reloadProfile = async () => {
    if (!user?.id) return
    const s = await getUserSettings(user.id)
    setProfile(s)
  }

  // Subscribe to auth state on mount
  useEffect(() => {
    let unsub = null
    // USER-PROFILES: a /#k=<key> link (or a key this computer saved from one)
    // signs the desktop in as that person before the login gate can show —
    // the same redeem the phone app runs.
    redeemFieldLinkIfPresent().catch(() => false).then(() => getUser()).then(u => setUser(u))
    unsub = onAuthStateChange((u) => setUser(u))
    return () => { if (unsub) unsub() }
  }, [])

  // USER-PROFILES (Paul 2026-10-27: "right now they're all using mine and we
  // don't know who is doing what"): every desktop must know its person. Once
  // the roster is in, a computer with nobody picked gets the picker before
  // anything else; the name then seeds new orders (sales rep), tasks, the
  // Today "I am" row and the email sender identity.
  const [me, setMe] = useState(null)
  const [rosterReady, setRosterReady] = useState(false)

  // Resolve the vendor-portal binding once we have a signed-in user. A user
  // mapped in partner_users gets the partner portal; everyone else is staff.
  // Cancelled-guard .then keeps this off the set-state-in-effect path.
  useEffect(() => {
    if (!user?.id) return
    let cancelled = false
    getMyPartnerContext()
      .then(ctx => { if (!cancelled) setPortal(ctx) })
      .catch(() => { if (!cancelled) setPortal(null) })
    return () => { cancelled = true }
  }, [user?.id])

  // Dealers live at /trade, full stop (Paul, 2026-07-08) — send them to the
  // Trade front door so they always see Trade branding, including the sign-in
  // screen after sign-out. Effect, not render body (React 19 purity lint).
  useEffect(() => {
    if (portal) window.location.replace('/trade')
  }, [portal])

  // Staff-only: keep the Vendors nav badge current. Reloads on tab change and
  // every 60s. Slice 6: the badge now counts EVERY unseen dealer action (new
  // order, layout approved, changes requested, stone dropped off, …) — not
  // just new submissions. Opening the Updates feed clears it.
  useEffect(() => {
    if (!user?.id || portal !== null) return
    let cancelled = false
    const load = () => getTradeUpdatesCount()
      .then(n => { if (!cancelled) setVendorAlertCount(n) })
      .catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { cancelled = true; clearInterval(id) }
  }, [user?.id, portal, tab])

  // Staff-only: open-task "work to do" badge on the Sales nav item (due today or
  // overdue). Refreshes on tab change + every 60s, mirroring the Vendors badge.
  useEffect(() => {
    if (!user?.id || portal !== null) return
    let cancelled = false
    const d = new Date(); const p = (n) => String(n).padStart(2, '0')
    const todayISO = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
    // Lead tasks only (Paul 2026-10-08) — the badge used to count every task
    // in the shop (158) while the Sales list showed 73.
    const load = () => getDueOpenTaskCount(todayISO, { leadOnly: true })
      .then(n => { if (!cancelled) setLeadTaskCount(n) })
      .catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { cancelled = true; clearInterval(id) }
  }, [user?.id, portal, tab])

  // Staff-only: untouched website inquiries badge — same cadence.
  useEffect(() => {
    if (!user?.id || portal !== null) return
    let cancelled = false
    const load = () => import('./lib/inquiries').then(m => m.getNewInquiryCount())
      .then(n => { if (!cancelled) setInquiryCount(n) })
      .catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { cancelled = true; clearInterval(id) }
  }, [user?.id, portal, tab])

  // Staff-only: closeout replies badge — same cadence.
  useEffect(() => {
    if (!user?.id || portal !== null) return
    let cancelled = false
    const load = () => getCloseoutReplyCount()
      .then(n => { if (!cancelled) setCloseoutReplyCount(n) })
      .catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { cancelled = true; clearInterval(id) }
  }, [user?.id, portal, tab])

  // Staff-only: vendor acknowledgements badge — same cadence.
  useEffect(() => {
    if (!user?.id || portal !== null) return
    let cancelled = false
    const load = () => import('./lib/prAcks').then(m => m.getAckInboxCount())
      .then(n => { if (!cancelled) setAckCount(n) })
      .catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { cancelled = true; clearInterval(id) }
  }, [user?.id, portal, tab])

  // Staff-only: Hot List open-item badge — same refresh cadence as the other
  // nav badges; the tab itself also pushes live counts via onCountChange.
  useEffect(() => {
    if (!user?.id || portal !== null) return
    let cancelled = false
    const load = () => countOpenHotListItems()
      .then(n => { if (!cancelled) setHotCount(n) })
      .catch(() => {})
    load()
    const id = setInterval(load, 60000)
    return () => { cancelled = true; clearInterval(id) }
  }, [user?.id, portal, tab])

  // Load owner-set pricing overrides once the user is authenticated so the New
  // Order form prices at the configured values (falls back to constant defaults
  // silently). Sales options load AFTER the pricing config so the settings-
  // managed color list/premiums overlay deterministically (sales_options is the
  // color truth). MUST wait for user?.id — both tables are RLS-locked to staff,
  // and a pre-auth fetch returns 0 rows silently (which used to blank the
  // stone-color picker for the whole session).
  useEffect(() => {
    if (!user?.id) return
    // Dynamic import keeps the heavy orderRates chunk out of the entry
    // bundle; the load ORDER (pricing → sales options) is preserved.
    import('./lib/orderRates').then(m => m.loadPricingConfig()).then(() => loadSalesOptions())
    loadEmployees().then(() => { setRosterReady(true); setMe(getActiveStaffUser()) })
  }, [user?.id])

  // Capture the Gmail OAuth return — the gmail-oauth-callback Edge Function
  // redirects back here with ?gmail=connected&email=… on success. Persist the
  // connected email locally (Settings → Integrations reads it) and strip the
  // query so a refresh doesn't re-process or leak it. No setState here, so no
  // set-state-in-effect concern.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    if (!sp.get('gmail')) return
    if (sp.get('gmail') === 'connected' && sp.get('email')) {
      try { localStorage.setItem('sb_gmail_connected_email', sp.get('email')) } catch { /* ignore */ }
    }
    sp.delete('gmail'); sp.delete('email'); sp.delete('reason')
    const qs = sp.toString()
    window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : ''))
  }, [])

  // Load profile when user lands
  useEffect(() => {
    if (user?.id) reloadProfile()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])

  // Persist theme on change
  useEffect(() => { saveTheme(theme) }, [theme])

  // Cross-tab navigation events from quick actions, etc.
  useEffect(() => {
    const handler = (e) => setTab(e.detail)
    window.addEventListener('sb:nav', handler)
    return () => window.removeEventListener('sb:nav', handler)
  }, [])

  // Job view KILLED (Paul 2026-07-15): outer surfaces (Scheduler, Reports,
  // Profit, ⌘K) that click a JOB now land on its parent RECORD — the order
  // page, or the cemetery order for door jobs. Jobs with neither fall back to
  // the surviving job-scoped surface (the Design packet inside JobsTab).
  const openJobSmart = (id) => {
    getJobLinkIds(id).then(l => {
      if (l?.order_id) { setOrderDetailId(l.order_id); setTab('orders') }
      else if (l?.cemetery_order_id) { setSelectedCemeteryOrderId(l.cemetery_order_id); setTab('cemetery-orders') }
      else { setSelectedJobId(id); setTab('jobs') }
    }).catch(() => { setSelectedJobId(id); setTab('jobs') })
  }

  // v2 W-1 — Command Surface bus. Routes structured commands from the
  // ⌘K overlay through the existing nav / drill-in / sales-mode mechanisms.
  // Designing the API as events (not props on the overlay) lets later phases
  // extract the surface without rewiring every consumer.
  useEffect(() => {
    return subscribeCommand((cmdDetail) => {
      if (!cmdDetail || typeof cmdDetail !== 'object') return
      switch (cmdDetail.kind) {
        case 'open-tab':
          if (cmdDetail.tab) setTab(cmdDetail.tab)
          return
        case 'open-job':
          if (cmdDetail.id) openJobSmart(cmdDetail.id)
          return
        case 'open-customer':
          if (cmdDetail.id) { setSelectedCustomerId(cmdDetail.id); setTab('customers') }
          return
        case 'open-order':
          if (cmdDetail.id) openSales(cmdDetail.id)
          return
        case 'open-sales':
          openSales()
          return
        case 'open-queue':
          // Jobs tab hosts the queues. Route there and let JobsTab open the
          // requested queue via its initialQueue prop.
          if (cmdDetail.queue) { setPendingQueue(cmdDetail.queue); setTab('jobs') }
          return
        case 'time-query':
          // W-1: the true time-lens isn't built yet (W-5). The Calendar tab
          // is the closest existing surface, so time queries land there.
          // The parsed `when` payload is preserved on a global for future
          // consumers that want to honor the date/range.
          window.__sb_pending_time_lens = cmdDetail.when || null
          setTab('scheduler')
          return
        default:
          return
      }
    })
  }, [])

  // v2 W-1 — Warm the entity index on first sign-in so the Command Surface
  // is instantly responsive when the operator first hits ⌘K. The refresh is
  // de-duped internally; calling it on every user-change is safe.
  useEffect(() => {
    if (!user?.id) return
    if (portal !== null) return   // partner (or still resolving) — don't warm staff data
    refreshEntityIndex().catch(err => {
      console.warn('[Stonebooks] entity index warm-up failed:', err)
    })
  }, [user?.id, portal])

  // Build CSS once per theme
  const themeCSS = useMemo(() => buildThemeCSS(theme), [theme])

  // Loading state
  if (user === undefined) {
    return (
      <>
        <style>{themeCSS}</style>
        <style>{shellStyles}</style>
        <div className="sb-loading">Loading…</div>
      </>
    )
  }

  // Not signed in → login
  if (user === null) {
    return (
      <>
        <style>{themeCSS}</style>
        <style>{shellStyles}</style>
        <LoginScreen />
      </>
    )
  }

  // Signed in, but the portal binding is still resolving.
  if (portal === undefined) {
    return (
      <>
        <style>{themeCSS}</style>
        <style>{shellStyles}</style>
        <div className="sb-loading">Loading…</div>
      </>
    )
  }

  // Partner-mapped auth user → the effect above is redirecting to /trade;
  // hold on a splash so the staff app never flashes for a dealer.
  if (portal) {
    return (
      <>
        <style>{themeCSS}</style>
        <style>{shellStyles}</style>
        <div className="sb-loading">Opening Stonebooks Trade…</div>
      </>
    )
  }

  // Sales Mode opens as a full-screen overlay. A fresh sale first shows the
  // order-type chooser; resuming an order (salesKind preset to 'family') skips it.
  if (salesOpen) {
    if (salesKind === 'family') {
      return <Suspense fallback={<TabFallback />}><SalesMode onClose={closeSales} initialOrderId={salesOrderId} initialStep={salesStep} /></Suspense>
    }
    if (salesKind === 'cemetery') {
      return <Suspense fallback={<TabFallback />}><CemeteryOrderWizard onClose={closeSales} initialOrderId={salesCemeteryId} editMode={salesCemeteryEdit} initialStep={salesCemeteryStep} onSubmitted={() => { closeSales(); setTab('jobs') }} /></Suspense>
    }
    return (
      <OrderTypeChooser
        onPickFamily={() => setSalesKind('family')}
        onPickCemetery={() => setSalesKind('cemetery')}
        onClose={closeSales}
      />
    )
  }

  // New Order form — full-screen overlay (single-screen, type-aware). On save,
  // land on the saved order's DETAIL view (so the edits can be reviewed), not the
  // Orders list. OrdersTab opens OrderDetail for initialSelectedId = orderDetailId.
  if (orderFormOpen) {
    return (
      <Suspense fallback={<TabFallback />}>
        <OrderForm
          orderId={orderFormId}
          onClose={closeOrderForm}
          onSaved={(savedId, _jobId, opts) => {
            closeOrderForm()
            // Unlocked + "Save and re-sign" → straight into the wizard's Sign step.
            if (opts?.resign && savedId) { openSales(savedId, 'sign'); return }
            if (savedId) setOrderDetailId(savedId)
            setTab('orders')
          }}
        />
      </Suspense>
    )
  }

  const handleNav = (key) => {
    if (key === 'sales') {
      openSales()
      return
    }
    if (key === 'catalog') {
      // Catalog opens as its own isolated link in a new tab (no CRM chrome) so
      // it can be handed to a customer. The CRM stays put in its own tab.
      window.open('/catalog', '_blank', 'noopener')
      return
    }
    setTab(key)
  }

  return (
    <>
      <style>{themeCSS}</style>
      <style>{shellStyles}</style>

      {rosterReady && !me && (
        <DeskWhoPicker onPick={(name) => { setActiveStaffUser(name); setMe(name) }} />
      )}

      <div className={`sb-root${navCollapsed ? ' sb-nav-collapsed' : ''}`} style={{ gridTemplateColumns: navCollapsed ? '0 1fr' : `${navWidth}px 1fr` }}>
        <aside className="sb-sidebar">
          <button type="button" className="sb-nav-collapse" onClick={toggleNav} title="Collapse sidebar" aria-label="Collapse sidebar">‹</button>
          <div className="sb-nav-resize" onMouseDown={startNavResize} title="Drag to resize" role="separator" aria-label="Resize sidebar" />
          <div className="sb-sidebar-brand">
            <StonebooksWordmark size={28} color="var(--sb-text-on-dark)" />
            <div className="sb-sidebar-brand-sub">Shevchenko Monuments</div>
          </div>

          <nav className="sb-nav">
            <div className="sb-nav-section-label">Workspace</div>
            {NAV_PRIMARY.map(item => (
              <button
                key={item.key}
                type="button"
                className={`sb-nav-item ${tab === item.key ? 'on' : ''} ${item.key === 'hotlist' ? 'sb-nav-item-hot' : ''}`}
                onClick={() => handleNav(item.key)}
              >
                <span>{item.label}</span>
                {item.key === 'hotlist' && hotCount > 0 && (
                  <span className="sb-nav-badge sb-nav-badge-hot" title={`${hotCount} item${hotCount === 1 ? '' : 's'} on the hot list`}>{hotCount}</span>
                )}
                {item.key === 'vendors' && vendorAlertCount > 0 && (
                  <span className="sb-nav-badge" title={`${vendorAlertCount} new partner request${vendorAlertCount === 1 ? '' : 's'} awaiting triage`}>{vendorAlertCount}</span>
                )}
                {item.key === 'orders' && leadTaskCount > 0 && (
                  <span className="sb-nav-badge" title={`${leadTaskCount} lead task${leadTaskCount === 1 ? '' : 's'} due today or overdue`}>{leadTaskCount}</span>
                )}
                {item.key === 'inquiries' && inquiryCount > 0 && (
                  <span className="sb-nav-badge sb-nav-badge-inq" title={`${inquiryCount} website inquir${inquiryCount === 1 ? 'y' : 'ies'} not answered yet`}>{inquiryCount}</span>
                )}
                {item.key === 'inventory' && ackCount > 0 && (
                  <span className="sb-nav-badge" title={`${ackCount} vendor acknowledgement${ackCount === 1 ? '' : 's'} to check (Inventory, Procurement)`}>{ackCount}</span>
                )}
                {item.key === 'email' && closeoutReplyCount > 0 && (
                  <span className="sb-nav-badge sb-nav-badge-hot" title={`${closeoutReplyCount} famil${closeoutReplyCount === 1 ? 'y' : 'ies'} replied to a closeout email`}>{closeoutReplyCount}</span>
                )}
              </button>
            ))}

            <div className="sb-nav-section-label" style={{ marginTop: 16 }}>Tools</div>
            {NAV_SECONDARY.map(item => (
              <button
                key={item.key}
                type="button"
                className={`sb-nav-item ${tab === item.key ? 'on' : ''} ${item.key === 'sales' ? 'sb-nav-item-action' : ''}`}
                onClick={() => handleNav(item.key)}
              >{item.label}</button>
            ))}
          </nav>

          <div className="sb-sidebar-foot">
            <button type="button" className="sb-user-row" onClick={() => setTab('settings')}>
              {profile?.profile_photo_url ? (
                <img src={profile.profile_photo_url} className="sb-user-photo" alt="" />
              ) : (
                <div className="sb-user-avatar">
                  {(profile?.display_name || user.email || '?')[0].toUpperCase()}
                </div>
              )}
              <div className="sb-user-info">
                <div className="sb-user-name">{me || profile?.display_name || user.email}</div>
                <div className="sb-user-shop">Shevchenko Monuments</div>
              </div>
            </button>
            {me && (
              <button type="button" className="sb-user-switch" title="Pick a different person for this computer"
                onClick={() => { setActiveStaffUser(null); setMe(null) }}>
                Not {me}? Switch person
              </button>
            )}
          </div>
        </aside>

        {navCollapsed && (
          <button type="button" className="sb-nav-reopen" onClick={toggleNav} title="Open sidebar" aria-label="Open sidebar">☰</button>
        )}

        <main className="sb-main">
          <Suspense fallback={<TabFallback />}>
          {tab === 'hotlist'   && <HotListTab onCountChange={setHotCount} onOpenOrderDetail={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Hot List', tab: 'hotlist' }); setTab('orders') }} onOpenJob={(id) => { setSelectedJobId(id); setTab('jobs') }} />}
          {tab === 'inquiries' && <InquiriesTab onOpenOrderDetail={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Inquiries', tab: 'inquiries' }); setTab('orders') }} />}
          {tab === 'teammeeting' && <TeamMeetingTab onOpenOrderDetail={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Team Meeting', tab: 'teammeeting' }); setTab('orders') }} onOpenJob={(id) => { setSelectedJobId(id); setTab('jobs') }} />}
          {tab === 'today'     && <TodayTab user={user} profile={profile} onOpenSales={() => openSales()} onOpenOrder={openSales} onOpenOrderDetail={(id) => { setOrderDetailId(id); setOrderDetailReturn(null); setTab('orders') }} onOpenJob={(id) => { setSelectedJobId(id); setTab('jobs') }} onOpenCustomer={(id) => { setSelectedCustomerId(id); setTab('customers') }} />}
{tab === 'customers' && <CustomersTab selectedId={selectedCustomerId} setSelectedId={setSelectedCustomerId} onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn(null); setTab('orders') }} />}
{tab === 'orders'    && <OrdersTab onOpenSales={() => openSales()} onOpenOrder={openSales} onNewOrder={() => openOrderForm(null)} onEditOrder={(id) => openOrderForm(id)} onOpenCustomer={(id) => { setSelectedCustomerId(id); setTab('customers') }} onOpenJob={(id) => { setSelectedJobId(id); setTab('jobs') }} onOpenHub={(hubCode, jobId) => { setSelectedHub(user?.id, hubCode); if (jobId) setSelectedJobId(jobId); setTab('jobs') }} initialQueue={ordersQueue} onConsumeInitialQueue={() => setOrdersQueue(null)} initialSelectedId={orderDetailId} onConsumeInitialSelected={() => setOrderDetailId(null)} initialAction={orderDetailAction} onConsumeInitialAction={() => setOrderDetailAction(null)} returnTo={orderDetailReturn} onReturn={() => { const r = orderDetailReturn; setOrderDetailReturn(null); setOrderDetailId(null); if (r?.tab) setTab(r.tab) }} />}
{tab === 'cemetery-orders' && <CemeteryOrdersTab onNewOrder={openCemeteryNew} onResumeDraft={openCemeteryResume} onEditOrder={openCemeteryEdit} onOpenJob={(id) => { setSelectedJobId(id); setTab('jobs') }} initialSelectedId={selectedCemeteryOrderId} onConsumeInitialSelected={() => setSelectedCemeteryOrderId(null)} staffName={profile?.display_name} />}
{tab === 'jobs'      && <JobsTab userId={user?.id} selectedJobId={selectedJobId} setSelectedJobId={setSelectedJobId} initialQueue={pendingQueue} onConsumeInitialQueue={() => setPendingQueue(null)} onOpenOrder={openSales} onOpenOrderDetail={(id, action) => { setOrderDetailId(id); if (action && action !== 'production') setOrderDetailAction(action); setOrderDetailReturn({ label: action === 'design' ? 'Design hub' : action === 'production' ? 'Production floor' : 'Jobs', tab: 'jobs' }); setTab('orders') }} onOpenCustomer={(id) => { setSelectedCustomerId(id); setTab('customers') }} onSwitchTab={setTab} onOpenQueue={(q) => { setOrdersQueue(q); setTab('orders') }} onEditOrder={(id) => openOrderForm(id)} onOpenCemeteryOrder={(id) => { setSelectedCemeteryOrderId(id); setTab('cemetery-orders') }} />}
{tab === 'permitbuilder' && <PermitBuilderTab openForOrderId={permitBuilderFor} onConsumeOpenFor={() => setPermitBuilderFor(null)} onOpenOrderDetail={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Permit Builder', tab: 'permitbuilder' }); setTab('orders') }} />}
{tab === 'cemeteries' && <CemeteriesTab onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Cemeteries', tab: 'cemeteries' }); setTab('orders') }} />}
{tab === 'scheduler' && <SchedulerTab user={user} profile={profile} onOpenJob={openJobSmart} onOpenOrder={openSales} onSwitchTab={setTab} />}
{/* Calendar (CAL-2, 2026-07-22) — the dedicated owner calendar: layer filters,
    stay-in-view quick add, drag-anything-to-any-day, and the acknowledge-gated
    reminders board. Same data layer as the Scheduler (work_batches/shop_tasks/
    orders) — no parallel store; the old SchedulerTab variant="calendar" surface
    is retired from the nav but the Scheduler tab itself is untouched. */}
{tab === 'calendar'  && <CalendarTab onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Calendar', tab: 'calendar' }); setTab('orders') }} />}
{tab === 'email'     && <EmailTab />}
{tab === 'reports'   && <ReportsTab user={user} onNavigate={(t, sub) => { setPendingSub(t, sub); setTab(t) }} onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn(null); setTab('orders') }} onOpenJob={openJobSmart} />}
{tab === 'payments'  && <PaymentsTab onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn(null); setTab('orders') }} onContactOrder={(id) => { setOrderDetailId(id); setOrderDetailAction('email'); setOrderDetailReturn(null); setTab('orders') }} />}
{tab === 'accounting' && <AccountingTab onOpenJob={openJobSmart} onOpenCemeteryOrder={(id) => { setSelectedCemeteryOrderId(id); setTab('cemetery-orders') }} />}
{tab === 'vendors'   && <VendorsTab />}
{tab === 'inventory' && <InventoryTab canReset={isOwner(user)} onNavigate={(t, sub) => { setPendingSub(t, sub); setTab(t) }} onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn(null); setTab('orders') }} />}
{/* Profit lives inside Accounting now (2026-09-17). */}
          {tab === 'quote'     && <QuoteGeneratorTab onOpenSales={(id) => openSales(id)} onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Quote Generator', tab: 'quote' }); setTab('orders') }} />}
          {tab === 'catalog'   && <CatalogLaunch />}
          {tab === 'reconcile' && <ReconciliationTab onOpenOrder={(id) => { setOrderDetailId(id); setOrderDetailReturn({ label: 'Reconcile', tab: 'reconcile' }); setTab('orders') }} />}
          {tab === 'fixlog'    && <FixLog user={user} profile={profile} isOwner={isOwner(user)} />}
          {tab === 'settings'  && <SettingsTab user={user} profile={profile} theme={theme} setTheme={setTheme} onProfileChange={reloadProfile} />}
          </Suspense>
        </main>
      </div>

      {/* v2 W-1 — Command Surface overlay. Mounted at the shell root so the
          ⌘K / Ctrl+K / "/" listener captures keys regardless of which tab is
          focused. The overlay is ephemeral; closing it returns the operator
          to whichever tab they were on. */}
      <CommandSurface isOpen={cmd.isOpen} onClose={cmd.close} userId={user?.id} />
    </>
  )
}


// =============================================================================
// SETTINGS TAB
// =============================================================================

// Owner gate for owner-only settings (Pricing). No role column exists yet, so
// this gates on the known owner email(s). NOTE: the DB RLS still allows any
// authenticated write — harden both once a real role system lands.
const OWNER_EMAILS = [
  'pv.vargas12@gmail.com',
  'pauly_vargas@outlook.com',
]
const isOwner = (user) => !!user?.email && OWNER_EMAILS.includes(String(user.email).toLowerCase())

function SettingsTab({ user, profile, theme, setTheme, onProfileChange }) {
  const [section, setSection] = useState('profile')

  return (
    <div className="sb-page sb-page-wide">
      <div className="sb-page-head">
        <div className="sb-page-eyebrow">Settings</div>
        <h1 className="sb-page-title">Preferences</h1>
      </div>

      <div className="sb-settings-grid">
        <nav className="sb-settings-nav">
          {[
            { k: 'profile',      l: 'Profile' },
            { k: 'appearance',   l: 'Appearance' },
            { k: 'pricing',      l: 'Pricing' },
            { k: 'sales-options', l: 'Sales Options' },
            { k: 'integrations', l: 'Integrations' },
            { k: 'field-app',    l: 'Field app' },
            { k: 'account',      l: 'Account' },
            { k: 'shop',         l: 'Shop info' },
            { k: 'staff',        l: 'Staff' },
            { k: 'storage',      l: 'Storage' },
            { k: 'catalog-intake', l: 'Catalog intake' },
            { k: 'about',        l: 'About' },
          ].map(s => (
            <button
              key={s.k}
              type="button"
              className={`sb-settings-tab ${section === s.k ? 'on' : ''}`}
              onClick={() => setSection(s.k)}
            >{s.l}</button>
          ))}
        </nav>

        <div className="sb-settings-body">
          {section === 'profile'      && <ProfileSettings user={user} profile={profile} onProfileChange={onProfileChange} />}
          {section === 'appearance'   && <AppearanceSettings theme={theme} setTheme={setTheme} />}
          {section === 'pricing'      && <PricingSettings user={user} canEdit={isOwner(user)} />}
          {section === 'sales-options' && <SalesOptionsSettings canEdit={isOwner(user)} />}
          {section === 'integrations' && <><IntegrationsSettings /><EmailSignatureSettings /></>}
          {section === 'field-app'  && <FieldAppSettings />}
          {section === 'account'    && <AccountSettings user={user} />}
          {section === 'shop'       && <ShopSettings />}
          {section === 'staff'      && <StaffSettings canEdit={isOwner(user)} />}
          {section === 'storage'    && <StorageSettings />}
          {section === 'catalog-intake' && <CatalogIntakeSettings />}
          {section === 'about'      && <AboutSettings />}
        </div>
      </div>
    </div>
  )
}

function ProfileSettings({ user, profile, onProfileChange }) {
  const [displayName, setDisplayName] = useState(profile?.display_name || '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const fileRef = useRef(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoErr, setPhotoErr] = useState(null)

  // Sync when profile loads
  useEffect(() => {
    if (profile?.display_name) setDisplayName(profile.display_name)
  }, [profile?.display_name])

  const saveName = async () => {
    setBusy(true); setMsg(null)
    const r = await upsertUserSettings(user.id, { display_name: displayName.trim() })
    setBusy(false)
    if (!r.ok) setMsg({ type: 'err', text: r.error })
    else { setMsg({ type: 'ok', text: 'Saved' }); onProfileChange?.() }
  }

  const onFileChosen = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setPhotoErr('Please pick an image file (PNG, JPG, etc.)')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setPhotoErr('Image must be under 5 MB')
      return
    }
    setPhotoBusy(true); setPhotoErr(null)
    const up = await uploadProfilePhoto(user.id, file)
    if (!up.ok) {
      setPhotoBusy(false)
      setPhotoErr(up.error)
      return
    }
    const r = await upsertUserSettings(user.id, { profile_photo_url: up.url })
    setPhotoBusy(false)
    if (!r.ok) setPhotoErr(r.error)
    else onProfileChange?.()
  }

  const removePhoto = async () => {
    if (!confirm('Remove your profile photo?')) return
    setPhotoBusy(true); setPhotoErr(null)
    const r = await upsertUserSettings(user.id, { profile_photo_url: null })
    setPhotoBusy(false)
    if (!r.ok) setPhotoErr(r.error)
    else onProfileChange?.()
  }

  return (
    <>
      <SettingsRow label="Display name" hint="Shown in the sidebar and across Stonebooks instead of your email.">
        <div className="sb-form-stack">
          <input
            type="text"
            className="sb-input"
            value={displayName}
            onChange={e => setDisplayName(e.target.value)}
            placeholder="e.g. Paul Vargas"
            disabled={busy}
          />
          <button type="button" className="sb-btn-primary" onClick={saveName} disabled={busy || !displayName.trim()}>
            {busy ? 'Saving…' : 'Save name'}
          </button>
          {msg && <div className={`sb-msg sb-msg-${msg.type}`}>{msg.text}</div>}
        </div>
      </SettingsRow>

      <SettingsRow label="Profile photo" hint="Replaces the initials avatar in the sidebar. Square images work best.">
        <div className="sb-photo-row">
          {profile?.profile_photo_url ? (
            <img src={profile.profile_photo_url} className="sb-photo-preview" alt="Your profile photo" />
          ) : (
            <div className="sb-photo-empty">{(displayName || user.email || '?')[0].toUpperCase()}</div>
          )}
          <div className="sb-photo-actions">
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onFileChosen} />
            <button type="button" className="sb-btn-secondary" onClick={() => fileRef.current?.click()} disabled={photoBusy}>
              {photoBusy ? 'Uploading…' : (profile?.profile_photo_url ? 'Replace photo' : 'Upload photo')}
            </button>
            {profile?.profile_photo_url && (
              <button type="button" className="sb-link sb-link-danger" onClick={removePhoto} disabled={photoBusy}>Remove</button>
            )}
            {photoErr && <div className="sb-msg sb-msg-err">{photoErr}</div>}
          </div>
        </div>
      </SettingsRow>
    </>
  )
}

function AppearanceSettings({ theme, setTheme }) {
  return (
    <>
      <SettingsRow
        label="Theme"
        hint="Light is calmer for daytime; dark reduces glare in low light."
      >
        <div className="sb-segmented">
          <button type="button" className={`sb-seg ${theme === 'light' ? 'on' : ''}`} onClick={() => setTheme('light')}>Light</button>
          <button type="button" className={`sb-seg ${theme === 'dark'  ? 'on' : ''}`} onClick={() => setTheme('dark')}>Dark</button>
        </div>
      </SettingsRow>

      <SettingsRow
        label="Density"
        hint="Coming soon — control padding for compact vs. comfortable layouts."
      >
        <div className="sb-segmented" style={{ opacity: 0.5, pointerEvents: 'none' }}>
          <button type="button" className="sb-seg on">Comfortable</button>
          <button type="button" className="sb-seg">Compact</button>
        </div>
      </SettingsRow>
    </>
  )
}

function AccountSettings({ user }) {
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  const changePassword = async () => {
    setMsg(null)
    if (newPassword.length < 8) { setMsg({ type: 'err', text: 'Password must be at least 8 characters' }); return }
    if (newPassword !== confirmPassword) { setMsg({ type: 'err', text: 'Passwords do not match' }); return }
    setBusy(true)
    const r = await updatePassword(newPassword)
    setBusy(false)
    if (r.ok) {
      setMsg({ type: 'ok', text: 'Password updated' })
      setNewPassword(''); setConfirmPassword('')
    } else {
      setMsg({ type: 'err', text: r.error })
    }
  }

  const handleSignOut = async () => {
    if (!confirm('Sign out of Stonebooks?')) return
    await signOut()
  }

  return (
    <>
      <SettingsRow label="Email">
        <div className="sb-readonly">{user.email}</div>
      </SettingsRow>

      <SettingsRow label="Change password">
        <div className="sb-form-stack">
          <input
            type="password"
            className="sb-input"
            placeholder="New password"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            disabled={busy}
          />
          <input
            type="password"
            className="sb-input"
            placeholder="Confirm new password"
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            disabled={busy}
          />
          <button type="button" className="sb-btn-primary" onClick={changePassword} disabled={busy}>
            {busy ? 'Updating…' : 'Update password'}
          </button>
          {msg && <div className={`sb-msg sb-msg-${msg.type}`}>{msg.text}</div>}
        </div>
      </SettingsRow>

      <SettingsRow label="Sign out">
        <button type="button" className="sb-btn-secondary" onClick={handleSignOut}>Sign out</button>
      </SettingsRow>
    </>
  )
}

function ShopSettings() {
  return (
    <>
      <SettingsRow label="Shop name"><div className="sb-readonly">Shevchenko Monuments</div></SettingsRow>
      <SettingsRow label="Address"><div className="sb-readonly">329 S Florida Grove Rd, Perth Amboy, NJ 08861</div></SettingsRow>
      <SettingsRow label="Phone"><div className="sb-readonly">732-442-1286</div></SettingsRow>
      <SettingsRow label="Tax rate"><div className="sb-readonly">NJ 6.625%</div></SettingsRow>
      <div className="sb-helper">Editable shop info coming next — for now these are hardcoded.</div>
    </>
  )
}

function AboutSettings() {
  return (
    <>
      <SettingsRow label="Version"><div className="sb-readonly">Stonebooks 0.1 (foundation)</div></SettingsRow>
      <SettingsRow label="Build"><div className="sb-readonly sb-mono">stonebooks-shell-2026.05</div></SettingsRow>
      <div className="sb-helper">Built for Shevchenko Monuments, est. 1919.</div>
    </>
  )
}

// =============================================================================
// SHARED COMPONENTS
// =============================================================================

// Shown only if the catalog tab is reached inside the CRM (e.g. command surface);
// the sidebar nav itself opens the isolated /catalog route in a new tab.
function CatalogLaunch() {
  return (
    <div className="sb-page">
      <div className="sb-page-head">
        <div><div className="sb-page-eyebrow">Design Library</div><h1 className="sb-page-title">Catalog</h1></div>
      </div>
      <div className="sb-empty" style={{ maxWidth: 460, margin: '48px auto', textAlign: 'center', lineHeight: 1.65 }}>
        <p style={{ marginBottom: 18 }}>The catalog opens in its own window so it can be shown to a customer without exposing the rest of the CRM.</p>
        <button
          type="button"
          onClick={() => window.open('/catalog', '_blank', 'noopener')}
          style={{ font: 'inherit', fontSize: 14, fontWeight: 600, color: '#fff', background: '#1e2330', border: 'none', borderRadius: 9, padding: '12px 24px', cursor: 'pointer' }}
        >Open catalog</button>
      </div>
    </div>
  )
}

function SettingsRow({ label, hint, children }) {
  return (
    <div className="sb-settings-row">
      <div className="sb-settings-row-label">
        <div className="sb-settings-row-name">{label}</div>
        {hint && <div className="sb-settings-row-hint">{hint}</div>}
      </div>
      <div className="sb-settings-row-control">{children}</div>
    </div>
  )
}

// Email integration — Gmail Path B (App Password + SMTP/IMAP, single shared shop
// account shevcoteam@gmail.com). Credentials live server-side in the Vercel env
// (GMAIL_ADDRESS / GMAIL_APP_PASSWORD); there is NO in-app OAuth connect and no
// per-user mailbox. The legacy Google-OAuth connect flow (gmail.send/readonly,
// the @shevcomonuments.com domain hint) was retired so nothing routes through any
// other account.
function IntegrationsSettings() {
  return (
    <SettingsRow
      label="Email account"
      hint="Stonebooks sends and receives through the shop Gmail (shevcoteam@gmail.com) via App-Password SMTP/IMAP, configured server-side in the deployment environment. No in-app connection is needed."
    >
      <div className="sb-msg sb-msg-ok">Email routes through shevcoteam@gmail.com — configured server-side.</div>
    </SettingsRow>
  )
}

// Plain-text signature → a simple styled HTML block (auto-links email addresses).
function signatureTextToHtml(text) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const lines = String(text || '').split('\n')
    .map(l => esc(l).replace(/([\w.+-]+@[\w.-]+\.\w+)/g, '<a href="mailto:$1">$1</a>'))
  return `<div style="font-size:13px;line-height:1.5;color:#555;font-family:Arial,sans-serif;">${lines.join('<br>')}</div>`
}

// Shop-wide email signature — appended to every outgoing email (system + manual).
function EmailSignatureSettings() {
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  useEffect(() => {
    let cancelled = false
    getEmailSignature().then(sig => { if (!cancelled) { setText(sig?.signature_text || ''); setLoaded(true) } })
    return () => { cancelled = true }
  }, [])
  const save = async () => {
    setBusy(true); setMsg(null)
    const res = await saveEmailSignature({ text, html: signatureTextToHtml(text) })
    setBusy(false)
    setMsg(res.ok ? { ok: true, t: 'Signature saved — added to the bottom of future emails.' } : { ok: false, t: res.error || 'Save failed.' })
  }
  return (
    <SettingsRow
      label="Email signature"
      hint="Appended to the bottom of EVERY outgoing email — system (signing links, photo requests) and manual Compose. One shared shop signature."
    >
      <div className="sb-form-stack">
        <textarea
          className="sb-input"
          rows={5}
          value={text}
          onChange={e => setText(e.target.value)}
          disabled={!loaded}
          placeholder={'Shevchenko Monuments, LLC.\n329 S Florida Grove Rd, Perth Amboy, NJ 08861\n732-442-1286 · shevcoteam@gmail.com'}
          style={{ fontFamily: 'inherit', resize: 'vertical', minHeight: 96 }}
        />
        {msg && <div className={`sb-msg ${msg.ok ? 'sb-msg-ok' : 'sb-msg-err'}`}>{msg.t}</div>}
        <button type="button" className="sb-btn-primary" onClick={save} disabled={busy || !loaded}>
          {busy ? 'Saving…' : 'Save signature'}
        </button>
      </div>
    </SettingsRow>
  )
}

// =============================================================================
// STYLES — single string injected once
// =============================================================================

// USER-PROFILES: the desktop's "who is at this computer" gate. Same roster,
// same optional 4-digit PIN as the phone's picker; the pick sticks on this
// browser (sb_active_staff) until "Switch person".
function DeskWhoPicker({ onPick }) {
  const people = getActiveEmployees()
  const [pinFor, setPinFor] = useState(null)
  const [pin, setPin] = useState('')
  const [wrong, setWrong] = useState(false)
  const tryPick = (p) => { if (p.pin) { setPinFor(p); setPin(''); setWrong(false) } else onPick(p.name) }
  const submitPin = () => {
    if (!pinFor) return
    if (pin === String(pinFor.pin)) onPick(pinFor.name)
    else { setWrong(true); setPin('') }
  }
  return (
    <div className="sb-who-scrim">
      <style>{DESK_WHO_CSS}</style>
      <div className="sb-who-card">
        <div className="sb-who-brand">STONEBOOKS</div>
        {pinFor ? (
          <>
            <div className="sb-who-sub">Enter {pinFor.name}'s PIN</div>
            <input className="sb-who-pin" type="password" inputMode="numeric" autoFocus maxLength={4} value={pin}
              onChange={e => { setWrong(false); setPin(e.target.value.replace(/\D/g, '')) }}
              onKeyDown={e => { if (e.key === 'Enter' && pin.length === 4) submitPin() }} />
            {wrong && <div className="sb-who-err">Wrong PIN. Try again.</div>}
            <div className="sb-who-row">
              <button type="button" className="sb-who-btn" onClick={() => setPinFor(null)}>Back</button>
              <button type="button" className="sb-who-btn sb-who-btn-gold" disabled={pin.length !== 4} onClick={submitPin}>Open</button>
            </div>
          </>
        ) : (
          <>
            <div className="sb-who-sub">Who is using this computer?</div>
            <div className="sb-who-list">
              {people.map(p => (
                <button key={p.id || p.name} type="button" className="sb-who-person" onClick={() => tryPick(p)}>
                  <span className="sb-who-avatar">{String(p.name || '?').slice(0, 2).toUpperCase()}</span>
                  <span className="sb-who-main">
                    <span className="sb-who-name">{p.name}</span>
                    <span className="sb-who-dept">{p.is_owner ? 'Owner' : (p.department || 'Staff')}{p.pin ? ' · PIN' : ''}</span>
                  </span>
                </button>
              ))}
            </div>
            <div className="sb-who-note">Your pick sticks on this computer. Orders, tasks and emails made here carry your name. Change it any time from the bottom of the sidebar.</div>
          </>
        )}
      </div>
    </div>
  )
}
const DESK_WHO_CSS = `
  .sb-who-scrim { position: fixed; inset: 0; z-index: 9000; background: rgba(15, 20, 25, 0.78); display: flex; align-items: center; justify-content: center; padding: 20px; }
  .sb-who-card { width: min(440px, 100%); max-height: 90vh; overflow: auto; background: #FBF8F1; border-radius: 14px; padding: 22px 22px 18px; box-shadow: 0 24px 60px rgba(0,0,0,0.45); color: #14161a; font-family: Inter, system-ui, sans-serif; }
  .sb-who-brand { font-size: 12px; letter-spacing: 0.22em; font-weight: 800; color: #9A7209; }
  .sb-who-sub { font-size: 19px; font-weight: 700; margin: 6px 0 14px; }
  .sb-who-list { display: flex; flex-direction: column; gap: 6px; }
  .sb-who-person { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; background: #fff; border: 1px solid #E6DECB; border-radius: 10px; padding: 10px 12px; cursor: pointer; font: inherit; color: inherit; min-width: 0; }
  .sb-who-person:hover { border-color: #9A7209; background: #FFF9E8; }
  .sb-who-avatar { flex: none; width: 36px; height: 36px; border-radius: 50%; background: #0F1419; color: #E9C46A; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 13px; }
  .sb-who-main { display: flex; flex-direction: column; min-width: 0; }
  .sb-who-name { font-weight: 700; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sb-who-dept { font-size: 12px; color: #6b6256; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sb-who-note { font-size: 12px; color: #6b6256; margin-top: 14px; line-height: 1.45; }
  .sb-who-pin { width: 100%; font-size: 26px; letter-spacing: 0.4em; text-align: center; padding: 10px; border: 1.5px solid #E6DECB; border-radius: 10px; font-family: inherit; }
  .sb-who-err { color: #B3261E; font-size: 13px; margin-top: 8px; }
  .sb-who-row { display: flex; gap: 8px; margin-top: 14px; }
  .sb-who-btn { flex: 1; padding: 10px; border-radius: 9px; border: 1px solid #E6DECB; background: #fff; font: inherit; font-weight: 700; cursor: pointer; }
  .sb-who-btn-gold { background: #9A7209; color: #fff; border-color: #9A7209; }
  .sb-who-btn:disabled { opacity: 0.5; cursor: default; }
  .sb-user-switch { display: block; width: 100%; margin-top: 4px; padding: 4px 12px 8px; background: none; border: none; font: inherit; font-size: 11px; color: rgba(255,255,255,0.55); text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sb-user-switch:hover { color: #E9C46A; }
`

const shellStyles = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');

  .sb-root {
    display: grid;
    grid-template-columns: 240px 1fr;
    min-height: 100vh;
    background: var(--sb-bg);
    color: var(--sb-text);
    font-family: var(--sb-font-sans);
    font-size: 15px;
    line-height: 1.55;
  }
  /* Smaller laptops (≤1100px): narrow the fixed sidebar so MAIN reclaims width.
     Nav labels are text-only (no icons), so we narrow to a still-readable 180px
     rather than a 64px icon rail. Large monitors are unchanged. */
  @media (max-width: 1100px) {
    .sb-root { grid-template-columns: 180px 1fr; }
    .sb-sidebar { padding: 20px 12px; }
  }

  .sb-loading {
    min-height: 100vh;
    display: flex; align-items: center; justify-content: center;
    background: var(--sb-bg);
    color: var(--sb-text-muted);
    font-family: var(--sb-font-sans);
    font-size: 15px;
  }

  /* SIDEBAR */
  .sb-sidebar {
    background: var(--sb-sidebar);
    color: var(--sb-text-on-dark);
    display: flex; flex-direction: column;
    padding: 24px 16px;
    border-right: 0.5px solid var(--sb-border);
    position: relative;
  }
  .sb-nav-collapse {
    position: absolute; top: 16px; right: 10px; z-index: 4;
    width: 24px; height: 24px; border-radius: 6px; border: none;
    background: rgba(255,255,255,0.08); color: var(--sb-text-on-dark-muted);
    font-size: 17px; line-height: 1; cursor: pointer;
  }
  .sb-nav-collapse:hover { background: rgba(255,255,255,0.16); color: #fff; }
  .sb-nav-resize { position: absolute; top: 0; right: -3px; width: 6px; height: 100%; cursor: col-resize; z-index: 5; }
  .sb-nav-resize:hover { background: rgba(230,185,85,0.4); }
  .sb-nav-collapsed .sb-sidebar { overflow: hidden; border-right: none; }
  .sb-nav-reopen {
    position: fixed; top: 12px; left: 12px; z-index: 200;
    width: 34px; height: 34px; border-radius: 8px; border: 0.5px solid var(--sb-border);
    background: var(--sb-sidebar); color: var(--sb-text-on-dark); font-size: 15px; cursor: pointer;
  }
  .sb-nav-reopen:hover { background: #1a2028; }
  .sb-sidebar-brand {
    padding: 8px 8px 32px;
    margin-bottom: 16px;
  }
  .sb-sidebar-brand-sub {
    font-size: 10px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--sb-text-on-dark-muted);
    margin-top: 5px;
    padding-left: 2px;
  }
  .sb-nav { flex: 1; display: flex; flex-direction: column; }
  .sb-nav-section-label {
    font-size: 13px;
    font-weight: 500;
    color: var(--sb-text-on-dark-muted);
    padding: 0 12px;
    margin: 28px 0 10px;
  }
  .sb-nav-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    color: var(--sb-text-on-dark-muted);
    font: inherit;
    font-size: 17px;
    font-weight: 600;
    padding: 11px 12px;
    border-radius: var(--sb-r-md);
    cursor: pointer;
    margin-bottom: 2px;
    transition: background 0.15s, color 0.15s;
  }
  .sb-nav-item:hover { background: rgba(255,255,255,0.06); color: var(--sb-text-on-dark); }
  .sb-nav-badge {
    flex-shrink: 0;
    min-width: 19px;
    height: 19px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--sb-bronze);
    color: #1a1206;
    font-size: 11px;
    font-weight: 700;
    line-height: 19px;
    text-align: center;
  }
  .sb-nav-item.on    {
    background: rgba(255,255,255,0.10);
    color: var(--sb-text-on-dark);
    font-weight: 700;
    box-shadow: inset 3px 0 0 var(--sb-bronze);
  }
  .sb-nav-item-action {
    color: var(--sb-text-on-dark);
    font-weight: 700;
  }
  /* HOT-LIST-2 — the Hot List nav item wears its own hot color so it can't be
     missed (Paul: "a tab even above Today in a different color"). */
  .sb-nav-item-hot {
    color: #FF8A7A;
    font-weight: 800;
    letter-spacing: 0.02em;
  }
  .sb-nav-item-hot:hover { background: rgba(179,38,30,0.22); color: #FFB4A8; }
  .sb-nav-item-hot.on {
    background: rgba(179,38,30,0.30);
    color: #FFD9D2;
    box-shadow: inset 3px 0 0 #FF5C4D;
  }
  .sb-nav-badge-hot { background: #B3261E; color: #fff; }
  /* INQUIRIES-1 round 2 (Paul: "a different number, maybe in blue — i just
     want this to stand out more"): bigger, blue, with a soft halo. */
  .sb-nav-badge-inq {
    background: #1D6FA8; color: #fff;
    min-width: 24px; height: 24px; line-height: 24px; padding: 0 8px;
    font-size: 12.5px; font-weight: 800;
    box-shadow: 0 0 0 3px rgba(29,111,168,0.28);
  }
  .sb-sidebar-foot {
    border-top: 0.5px solid rgba(255,255,255,0.06);
    padding-top: 16px;
    margin-top: 16px;
  }
  .sb-user-row {
    display: flex; align-items: center; gap: 10px;
    padding: 8px;
    border-radius: var(--sb-r-md);
    cursor: pointer;
  }
  .sb-user-row:hover { background: rgba(255,255,255,0.06); }
  .sb-user-avatar {
    width: 28px; height: 28px;
    border-radius: var(--sb-r-md);
    background: rgba(255,255,255,0.10);
    color: var(--sb-text-on-dark);
    display: flex; align-items: center; justify-content: center;
    font-family: var(--sb-font-mono);
    font-size: 12px;
    font-weight: 500;
  }
  .sb-user-info { flex: 1; min-width: 0; }
  .sb-user-email {
    font-size: 12px; color: var(--sb-text-on-dark);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .sb-user-shop {
    font-size: 10px;
    font-family: var(--sb-font-mono);
    color: var(--sb-text-on-dark-muted);
    letter-spacing: 0.02em;
  }

  /* MAIN — comfortable side padding (~32px); big-screen padding no longer
     balloons (was 64/80px, which wasted the screen on wide monitors). */
  .sb-main {
    overflow-y: auto;
    overflow-x: hidden;   /* contain wide children — no whole-page horizontal scroll */
    min-width: 0;          /* let the 1fr grid track shrink below child content */
    padding: 32px 32px;
  }
  @media (min-width: 1600px) { .sb-main { padding: 36px 40px; } }
  @media (min-width: 1920px) { .sb-main { padding: 40px 48px; } }

  /* ── Working-surface tiers ────────────────────────────────────────
     .sb-page          → 1080px ceiling — default operational working
                         surface (Jobs list, Today, Customers list).
     .sb-page-hero     → 820px  ceiling — intimate detail / signing
                         surfaces (JobDetail hero, single-record forms).
     .sb-page-wide     → 1440px ceiling — reference / tabular surfaces
                         that benefit from width (Calendar, Reports,
                         Orders table, Customers table).
     Pre-migration .sb-page-wide was max-width:none (panoramic);
     1440 anchors it without losing horizontal headroom.
  */
  /* Widened to use the screen. margin:0 auto centers the surface so the side
     gutters are symmetric instead of one big empty band on the right. */
  .sb-page      { max-width: 1400px; margin: 0 auto; }
  .sb-page-hero { max-width: 820px; }
  .sb-page-head { margin-bottom: 48px; }
  .sb-page-eyebrow {
    font-size: 14px;
    font-weight: 400;
    color: var(--sb-text-muted);
    margin-bottom: 10px;
  }
  .sb-page-title {
    font-size: 32px;
    font-weight: 500;
    letter-spacing: -0.018em;
    color: var(--sb-text);
    margin: 0;
    line-height: 1.15;
  }
  .sb-section-label {
    font-size: 15px;
    font-weight: 500;
    color: var(--sb-text);
    margin: 48px 0 18px;
  }

  .sb-empty {
    background: transparent;
    padding: 40px 0;
    color: var(--sb-text-secondary);
    font-size: 17px;
    line-height: 1.65;
  }

  /* METRICS */
  .sb-metric-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 8px;
  }
  .sb-metric {
    background: transparent;
    padding: 4px 0;
  }
  .sb-metric-label {
    font-size: 14px;
    font-weight: 400;
    color: var(--sb-text-muted);
    margin-bottom: 10px;
  }
  .sb-metric-value {
    font-size: 26px;
    font-weight: 500;
    letter-spacing: -0.018em;
    color: var(--sb-text);
    font-family: var(--sb-font-mono);
    font-variant-numeric: tabular-nums;
  }
  .sb-metric-sub {
    margin-top: 6px;
    font-size: 14px;
    color: var(--sb-text-muted);
  }

  /* QUICK ACTIONS */
  .sb-quick-actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 8px;
    margin-bottom: 16px;
  }
  .sb-quick-action {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 14px 16px;
    text-align: left;
    font: inherit;
    color: inherit;
    cursor: pointer;
    transition: border-color 0.1s;
  }
  .sb-quick-action:hover { border-color: var(--sb-border-hover); }
  .sb-quick-action-title {
    font-size: 14px;
    font-weight: 500;
    color: var(--sb-text);
    margin-bottom: 2px;
  }
  .sb-quick-action-sub {
    font-size: 12px;
    color: var(--sb-text-muted);
  }

  /* LOGIN */
  .sb-login-root {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sb-bg);
    padding: 24px;
  }
  .sb-login-card {
    width: 100%;
    max-width: 360px;
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-lg);
    padding: 32px;
    display: flex;
    flex-direction: column;
  }
  .sb-login-mark { margin-bottom: 28px; padding-bottom: 4px; }
  .sb-login-title {
    font-size: 20px;
    font-weight: 500;
    letter-spacing: -0.01em;
    color: var(--sb-text);
    margin-bottom: 20px;
  }
  .sb-login-sub {
    font-size: 13px;
    color: var(--sb-text-secondary);
    line-height: 1.6;
    margin-bottom: 16px;
  }
  .sb-login-err {
    background: var(--sb-red-bg);
    color: var(--sb-red);
    border-radius: var(--sb-r-md);
    padding: 8px 12px;
    font-size: 12px;
    margin-bottom: 12px;
  }
  .sb-login-toggle {
    margin-top: 12px;
    text-align: center;
  }

  /* FORM PRIMITIVES */
  .sb-label {
    font-size: 11px;
    font-family: var(--sb-font-mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--sb-text-muted);
    margin-bottom: 4px;
    margin-top: 8px;
  }
  .sb-input {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 9px 12px;
    font: inherit;
    color: var(--sb-text);
    margin-bottom: 8px;
    outline: none;
    transition: border-color 0.1s, box-shadow 0.1s;
  }
  .sb-input:focus {
    border-color: var(--sb-border-focus);
    box-shadow: 0 0 0 3px var(--sb-accent-bg);
  }
  .sb-input:disabled { opacity: 0.6; cursor: not-allowed; }

  .sb-btn-primary {
    background: var(--sb-text);
    color: var(--sb-bg);
    border: none;
    border-radius: var(--sb-r-md);
    padding: 11px 20px;
    font: inherit;
    font-size: 15px;
    font-weight: 500;
    cursor: pointer;
    margin-top: 12px;
    transition: opacity 0.15s;
  }
  .sb-btn-primary:hover { opacity: 0.88; }
  .sb-btn-primary:disabled { opacity: 0.4; cursor: not-allowed; }

  .sb-btn-secondary {
    background: transparent;
    color: var(--sb-text);
    border: none;
    border-radius: var(--sb-r-md);
    padding: 9px 16px;
    font: inherit;
    font-size: 15px;
    cursor: pointer;
    transition: background 0.15s;
  }
  .sb-btn-secondary:hover { background: var(--sb-surface-muted); }

  .sb-link {
    background: none; border: none;
    color: var(--sb-accent);
    font: inherit;
    font-size: 15px;
    cursor: pointer;
    padding: 0;
  }
  .sb-link:hover { color: var(--sb-accent-hover); text-decoration: underline; }

  .sb-readonly {
    color: var(--sb-text-secondary);
    font-size: 13px;
  }
  .sb-mono { font-family: var(--sb-font-mono); }

  .sb-helper {
    font-size: 12px;
    color: var(--sb-text-muted);
    line-height: 1.6;
    margin-top: 12px;
  }

  .sb-msg {
    font-size: 12px;
    padding: 6px 10px;
    border-radius: var(--sb-r-sm);
    margin-top: 4px;
  }
  .sb-msg-ok  { background: var(--sb-green-bg); color: var(--sb-green); }
  .sb-msg-err { background: var(--sb-red-bg);   color: var(--sb-red); }

  .sb-form-stack {
    display: flex; flex-direction: column;
    width: 100%; max-width: 280px;
  }

  /* SETTINGS */
  .sb-settings-grid {
    display: grid;
    grid-template-columns: 180px 1fr;
    gap: 32px;
    align-items: flex-start;
  }
  .sb-settings-nav {
    display: flex; flex-direction: column;
    gap: 1px;
  }
  .sb-settings-tab {
    background: transparent;
    border: none;
    padding: 7px 10px;
    text-align: left;
    color: var(--sb-text-secondary);
    border-radius: var(--sb-r-md);
    font: inherit;
    cursor: pointer;
  }
  .sb-settings-tab:hover { background: var(--sb-surface-muted); }
  .sb-settings-tab.on {
    background: var(--sb-surface-muted);
    color: var(--sb-text);
    font-weight: 500;
  }
  .sb-settings-body {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 8px 24px;
  }
  .sb-settings-row {
    display: grid;
    grid-template-columns: 180px 1fr;
    gap: 24px;
    padding: 16px 0;
    border-bottom: 0.5px solid var(--sb-border);
  }
  .sb-settings-row:last-child { border-bottom: none; }
  .sb-settings-row-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--sb-text);
  }
  .sb-settings-row-hint {
    font-size: 11px;
    color: var(--sb-text-muted);
    margin-top: 2px;
    line-height: 1.5;
  }
  .sb-settings-row-control {
    min-width: 0;
  }

  /* SEGMENTED */
  .sb-segmented {
    display: inline-flex;
    background: var(--sb-surface-muted);
    border-radius: var(--sb-r-md);
    padding: 2px;
  }
  .sb-seg {
    background: transparent;
    border: none;
    padding: 5px 12px;
    font: inherit;
    font-size: 12px;
    color: var(--sb-text-secondary);
    border-radius: var(--sb-r-sm);
    cursor: pointer;
  }
  .sb-seg.on {
    background: var(--sb-surface);
    color: var(--sb-text);
    font-weight: 500;
    box-shadow: 0 1px 2px rgba(0,0,0,0.04);
  }

  /* ── WIDE PAGES — reference / tabular tier (defined above with .sb-page) ── */
  .sb-page-wide { max-width: 1720px; }

  /* User row in sidebar */
  .sb-user-row { background: transparent; border: none; font: inherit; color: inherit; width: 100%; text-align: left; }
  .sb-user-photo {
    width: 32px; height: 32px;
    border-radius: var(--sb-r-md);
    object-fit: cover;
    flex-shrink: 0;
  }
  .sb-user-name {
    font-size: 12px;
    color: var(--sb-text-on-dark);
    font-weight: 500;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  /* ── COMMON UTILITY CLASSES ──────────────────────────────────────── */
  .sb-muted { color: var(--sb-text-muted); }
  .sb-num { text-align: right; }
  .sb-prewrap { white-space: pre-wrap; }
  .sb-link-danger { color: var(--sb-red); }
  .sb-link-danger:hover { color: var(--sb-red); opacity: 0.8; }
  .sb-card {
    background: var(--sb-surface);
    border-radius: var(--sb-r-md);
    padding: 20px 24px;
    margin-bottom: 16px;
  }
  .sb-meta-label {
    font-size: 13px;
    font-weight: 500;
    color: var(--sb-text-muted);
    margin-bottom: 6px;
  }

  /* ── CUSTOMERS TAB ─────────────────────────────────────────────── */
  .sb-cust-toolbar {
    display: flex; gap: 8px;
    margin-bottom: 12px;
    flex-wrap: wrap;
  }
  .sb-cust-search { flex: 1; min-width: 240px; margin-bottom: 0; }
  .sb-cust-sort { width: 200px; margin-bottom: 0; }
  .sb-cust-meta {
    font-size: 12px;
    color: var(--sb-text-muted);
    margin-bottom: 12px;
  }

  .sb-cust-table {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    overflow: hidden;
  }
  .sb-cust-row {
    display: grid;
    grid-template-columns: 2fr 1.5fr 1fr 80px 130px 130px;
    gap: 16px;
    padding: 12px 16px;
    border-bottom: 0.5px solid var(--sb-border);
    background: transparent;
    border-left: none; border-right: none; border-top: none;
    font: inherit; color: inherit;
    text-align: left;
    cursor: pointer;
    transition: background 0.1s;
    align-items: center;
  }
  .sb-cust-row:hover { background: var(--sb-surface-muted); }
  .sb-cust-row:last-child { border-bottom: none; }
  .sb-cust-row-head {
    background: var(--sb-bg);
    font-size: 10px;
    font-family: var(--sb-font-mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--sb-text-muted);
    cursor: default;
  }
  .sb-cust-row-head:hover { background: var(--sb-bg); }

  .sb-orders-row {
    grid-template-columns: 90px 1.5fr 1.5fr 100px 110px 110px 130px 80px;
  }

  .sb-cust-name-cell {
    display: flex; align-items: center; gap: 10px;
  }
  .sb-cust-avatar {
    width: 32px; height: 32px;
    border-radius: var(--sb-r-md);
    background: var(--sb-surface-muted);
    color: var(--sb-text-secondary);
    display: flex; align-items: center; justify-content: center;
    font-family: var(--sb-font-mono);
    font-size: 11px;
    font-weight: 500;
    flex-shrink: 0;
  }
  .sb-cust-avatar-lg {
    width: 56px; height: 56px;
    font-size: 18px;
    border-radius: var(--sb-r-lg);
  }
  .sb-cust-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--sb-text);
  }
  .sb-cust-active-tag {
    font-size: 10px;
    color: var(--sb-amber);
    background: var(--sb-amber-bg);
    padding: 1px 6px;
    border-radius: var(--sb-r-sm);
    display: inline-block;
    margin-top: 2px;
    font-family: var(--sb-font-mono);
  }
  .sb-cust-contact {
    font-size: 12px;
    color: var(--sb-text);
    line-height: 1.4;
  }
  .sb-cust-location {
    font-size: 12px;
    color: var(--sb-text-secondary);
  }

  /* CUSTOMER DETAIL */
  .sb-cust-detail-head {
    display: flex; align-items: center; gap: 16px;
    margin-bottom: 8px;
  }
  .sb-cust-detail-meta {
    display: flex; flex-wrap: wrap; gap: 16px;
    margin-top: 6px;
    font-size: 13px;
    color: var(--sb-text-secondary);
  }

  /* ORDER LIST IN DETAIL VIEW */
  .sb-order-list {
    display: flex; flex-direction: column; gap: 8px;
  }
  .sb-order-card {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 12px 16px;
  }
  .sb-order-card-head {
    display: flex; justify-content: space-between; align-items: center;
    margin-bottom: 10px;
  }
  .sb-order-num {
    font-family: var(--sb-font-mono);
    font-size: 13px;
    font-weight: 500;
  }
  .sb-order-meta {
    display: flex; gap: 12px;
    font-size: 11px;
    color: var(--sb-text-secondary);
    margin-top: 2px;
  }
  .sb-order-card-body {
    display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px;
    padding-top: 10px;
    border-top: 0.5px solid var(--sb-border);
  }

  /* STATUS PILL — canonical pill, kept for order/job status displays */
  .sb-status-pill {
    display: inline-block;
    font-size: 13px;
    letter-spacing: 0;
    text-transform: none;
    padding: 4px 10px;
    border-radius: var(--sb-r-sm);
    font-weight: 500;
    color: var(--pill-color, var(--sb-text));
    background: color-mix(in srgb, var(--pill-color, #888) 10%, transparent);
    border: none;
  }

  /* FILTER ROW — quieter: text-link aesthetic, no pill chrome */
  .sb-pill-row {
    display: flex; gap: 16px; flex-wrap: wrap;
    padding: 8px 0 16px;
    align-items: center;
  }
  .sb-pill {
    background: transparent;
    border: none;
    color: var(--sb-text-muted);
    font: inherit;
    font-size: 15px;
    padding: 4px 0;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    cursor: pointer;
    display: inline-flex; align-items: center; gap: 6px;
    transition: color 0.15s;
  }
  .sb-pill:hover { color: var(--sb-text); }
  .sb-pill.on {
    color: var(--sb-text);
    font-weight: 500;
    border-bottom-color: var(--sb-accent);
  }
  .sb-pill-dot {
    width: 6px; height: 6px;
    border-radius: var(--sb-r-full);
    background: var(--pill-dot, currentColor);
    display: inline-block;
  }
  .sb-pill-count {
    font-size: 14px;
    background: transparent;
    padding: 0;
    border-radius: 0;
    color: var(--sb-text-muted);
  }
  .sb-pill-divider {
    width: 1px; height: 14px;
    background: var(--sb-border);
    margin: 0 4px;
    opacity: 0.6;
  }

  /* ── ADD CUSTOMER FORM ─────────────────────────────────────────── */
  .sb-add-form {
    margin: 12px 0;
    padding: 20px 24px;
  }
  .sb-form-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
    margin-top: 12px;
  }
  .sb-field { display: flex; flex-direction: column; }
  .sb-field-wide { grid-column: span 4; }
  .sb-field .sb-input { margin-bottom: 0; }
  .sb-field .sb-label { margin-top: 0; margin-bottom: 4px; }
  .sb-form-actions {
    display: flex; gap: 8px; margin-top: 16px;
  }

  /* ── CALENDAR TAB ──────────────────────────────────────────────── */
  .sb-cal-head { display: flex; justify-content: space-between; align-items: flex-start; }
  .sb-cal-nav { display: flex; gap: 6px; align-items: center; padding-top: 24px; }

  .sb-cal-wrap {
    display: grid;
    grid-template-columns: 1fr 320px;
    gap: 24px;
    margin-top: 16px;
  }
  .sb-cal-months {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }
  @media (max-width: 1100px) {
    .sb-cal-wrap { grid-template-columns: 1fr; }
    .sb-cal-months { grid-template-columns: 1fr; }
  }
  .sb-cal-month {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 16px;
  }
  .sb-cal-month-head {
    font-size: 13px;
    font-weight: 500;
    margin-bottom: 12px;
    color: var(--sb-text);
  }
  .sb-cal-grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
  }
  .sb-cal-dow {
    font-size: 10px;
    font-family: var(--sb-font-mono);
    color: var(--sb-text-muted);
    text-align: center;
    padding: 4px 0;
  }
  .sb-cal-cell {
    background: transparent;
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-sm);
    padding: 6px 6px 4px;
    min-height: 56px;
    cursor: pointer;
    font: inherit;
    color: var(--sb-text);
    text-align: left;
    display: flex; flex-direction: column;
    transition: background 0.1s, border-color 0.1s;
  }
  .sb-cal-cell:hover {
    background: var(--sb-surface-muted);
    border-color: var(--sb-border-hover);
  }
  .sb-cal-blank {
    background: transparent; border-color: transparent;
    cursor: default;
    pointer-events: none;
  }
  .sb-cal-cell.today {
    border-color: var(--sb-accent);
    background: var(--sb-accent-bg);
  }
  .sb-cal-cell.sel {
    background: var(--sb-text);
    color: var(--sb-bg);
    border-color: var(--sb-text);
  }
  .sb-cal-cell.sel .sb-cal-day { color: var(--sb-bg); }
  .sb-cal-cell.overdue { background: var(--sb-red-bg); border-color: var(--sb-red); }
  .sb-cal-day {
    font-size: 12px;
    font-family: var(--sb-font-mono);
    font-weight: 500;
  }
  .sb-cal-dots {
    display: flex; gap: 2px; flex-wrap: wrap;
    margin-top: auto;
    align-items: center;
  }
  .sb-cal-dot {
    width: 6px; height: 6px; border-radius: var(--sb-r-full);
  }
  .sb-cal-more {
    font-size: 9px;
    font-family: var(--sb-font-mono);
    color: inherit;
    opacity: 0.7;
    margin-left: 2px;
  }
  .sb-cal-side {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 16px 18px;
    align-self: flex-start;
    position: sticky;
    top: 24px;
    max-height: calc(100vh - 80px);
    overflow-y: auto;
  }
  .sb-cal-item {
    background: var(--sb-bg);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-sm);
    padding: 10px 12px;
    margin-bottom: 8px;
  }
  .sb-cal-item-head {
    display: flex; justify-content: space-between; align-items: center;
    margin-bottom: 6px;
  }
  .sb-cal-item-body { font-size: 12px; line-height: 1.6; }
  .sb-cal-kind {
    font-size: 10px;
    font-family: var(--sb-font-mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--sb-text-muted);
    margin-top: 4px;
  }

  /* ── REPORTS TAB ───────────────────────────────────────────────── */
  .sb-chart-card {
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 16px 18px;
    margin-bottom: 16px;
  }
  .sb-chart-head { margin-bottom: 12px; }
  .sb-chart-title {
    font-size: 14px;
    font-weight: 500;
    color: var(--sb-text);
  }
  .sb-chart-sub {
    font-size: 11px;
    color: var(--sb-text-muted);
    margin-top: 2px;
  }
  .sb-chart-body { width: 100%; }
  .sb-chart-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  @media (max-width: 980px) {
    .sb-chart-row { grid-template-columns: 1fr; }
  }

  /* Metric accent variants */
  .sb-metric-amber { background: var(--sb-amber-bg); }
  .sb-metric-amber .sb-metric-value { color: var(--sb-amber); }
  .sb-metric-red   { background: var(--sb-red-bg); }
  .sb-metric-red   .sb-metric-value { color: var(--sb-red); }
  .sb-metric-green { background: var(--sb-green-bg); }
  .sb-metric-green .sb-metric-value { color: var(--sb-green); }

  /* ── PROFILE PHOTO ─────────────────────────────────────────────── */
  .sb-photo-row {
    display: flex; align-items: center; gap: 16px;
  }
  .sb-photo-preview {
    width: 80px; height: 80px;
    border-radius: var(--sb-r-md);
    object-fit: cover;
    border: 0.5px solid var(--sb-border);
  }
  .sb-photo-empty {
    width: 80px; height: 80px;
    border-radius: var(--sb-r-md);
    background: var(--sb-surface-muted);
    display: flex; align-items: center; justify-content: center;
    font-family: var(--sb-font-mono);
    font-size: 28px;
    font-weight: 500;
    color: var(--sb-text-secondary);
  }
  .sb-photo-actions {
    display: flex; flex-direction: column; gap: 8px;
  }

  /* ── SPRINT 3n additions ──────────────────────────────────────── */
  .sb-order-card-clickable {
    width: 100%;
    text-align: left;
    font: inherit;
    color: inherit;
    cursor: pointer;
    transition: border-color 0.1s, background 0.1s;
  }
  .sb-order-card-clickable:hover {
    border-color: var(--sb-border-hover);
    background: var(--sb-surface-muted);
  }
  .sb-cal-item-clickable {
    width: 100%;
    text-align: left;
    font: inherit;
    color: inherit;
    cursor: pointer;
    transition: border-color 0.1s, background 0.1s;
  }
  .sb-cal-item-clickable:hover {
    border-color: var(--sb-border-hover);
    background: var(--sb-surface-muted);
  }
  .sb-cust-name-link {
    text-decoration: underline;
    text-decoration-color: var(--sb-border);
    text-underline-offset: 2px;
  }
  .sb-cust-name-link:hover { text-decoration-color: var(--sb-text); }
  .sb-archived-tag {
    display: inline-block;
    font-size: 10px;
    font-family: var(--sb-font-mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    padding: 2px 8px;
    border-radius: var(--sb-r-sm);
    background: var(--sb-surface-muted);
    color: var(--sb-text-muted);
    margin-left: 12px;
    vertical-align: middle;
    font-weight: 500;
  }
  .sb-cust-detail-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: flex-end;
  }

  /* ── ACTION ITEMS (Today) ──────────────────────────────────────── */
    display: flex; flex-direction: column; gap: 4px;
  }
  .sb-action-item {
    display: grid;
    grid-template-columns: 28px 1fr 20px;
    align-items: center;
    gap: 12px;
    width: 100%;
    background: var(--sb-surface);
    border: 0.5px solid var(--sb-border);
    border-radius: var(--sb-r-md);
    padding: 10px 14px;
    text-align: left;
    font: inherit; color: inherit;
    cursor: pointer;
    transition: border-color 0.1s, background 0.1s;
  }
  .sb-action-item:hover {
    border-color: var(--sb-border-hover);
    background: var(--sb-surface-muted);
  }
  .sb-action-icon {
    width: 24px; height: 24px;
    border-radius: var(--sb-r-sm);
    display: flex; align-items: center; justify-content: center;
    font-family: var(--sb-font-mono);
    font-size: 11px;
    font-weight: 700;
  }
  .sb-action-red .sb-action-icon { background: var(--sb-red-bg); color: var(--sb-red); }
  .sb-action-amber .sb-action-icon { background: var(--sb-amber-bg); color: var(--sb-amber); }
  .sb-action-muted .sb-action-icon { background: var(--sb-surface-muted); color: var(--sb-text-muted); }
  .sb-action-label {
    font-size: 13px;
    color: var(--sb-text);
    font-weight: 500;
  }
  .sb-action-meta {
    font-size: 11px;
    color: var(--sb-text-muted);
    margin-top: 2px;
    font-family: var(--sb-font-mono);
  }
  .sb-action-arrow {
    color: var(--sb-text-muted);
    font-size: 14px;
  }

  /* RESPONSIVE */
  @media (max-width: 720px) {
    .sb-root { grid-template-columns: 1fr; }
    .sb-sidebar { display: none; }
    .sb-main { padding: 20px 16px; }
    .sb-settings-grid { grid-template-columns: 1fr; gap: 16px; }
    .sb-settings-row { grid-template-columns: 1fr; gap: 8px; }
    .sb-cust-row { grid-template-columns: 1fr 1fr; gap: 8px; font-size: 12px; }
    .sb-cust-row-head { display: none; }
    .sb-orders-row { grid-template-columns: 1fr 1fr; }
    .sb-form-grid { grid-template-columns: 1fr 1fr; }
    .sb-field-wide { grid-column: span 2; }
  }
`
