import type { Endpoint, PayloadRequest, Where } from 'payload'
import { addDataAndFileToRequest, headersWithCors } from 'payload'
import { publicNow } from '../versioned'
import { getProvider } from './provider'
import { remainingFor } from './fulfil'
import { verifyQrPayload, qrUrlFor, normalizeQrScan } from './qr'
import { sendTickets } from './email'
import { hasVerifiedEmail } from './auth-otp'

// Ticket shop endpoints (mounted under /api):
//   GET  /commerce/tickets/availability?event=<id|slug>  – public: types + remaining
//   POST /commerce/tickets/checkout                      – customer auth: create order + payment session
//   GET  /commerce/my/tickets                            – customer auth: own tickets w/ QR payloads
//   POST /commerce/my/tickets/email                      – customer auth: (re)send tickets by email
//   GET/POST /commerce/scan/:payload                     – admin auth: door scanning (GET check, POST mark used)
//   GET  /commerce/tickets/:code/pass                    – 501: Apple Wallet pass (needs Pass Type ID cert)

const json = (req: PayloadRequest, status: number, body: unknown) =>
  Response.json(body, { status, headers: headersWithCors({ headers: new Headers(), req }) })

const isCustomer = (req: PayloadRequest) => Boolean(req.user && req.user.collection === 'customers')
const isAdmin = (req: PayloadRequest) => Boolean(req.user && req.user.collection === 'users')

/** Arrangementet for en id eller slug, bare hvis det er synlig for publikum nå:
 * local API går utenom tilgangsreglene, så kladder må filtreres bort her. */
async function findPublicEvent(req: PayloadRequest, ref: string) {
  const byId = Number(ref)
  const match: Where = Number.isSafeInteger(byId) && String(byId) === ref ? { id: { equals: byId } } : { slug: { equals: ref } }
  // fallbackLocale en: billettnavn skrevet kun i EN-visning skal ikke bli null i snapshotet (jf. ordre 6).
  const r = await req.payload.find({ collection: 'events', where: { and: [match, publicNow()] }, limit: 1, depth: 0, fallbackLocale: 'en' })
  return r.docs[0] || null
}

const availability: Endpoint = {
  path: '/commerce/tickets/availability',
  method: 'get',
  handler: async (req) => {
    const ref = new URL(req.url || '', 'http://x').searchParams.get('event')
    if (!ref) return json(req, 400, { error: 'event param required' })
    const event = await findPublicEvent(req, ref)
    if (!event) return json(req, 404, { error: 'event not found' })
    // TicketCo-lenke OVERSTYRER internt billettsystem (glidende overgang):
    // eksterne arrangementer eksponerer ingen interne billettyper.
    if (event.ticketLink) {
      return json(req, 200, {
        event: { id: event.id, slug: event.slug, title: event.title, entryType: event.entryType },
        external: event.ticketLink,
        types: [],
      })
    }
    const types = []
    for (const row of event.ticketTypes || []) {
      if (!row.onSale) continue
      const left = await remainingFor(req.payload, event.id, row)
      types.push({
        typeId: row.id,
        name: row.name,
        priceKr: row.priceKr,
        remaining: left === Infinity ? null : Math.max(0, left),
        soldOut: left !== Infinity && left <= 0,
      })
    }
    return json(req, 200, { event: { id: event.id, slug: event.slug, title: event.title, entryType: event.entryType }, types })
  },
}

