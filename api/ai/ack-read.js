// =============================================================================
// /api/ai/ack-read — read one vendor order acknowledgement (PDF or picture)
// =============================================================================
// PR-ACK-INBOX (Paul 2026-12-04): "Peerless sends me this email called acks. I
// want a way where it analyzes the attachments and confirms that the orders are
// acknowledged." The browser hands this route the storage URL of ONE ack file
// (already cached from the email, or uploaded); Claude reads the page and
// returns what is printed on it as JSON. The read is a PROPOSAL: the screen
// lines it up with the PR and a person confirms. Nothing is written here.
//
// Server-only env (Vercel): ANTHROPIC_API_KEY, SUPABASE_URL (or
// VITE_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY.
// Auth: staff Supabase JWT; portal users rejected (same gate as inquiry-reply).
// Only files in THIS project's storage are fetched (no open URL fetch).
// =============================================================================
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'

const MODEL = 'claude-opus-5-5'
const MAX_BYTES = 12 * 1024 * 1024

const SYSTEM = `You read order acknowledgements that granite suppliers (for example Peerless Granite Company) send to a monument shop, and report exactly what is printed on the page.

Rules:
- Report only what the document shows. Never guess a value. A field that is not on the page is an empty string.
- family_name is the family or job name the supplier prints for the order (Peerless prints it under "Family Name" or "MC - Family Name"). Copy it as printed.
- ack_number is the supplier's own order or acknowledgement number. ack_date is the date on the acknowledgement as YYYY-MM-DD, or an empty string.
- lines: one entry per stone on the page (a die, a base, a marker, a slant and so on). size is the dimensions as printed, in the order printed (for example "2-6 x 0-8 x 3-0"). item_type is the kind of piece in one or two words as printed (Die, Base, Marker, Slant, Hickey, Bevel). color is the granite name as printed. finish is the polish, top, sides and back wording as printed. description is the whole line as printed, for a person to compare by eye. price is the line price as printed, or an empty string.
- total is the order total as printed, or an empty string.
- notes: anything on the page a buyer should notice (a changed size, a ship date, a back-order remark, a request for information). One or two short sentences, or an empty string.
- Some suppliers call the page a Sales Order Confirmation (Glenrock International) and some orders are stock with no family: then family_name is an empty string, ack_number is the Sales Order Number, and each item row is one line with its quantity, its whole description and its SubTotal as price. Delivery or freight charges are not lines; mention them in notes.
- readable is false only when the page cannot be read at all.`

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['readable', 'ack_number', 'ack_date', 'family_name', 'customer_po', 'ship_via', 'terms', 'ship_date', 'total', 'lines', 'notes'],
  properties: {
    readable: { type: 'boolean' },
    ack_number: { type: 'string' },
    ack_date: { type: 'string' },
    family_name: { type: 'string' },
    customer_po: { type: 'string' },
    ship_via: { type: 'string' },
    terms: { type: 'string' },
    ship_date: { type: 'string' },
    total: { type: 'string' },
    notes: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['qty', 'item_type', 'size', 'color', 'finish', 'description', 'price'],
        properties: {
          qty: { type: 'number' },
          item_type: { type: 'string' },
          size: { type: 'string' },
          color: { type: 'string' },
          finish: { type: 'string' },
          description: { type: 'string' },
          price: { type: 'string' },
        },
      },
    },
  },
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' })

  const API_KEY = process.env.ANTHROPIC_API_KEY
  if (!API_KEY) return res.status(500).json({ error: 'ai_not_configured' })
  const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!SUPABASE_URL || !SERVICE_ROLE) return res.status(500).json({ error: 'server_not_configured' })

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } })
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return res.status(401).json({ error: 'not_authenticated' })
  const { data: caller, error: callerErr } = await admin.auth.getUser(token)
  if (callerErr || !caller?.user) return res.status(401).json({ error: 'not_authenticated' })
  const { data: partner } = await admin.from('partner_users').select('id').eq('auth_user_id', caller.user.id).maybeSingle()
  if (partner) return res.status(403).json({ error: 'forbidden' })

  let body = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { return res.status(400).json({ error: 'invalid_json' }) } }
  const url = String(body?.url || '')
  const base = `${SUPABASE_URL.replace(/\/+$/, '')}/storage/v1/object/public/`
  if (!url.startsWith(base)) return res.status(400).json({ error: 'url_rejected', detail: "Only this project's storage files can be read." })

  let bytes, contentType
  try {
    const r = await fetch(url)
    if (!r.ok) return res.status(400).json({ error: 'file_fetch_failed', detail: `HTTP ${r.status}` })
    contentType = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    bytes = Buffer.from(await r.arrayBuffer())
  } catch (e) {
    return res.status(400).json({ error: 'file_fetch_failed', detail: e?.message || 'fetch failed' })
  }
  if (!bytes.length) return res.status(400).json({ error: 'file_empty' })
  if (bytes.length > MAX_BYTES) return res.status(400).json({ error: 'file_too_large', detail: 'The file is over 12 MB.' })

  const isPdf = contentType === 'application/pdf' || /\.pdf(\?|$)/i.test(url) || bytes.subarray(0, 5).toString('latin1') === '%PDF-'
  const imageType = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(contentType) ? contentType : null
  if (!isPdf && !imageType) return res.status(400).json({ error: 'unsupported_file', detail: 'Send a PDF or a picture (JPG, PNG).' })
  const data = bytes.toString('base64')
  const fileBlock = isPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: imageType, data } }

  const client = new Anthropic({ apiKey: API_KEY })
  const params = {
    model: MODEL,
    max_tokens: 8000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: [fileBlock, { type: 'text', text: 'Read this order acknowledgement and report what is printed on it.' }] }],
  }
  let response
  try {
    // Server-side refusal fallback (routes by category; no model list to maintain).
    response = await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
  } catch (e) {
    if (e instanceof Anthropic.BadRequestError) {
      // A platform/plan without the fallback beta — same request, plain path.
      try { response = await client.messages.create(params) } catch (e2) { return res.status(502).json({ error: 'ai_failed', detail: e2?.message || String(e2) }) }
    } else if (e instanceof Anthropic.AuthenticationError) {
      return res.status(500).json({ error: 'ai_not_configured', detail: 'Invalid ANTHROPIC_API_KEY' })
    } else if (e instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ error: 'ai_busy', detail: 'The reader is busy. Try again in a minute.' })
    } else {
      return res.status(502).json({ error: 'ai_failed', detail: e?.message || String(e) })
    }
  }
  if (response.stop_reason === 'refusal') return res.status(502).json({ error: 'ai_refused', detail: response.stop_details?.explanation || 'declined' })
  if (response.stop_reason === 'max_tokens') return res.status(502).json({ error: 'ai_cut_off', detail: 'The read was cut off. Try again.' })
  const text = response.content.filter(b => b.type === 'text').map(b => b.text).join('').trim()
  let read
  try { read = JSON.parse(text) } catch { return res.status(502).json({ error: 'ai_bad_output', detail: 'The reader did not return a readable result.' }) }
  return res.status(200).json({ ok: true, read, model: response.model })
}
