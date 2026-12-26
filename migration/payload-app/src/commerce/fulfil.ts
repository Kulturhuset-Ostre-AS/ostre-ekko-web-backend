import type { Payload, RequiredDataFromCollectionSlug } from 'payload'
import { seasonFromKey } from './seasons'
import { sendReceipt, sendTickets } from './email'
import { newTicketCode } from './qr'
import { hasVerifiedEmail } from './auth-otp'

// Fulfilment: what happens when a payment completes. Shared by the mock
// provider today and the real Vipps webhook later — both call completePayment,
// which is idempotent on order status (double webhook delivery is a no-op).

/** Next member ID for the year, e.g. EKKO-2026-0042: one above the highest in use. Counting
 * the members instead would hand out a taken number once one of them has been deleted. */
export async function nextMemberId(payload: Payload, year: number): Promise<string> {
  const prefix = `EKKO-${year}-`
  const res: any = await (payload.db as any).drizzle.execute(
    `SELECT max(substring(member_id from '[0-9]+$')::int) AS n FROM members WHERE member_id ~ '^${prefix}[0-9]+$'`,
  )
  return `${prefix}${String(Number(res.rows[0].n ?? 0) + 1).padStart(4, '0')}`
}

/** Two payments can arrive at once and pick the same number. The unique index stops the
 * second one, which then takes the next number: the buyer has already paid. */
async function createMember(payload: Payload, data: Omit<RequiredDataFromCollectionSlug<'members'>, 'memberId'>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await payload.create({
        collection: 'members',
        data: { ...data, memberId: await nextMemberId(payload, new Date().getFullYear()) },
      })
    } catch (err: any) {
      const taken = err?.data?.errors?.some((e: { path?: string }) => e.path === 'memberId')
      if (!taken || attempt === 5) throw err
    }
  }
}

/** Fortløpende kvitteringsnummer fra receipt_number_seq — tildeles kun ved
 * fullført betaling (bokføringsforskriften § 5-1-1). */
async function assignReceiptNumber(payload: Payload, orderId: number | string): Promise<number | null> {
  try {
    const res: any = await (payload.db as any).drizzle.execute(`SELECT nextval('receipt_number_seq') AS n`)
    const n = Number(res?.rows?.[0]?.n ?? res?.[0]?.n)
    if (!Number.isFinite(n)) return null
    await payload.update({ collection: 'orders', id: orderId, data: { receiptNumber: n } })
    return n
  } catch (err) {
    payload.logger.error({ err, orderId }, 'receipt number assignment failed')
    return null
  }
}

export async function completePayment(
  payload: Payload,
  orderId: number | string,
  event: Record<string, unknown>,
): Promise<{ ok: boolean; already?: boolean; error?: string }> {
  const order = await payload.findByID({ collection: 'orders', id: orderId, depth: 0 })
  if (!order) return { ok: false, error: 'order not found' }
  if (order.status === 'paid') return { ok: true, already: true } // idempotent
  if (order.status !== 'pending') return { ok: false, error: `order is ${order.status}` }

  if (order.type === 'ticket') return fulfilTickets(payload, order, event)

  const season = seasonFromKey(order.season || '')
  if (!season) return { ok: false, error: `bad season on order: ${order.season}` }

  // Upsert member on email (unique index = the renewal key). A renewal updates
  // type/contact info and moves validUntil to the purchased season's end.
  const email = String(order.buyerEmail).toLowerCase().trim()
  const existing = await payload.find({ collection: 'members', where: { email: { equals: email } }, limit: 1, depth: 0 })

  const memberData = {
    name: order.buyerName,
    email,
    address: order.buyerAddress,
    postalCode: order.buyerPostalCode,
    city: order.buyerCity,
    birthYear: order.buyerBirthYear,
    membershipType: (order.membershipType ?? 'ordinary') as 'ordinary' | 'student',
    validUntil: season.validUntil.toISOString(),
    source: 'web' as const,
    consentNewsletter: Boolean(order.consentNewsletter),
  }

  // Eksplisitt konto-kobling: kontoen som har stadfestet medlemmets e-post. En innlogget
  // kjøper kobles ellers bare til et NYTT medlem, så ingen får tilgang til et annet
  // medlem ved å fornye det med en annens adresse.
  const orderCustomer = typeof order.customer === 'object' ? order.customer?.id : order.customer
  const owner = (await payload.find({ collection: 'customers', where: { email: { equals: email } }, limit: 1, depth: 0, showHiddenFields: true })).docs[0]
  const customerId = hasVerifiedEmail(owner as any) ? owner.id : existing.docs[0] ? null : orderCustomer
  if (customerId) (memberData as Record<string, unknown>).customer = customerId

  const member = existing.docs[0]
    ? ((await payload.update({ collection: 'members', id: existing.docs[0].id, data: memberData })) as { id: number; memberId?: string })
    : await createMember(payload, memberData)

  await payload.update({
    collection: 'orders',
    id: order.id,
    data: {
      status: 'paid',
      member: member.id,
      rawEvents: [...(Array.isArray(order.rawEvents) ? order.rawEvents : []), { at: new Date().toISOString(), ...event }],
    },
  })

  const receiptNumber = await assignReceiptNumber(payload, order.id)
  await sendReceipt(payload, {
    to: email,
    name: String(order.buyerName),
    memberId: String(member.memberId),
    membershipType: String(order.membershipType),
    seasonLabel: season.label,
    validUntil: season.validUntil,
    amountOre: Number(order.amountOre),
    receiptNumber,
    orderId: order.id,
    createdAt: (order as any).createdAt ?? null,
    provider: (order as any).provider ?? null,
  })

  return { ok: true }
}