const checkout: Endpoint = {
  path: '/commerce/tickets/checkout',
  method: 'post',
  handler: async (req) => {
    if (!isCustomer(req)) return json(req, 401, { error: 'Logg inn for å kjøpe billetter' })
    await addDataAndFileToRequest(req)
    const d = (req.data || {}) as { eventId?: number | string; items?: { typeId: string; quantity: number }[] }
    const items = Array.isArray(d.items) ? d.items.filter((i) => i && i.typeId && Number(i.quantity) > 0) : []
    if (!d.eventId || items.length === 0) return json(req, 400, { error: 'eventId og items kreves' })
    // Hele billetter: 0,01 billett ville kostet 1 % og likevel gitt én. Linjer med samme
    // type slås sammen, ellers sjekkes hver av dem mot hele restantallet.
    const quantities = new Map<string, number>()
    for (const { typeId, quantity } of items) {
      if (!Number.isInteger(Number(quantity))) return json(req, 400, { error: 'Ugyldig antall' })
      quantities.set(typeId, (quantities.get(typeId) ?? 0) + Number(quantity))
    }

    const event = await findPublicEvent(req, String(d.eventId))
    if (!event) return json(req, 404, { error: 'event not found' })
    // TicketCo-lenken overstyrer internt salg — håndheves server-side.
    if (event.ticketLink) return json(req, 409, { error: 'Arrangementet selges via ekstern billettleverandør' })

    // Server-side price + stock validation per row.
    const lines = []
    for (const [typeId, quantity] of quantities) {
      const row = (event.ticketTypes || []).find((r: any) => r.id === typeId)
      if (!row || !row.onSale) return json(req, 400, { error: 'Ugyldig billettype' })
      const qty = Math.min(quantity, 10) // per-order sanity cap
      const left = await remainingFor(req.payload, event.id, row)
      if (left < qty) return json(req, 409, { error: `Utsolgt / for få igjen: ${row.name}` })
      lines.push({ typeId: row.id as string, name: row.name as string, unitPriceOre: Math.round(row.priceKr * 100), quantity: qty })
    }
    const amountOre = lines.reduce((s, l) => s + l.unitPriceOre * l.quantity, 0)

    const user = req.user as unknown as { id: number; email: string; name?: string }
    const provider = getProvider()
    const order = await req.payload.create({
      collection: 'orders',
      data: {
        type: 'ticket',
        status: 'pending',
        amountOre,
        currency: 'NOK',
        provider: provider.name,
        buyerName: user.name || user.email,
        buyerEmail: user.email,
        customer: user.id,
        event: event.id,
        items: lines,
      },
    })
    const session = await provider.createSession({
      orderId: order.id,
      amountOre,
      description: `Billetter – ${event.title}`,
      serverURL: req.payload.config.serverURL,
    })
    await req.payload.update({ collection: 'orders', id: order.id, data: { providerRef: session.providerRef } })
    return json(req, 200, { orderId: order.id, url: session.redirectUrl })
  },
}

const myTickets: Endpoint = {
  path: '/commerce/my/tickets',
  method: 'get',
  handler: async (req) => {
    if (!isCustomer(req)) return json(req, 401, { error: 'ikke innlogget' })
    const r = await req.payload.find({
      collection: 'tickets',
      where: { customer: { equals: req.user!.id } },
      depth: 1,
      limit: 200,
      sort: '-createdAt',
    })
    return json(req, 200, {
      tickets: r.docs.map((t: any) => ({
        id: t.id,
        code: t.ticketCode,
        qrPayload: t.qrPayload,
        status: t.status,
        typeName: t.typeName,
        event: t.event && typeof t.event === 'object'
          ? { title: t.event.title, slug: t.event.slug, date: t.event.date, entryType: t.event.entryType }
          : null,
      })),
    })
  },
}

// Offentlig QR-PNG for en billett — brukes som <img> i billett-e-posten
// (eksterne bilder rendrer inline i tabellen; vedleggene er reserve). Den
// signerte payloaden ER adgangsbeviset (samme innhold som vedlegget), og
// HMAC-valideringen avviser alt som ikke er utstedt av oss.
const qrImage: Endpoint = {
  path: '/commerce/tickets/qr/:payload',
  method: 'get',
  handler: async (req) => {
    const raw = normalizeQrScan(String((req.routeParams as any)?.payload ?? '').replace(/\.png$/, ''))
    const code = verifyQrPayload(raw)
    if (!code) return json(req, 404, { error: 'ukjent QR' })
    const QRCode = (await import('qrcode')).default
    // QR-innholdet er URL-en til billettstatus-siden (/t/<payload>) —
    // iPhone-kameraet åpner den, og dørskanneren normaliserer URL → payload.
    const png = await QRCode.toBuffer(qrUrlFor(code), { width: 480, margin: 2 })
    return new Response(new Uint8Array(png), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        // Innholdet er deterministisk for payloaden — cache hardt.
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    })
  },
}

// Offentlig billettstatus for /t/<payload>-siden (det QR-en peker på når
// publikum skanner den med kameraet). HMAC-validert; viser aldri mer enn det
// innehaveren av QR-en allerede vet. Konsumerer ALDRI billetten.
const ticketStatus: Endpoint = {
  path: '/commerce/tickets/status/:payload',
  method: 'get',
  handler: async (req) => {
    const raw = normalizeQrScan(String(req.routeParams?.payload || ''))
    const code = verifyQrPayload(raw)
    if (!code || code.startsWith('MEM:')) return json(req, 404, { error: 'ukjent billett' })
    const r = await req.payload.find({ collection: 'tickets', where: { ticketCode: { equals: code } }, limit: 1, depth: 1, overrideAccess: true })
    const t = r.docs[0] as any
    if (!t) return json(req, 404, { error: 'ukjent billett' })
    const ev = typeof t.event === 'object' ? t.event : null
    return json(req, 200, {
      status: t.status,
      typeName: t.typeName,
      code: t.ticketCode,
      event: ev ? { title: ev.title, date: ev.date, doorsOpenTime: ev.doorsOpenTime, openingTime: ev.openingTime } : null,
    })
  },
}

const emailMyTickets: Endpoint = {
  path: '/commerce/my/tickets/email',
  method: 'post',
  handler: async (req) => {
    if (!isCustomer(req)) return json(req, 401, { error: 'ikke innlogget' })
    const r = await req.payload.find({
      collection: 'tickets',
      where: { and: [{ customer: { equals: req.user!.id } }, { status: { equals: 'valid' } }] },
      depth: 1,
      limit: 200,
    })
    if (!r.docs.length) return json(req, 404, { error: 'ingen gyldige billetter' })
    type Group = {
      title: string
      date?: string | null
      doorsOpenTime?: string | null
      startTime?: string | null
      tickets: { code: string; typeName: string }[]
    }
    const byEvent = new Map<string, Group>()
    for (const t of r.docs as any[]) {
      const ev = typeof t.event === 'object' ? t.event : null
      const title = ev?.title ?? 'arrangement'
      const g: Group = byEvent.get(title) || {
        title,
        date: ev?.date ?? null,
        doorsOpenTime: ev?.doorsOpenTime ?? null,
        startTime: ev?.openingTime ?? null,
        tickets: [],
      }
      g.tickets.push({ code: t.ticketCode, typeName: t.typeName })
      byEvent.set(title, g)
    }
    const user = req.user as unknown as { email: string; name?: string }
    for (const g of byEvent.values()) {
      await sendTickets(req.payload, {
        to: user.email,
        name: user.name || '',
        eventTitle: g.title,
        eventDate: g.date,
        doorsOpenTime: g.doorsOpenTime,
        startTime: g.startTime,
        tickets: g.tickets,
      })
    }
    return json(req, 200, { sent: true })
  },
}