/** Remaining stock for a ticket-type row on an event: max quantity minus issued
 * (non-refunded) tickets. Used by checkout AND re-checked here at fulfilment. */
export async function remainingFor(
  payload: Payload,
  eventId: number | string,
  typeRow: { id?: string | null; quantity?: number | null },
): Promise<number> {
  if (typeof typeRow.quantity !== 'number') return Infinity
  const { totalDocs } = await payload.count({
    collection: 'tickets',
    where: {
      and: [
        { event: { equals: eventId } },
        { typeId: { equals: typeRow.id } },
        { status: { not_equals: 'refunded' } },
      ],
    },
  })
  return typeRow.quantity - totalDocs
}

async function fulfilTickets(
  payload: Payload,
  order: Record<string, any>,
  event: Record<string, unknown>,
): Promise<{ ok: boolean; already?: boolean; error?: string }> {
  const eventId = typeof order.event === 'object' ? order.event?.id : order.event
  // depth 1 + en-fallback: stedsnavn til kvitteringen og billettnavn uten null.
  const eventDoc = await payload.findByID({ collection: 'events', id: eventId, depth: 1, fallbackLocale: 'en' }).catch(() => null)
  if (!eventDoc) return { ok: false, error: 'event not found' }

  // Final stock check (checkout also checks, but payment takes time).
  for (const item of order.items || []) {
    const row = (eventDoc.ticketTypes || []).find((r: any) => r.id === item.typeId)
    if (!row) return { ok: false, error: `unknown ticket type ${item.typeId}` }
    const left = await remainingFor(payload, eventId, row)
    if (left < item.quantity) return { ok: false, error: `utsolgt: ${row.name}` }
  }

  const issued: { code: string; typeName: string }[] = []
  for (const item of order.items || []) {
    for (let i = 0; i < item.quantity; i++) {
      const code = newTicketCode()
      await payload.create({
        collection: 'tickets',
        data: {
          ticketCode: code,
          event: eventId,
          typeId: item.typeId,
          typeName: item.name,
          priceOre: item.unitPriceOre,
          status: 'valid',
          order: order.id,
          customer: typeof order.customer === 'object' ? order.customer?.id : order.customer,
        },
      })
      issued.push({ code, typeName: item.name })
    }
  }

  await payload.update({
    collection: 'orders',
    id: order.id,
    data: {
      status: 'paid',
      rawEvents: [...(Array.isArray(order.rawEvents) ? order.rawEvents : []), { at: new Date().toISOString(), ...event }],
    },
  })

  const receiptNumber = await assignReceiptNumber(payload, order.id)
  const loc0 = Array.isArray((eventDoc as any).location) ? (eventDoc as any).location[0] : null
  const venue = loc0 && typeof loc0 === 'object' ? [loc0.venue || loc0.title, loc0.room].filter(Boolean).join(', ') : null
  await sendTickets(payload, {
    to: String(order.buyerEmail),
    name: String(order.buyerName || ''),
    eventTitle: String(eventDoc.title),
    eventDate: (eventDoc as any).date ?? null,
    doorsOpenTime: (eventDoc as any).doorsOpenTime ?? null,
    startTime: (eventDoc as any).openingTime ?? null,
    venue,
    tickets: issued,
    // Kvitteringsdelen: ordrenr, kjøpstidspunkt, varelinjer, sum, betalingsmåte.
    order: {
      id: order.id,
      receiptNumber,
      createdAt: (order as any).createdAt ?? null,
      items: (order.items ?? []).map((l: any) => ({ name: l.name, quantity: l.quantity, unitPriceOre: l.unitPriceOre })),
      amountOre: (order as any).amountOre ?? null,
      provider: (order as any).provider ?? null,
    },
  })

  return { ok: true }
}