// Door scanning MVP: staff (admin users) validate a scanned QR payload.
// GET = check without consuming; POST = mark used (idempotent + informative).
const scanHandler = (consume: boolean): Endpoint['handler'] => async (req) => {
  if (!isAdmin(req)) return json(req, 403, { error: 'krever admin-innlogging' })
  // Godtar både rå payload (gamle QR-er) og URL-formen /t/<payload>.
  const payloadStr = normalizeQrScan(String(req.routeParams?.payload || ''))
  const code = verifyQrPayload(payloadStr)
  if (!code) return json(req, 400, { valid: false, error: 'ugyldig/forfalsket QR' })
  // Medlemskort-QR (MEM:<memberId>): vis medlemsstatus for rabatt i døren.
  // Konsumeres aldri — et medlemskap "brukes ikke opp" ved skanning.
  if (code.startsWith('MEM:')) {
    const memberId = code.slice(4)
    const mr = await req.payload.find({ collection: 'members', where: { memberId: { equals: memberId } }, limit: 1, depth: 0 })
    const m = mr.docs[0] as any
    if (!m) return json(req, 404, { valid: false, error: 'ukjent medlem' })
    const active = Boolean(m.validUntil && new Date(m.validUntil) >= new Date())
    return json(req, 200, {
      valid: active,
      member: true,
      typeName: `Medlemskap (${m.membershipType === 'student' ? 'student' : 'ordinært'})`,
      status: active ? 'aktivt' : 'utløpt',
      event: { title: `${m.name} · ${m.memberId} · gyldig til ${String(m.validUntil).slice(0, 10)}` },
    })
  }
  const r = await req.payload.find({ collection: 'tickets', where: { ticketCode: { equals: code } }, depth: 1, limit: 1 })
  const t = r.docs[0] as any
  if (!t) return json(req, 404, { valid: false, error: 'ukjent billett' })
  const info = {
    code: t.ticketCode,
    typeName: t.typeName,
    status: t.status,
    usedAt: t.usedAt || null,
    event: typeof t.event === 'object' ? { title: t.event.title, date: t.event.date } : null,
  }
  if (t.status === 'used') return json(req, 200, { valid: false, alreadyUsed: true, ...info })
  if (t.status !== 'valid') return json(req, 200, { valid: false, ...info })
  if (consume) {
    await req.payload.update({ collection: 'tickets', id: t.id, data: { status: 'used', usedAt: new Date().toISOString() } })
    return json(req, 200, { valid: true, consumed: true, ...info, status: 'used' })
  }
  return json(req, 200, { valid: true, consumed: false, ...info })
}

const scanCheck: Endpoint = { path: '/commerce/scan/:payload', method: 'get', handler: scanHandler(false) }
const scanConsume: Endpoint = { path: '/commerce/scan/:payload', method: 'post', handler: scanHandler(true) }

// Wallet passes (Apple/Google) live in wallet.ts — env-gated on credentials.

export const ticketEndpoints: Endpoint[] = [availability, checkout, myTickets, emailMyTickets, qrImage, ticketStatus, scanCheck, scanConsume]

// ---------------------------------------------------------------------------
// Same-account: membership status for the logged-in customer (the VERIFIED email is
// the join key between customer accounts and the member register).
const myMembership: Endpoint = {
  path: '/commerce/my/membership',
  method: 'get',
  handler: async (req) => {
    if (!isCustomer(req)) return json(req, 401, { error: 'ikke innlogget' })
    // Hvem som helst kan registrere en konto på en annens adresse: vis ingenting før
    // kunden har stadfestet at adressen er deres.
    const account = await req.payload.findByID({ collection: 'customers', id: req.user!.id, depth: 0, showHiddenFields: true })
    if (!hasVerifiedEmail(account as any)) return json(req, 200, { member: null, verifyEmail: true })
    const email = String(account.email).toLowerCase()
    // Relasjonen først (overlever e-postbytte), e-post som fallback — og
    // backfyll relasjonen lazily når e-posten matcher et frittstående medlem.
    let r = await req.payload.find({ collection: 'members', where: { customer: { equals: req.user!.id } }, limit: 1, depth: 0 })
    if (!r.docs[0]) {
      r = await req.payload.find({ collection: 'members', where: { email: { equals: email } }, limit: 1, depth: 0 })
      const found = r.docs[0] as any
      if (found && !found.customer) {
        await req.payload.update({ collection: 'members', id: found.id, data: { customer: req.user!.id } }).catch(() => {})
      }
    }
    const m = r.docs[0] as any
    if (!m) return json(req, 200, { member: null })
    return json(req, 200, {
      member: {
        memberId: m.memberId,
        membershipType: m.membershipType,
        validUntil: m.validUntil,
        active: Boolean(m.validUntil && new Date(m.validUntil) >= new Date()),
      },
    })
  },
}
ticketEndpoints.push(myMembership)
