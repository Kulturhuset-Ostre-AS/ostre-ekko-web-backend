import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { qrPayloadFor } from '../src/commerce/qr'
import { create, startPayload } from './helpers'

/** Kjøp av billetter og medlemskap, og kontroll i døren. */

let t: Awaited<ReturnType<typeof startPayload>>
let n = 0
let event: any

const TYPES = [
  { name: 'Ordinær', priceKr: 100, quantity: 3, onSale: true },
  { name: 'Utgått', priceKr: 50, quantity: 3, onSale: false },
]

before(async () => {
  t = await startPayload()
})
after(() => t?.payload.destroy())
beforeEach(async () => {
  event = await create(t.payload, 'events', { title: `Konsert ${++n}`, slug: `konsert-${n}`, ticketTypes: TYPES })
  t.mails.length = 0
})

type Item = { typeId: string; quantity: unknown; priceKr?: number }
const type = (i = 0) => event.ticketTypes[i].id as string
const buy = (items: Item[], headers = t.customer) => t.rest('POST', '/commerce/tickets/checkout', headers, { eventId: event.id, items })
const pay = (order: number, outcome = 'approve') => {
  const form = new FormData()
  form.set('order', String(order))
  form.set('outcome', outcome)
  return t.rest('POST', '/commerce/mock-pay/complete', {}, form)
}
const order = (id: number) => t.payload.findByID({ collection: 'orders', id, depth: 0 }) as Promise<any>
const tickets = async (orderId: number) =>
  (await t.payload.find({ collection: 'tickets', where: { order: { equals: orderId } }, limit: 100 })).docs as any[]
const bought = async (quantity = 1) => {
  const { orderId } = (await buy([{ typeId: type(), quantity }])).body
  await pay(orderId)
  return { orderId, tickets: await tickets(orderId) }
}

describe('billettkjøp', () => {
  it('gir billetter først når de er betalt', async () => {
    const { status, body } = await buy([{ typeId: type(), quantity: 2 }])
    assert.equal(status, 200)
    assert.equal((await tickets(body.orderId)).length, 0)
    await pay(body.orderId)
    assert.equal((await order(body.orderId)).status, 'paid')
    assert.equal((await tickets(body.orderId)).length, 2)
    assert.deepEqual(t.mails.map((m) => m.to), ['kunde@example.com'])
  })

  it('samme betaling to ganger gir ikke flere billetter', async () => {
    const { orderId } = await bought(1)
    await pay(orderId)
    assert.equal((await tickets(orderId)).length, 1)
  })

  it('en avbrutt betaling gir ingen billetter, heller ikke etterpå', async () => {
    const { orderId } = (await buy([{ typeId: type(), quantity: 1 }])).body
    await pay(orderId, 'cancel')
    await pay(orderId)
    assert.equal((await order(orderId)).status, 'failed')
    assert.equal((await tickets(orderId)).length, 0)
  })

  it('prisen kommer fra arrangementet, ikke fra kunden', async () => {
    const { orderId } = (await buy([{ typeId: type(), quantity: 2, priceKr: 1 }])).body
    assert.equal((await order(orderId)).amountOre, 20_000)
  })

  it('krever innlogget kunde', async () => {
    assert.equal((await buy([{ typeId: type(), quantity: 1 }], {} as any)).status, 401)
  })

  it('avviser ugyldige antall', async () => {
    for (const quantity of [0, -1, 0.01, 1.5, 'mange', null]) {
      assert.equal((await buy([{ typeId: type(), quantity }])).status, 400, String(quantity))
    }
  })

  it('avviser billettyper som ikke er til salgs eller ikke finnes', async () => {
    assert.equal((await buy([{ typeId: type(1), quantity: 1 }])).status, 400)
    assert.equal((await buy([{ typeId: 'finnes-ikke', quantity: 1 }])).status, 400)
  })

  it('selger ikke flere enn det finnes, heller ikke fordelt på flere linjer', async () => {
    assert.equal((await buy([{ typeId: type(), quantity: 4 }])).status, 409)
    assert.equal((await buy([{ typeId: type(), quantity: 2 }, { typeId: type(), quantity: 2 }])).status, 409)
  })

  it('sjekker antallet på nytt når betalingen kommer', async () => {
    const first = (await buy([{ typeId: type(), quantity: 2 }])).body.orderId
    const second = (await buy([{ typeId: type(), quantity: 2 }])).body.orderId
    await pay(first)
    await pay(second)
    assert.equal((await tickets(first)).length, 2)
    assert.equal((await tickets(second)).length, 0)
  })

  it('selger ikke selv når arrangementet selges gjennom TicketCo', async () => {
    await t.payload.update({ collection: 'events', id: event.id, data: { ticketLink: 'https://ticketco.example.com/1' } })
    assert.equal((await buy([{ typeId: type(), quantity: 1 }])).status, 409)
  })
})

it('teller bare gyldige billetter av samme type som solgt', async () => {
  const [ordinary, other] = [{ ...TYPES[0], quantity: 1 }, { ...TYPES[0], name: 'Student', quantity: 1 }]
  event = await t.payload.update({ collection: 'events', id: event.id, data: { ticketTypes: [ordinary, other] } })
  const { tickets: [ticket] } = await bought()
  assert.equal((await buy([{ typeId: type(0), quantity: 1 }])).status, 409)
  assert.equal((await buy([{ typeId: type(1), quantity: 1 }])).status, 200)
  await t.payload.update({ collection: 'tickets', id: ticket.id, data: { status: 'refunded' } })
  assert.equal((await buy([{ typeId: type(0), quantity: 1 }])).status, 200)
})

describe('betaling', () => {
  it('kan ikke avbrytes etter at den er fullført', async () => {
    const { orderId } = await bought()
    await pay(orderId, 'cancel')
    assert.equal((await order(orderId)).status, 'paid')
  })

  it('testbetalingen er stengt når Vipps er slått på', async () => {
    const { orderId } = (await buy([{ typeId: type(), quantity: 1 }])).body
    process.env.PAYMENT_PROVIDER = 'vipps'
    try {
      assert.equal((await pay(orderId)).status, 403)
      assert.notEqual((await buy([{ typeId: type(), quantity: 1 }])).status, 200)
    } finally {
      delete process.env.PAYMENT_PROVIDER
    }
    assert.equal((await order(orderId)).status, 'pending')
  })

  it('melder fra når den ikke går gjennom', async () => {
    const { orderId } = (await buy([{ typeId: type(), quantity: 1 }])).body
    assert.equal((await pay(orderId, 'cancel')).status, 302)
    assert.equal((await pay(orderId)).status, 400)
  })

  it('gir fortløpende kvitteringsnummer, bare til betalte ordrer', async () => {
    const unpaid = (await buy([{ typeId: type(), quantity: 1 }])).body.orderId
    const first = await order((await bought()).orderId)
    const second = await order((await bought()).orderId)
    assert.equal((await order(unpaid)).receiptNumber, null)
    assert.ok(first.receiptNumber >= 1000)
    assert.equal(second.receiptNumber, first.receiptNumber + 1)
  })

  it('knytter billetten til kunden, arrangementet og prisen', async () => {
    const { orderId, tickets: [ticket] } = await bought()
    assert.deepEqual(
      [ticket.customer.id, ticket.event.id, ticket.typeId, ticket.priceOre, ticket.order.id],
      [t.customerId, event.id, type(), 10_000, orderId],
    )
  })
})

it('viser hva som er til salgs, og når det er utsolgt', async () => {
  const types = async () => (await t.rest('GET', `/commerce/tickets/availability?event=${event.slug}`)).body.types
  assert.deepEqual(await types(), [{ typeId: type(), name: 'Ordinær', priceKr: 100, remaining: 3, soldOut: false }])
  await bought(3)
  assert.deepEqual(await types(), [{ typeId: type(), name: 'Ordinær', priceKr: 100, remaining: 0, soldOut: true }])
  await t.payload.update({ collection: 'events', id: event.id, data: { ticketLink: 'https://ticketco.example.com/1' } })
  assert.deepEqual(await types(), [])
})

describe('kundens billetter', () => {
  it('vises bare for eieren', async () => {
    const { tickets: [ticket] } = await bought()
    const codes = async (headers: any) => (await t.rest('GET', '/commerce/my/tickets', headers)).body.tickets.map((x: any) => x.code)
    const other = await t.signUp(`annen${n}@example.com`)
    assert.ok((await codes(t.customer)).includes(ticket.ticketCode))
    assert.deepEqual(await codes(other.headers), [])
    assert.deepEqual((await t.rest('GET', '/tickets', other.headers)).body.docs, [])
    assert.equal((await t.rest('GET', `/tickets/${ticket.id}`, other.headers)).status, 404)
  })

  it('sendes på nytt bare til eieren, og bare de gyldige', async () => {
    const owner = await t.signUp(`eier${n}@example.com`)
    const stranger = await t.signUp(`fremmed${n}@example.com`)
    const { orderId } = (await buy([{ typeId: type(), quantity: 2 }], owner.headers as any)).body
    await pay(orderId)
    const [used, valid] = await tickets(orderId)
    await t.payload.update({ collection: 'tickets', id: used.id, data: { status: 'used' } })
    t.mails.length = 0
    assert.equal((await t.rest('POST', '/commerce/my/tickets/email', stranger.headers)).status, 404)
    assert.equal((await t.rest('POST', '/commerce/my/tickets/email', t.editor)).status, 401)
    assert.equal(t.mails.length, 0)
    assert.equal((await t.rest('POST', '/commerce/my/tickets/email', owner.headers)).status, 200)
    assert.deepEqual(t.mails.map((m) => m.to), [`eier${n}@example.com`])
    assert.ok(t.mails[0].html!.includes(valid.ticketCode))
    assert.ok(!t.mails[0].html!.includes(used.ticketCode))
  })

  it('QR-bildet lages bare for koder vi har signert', async () => {
    const { tickets: [ticket] } = await bought()
    assert.equal((await t.rest('GET', `/commerce/tickets/qr/${ticket.qrPayload}.png`)).status, 200)
    assert.equal((await t.rest('GET', `/commerce/tickets/qr/${ticket.ticketCode}.feil.png`)).status, 404)
  })

  it('ordrestatus uten innlogging viser bare statusen', async () => {
    const { orderId } = await bought()
    assert.deepEqual((await t.rest('GET', `/commerce/orders/${orderId}/status`)).body, { status: 'paid' })
  })
})

describe('kontroll i døren', () => {
  const scan = (method: string, payload: string, headers: any = t.editor) => t.rest(method, `/commerce/scan/${payload}`, headers)

  it('slipper hver billett inn én gang', async () => {
    const { tickets: [ticket] } = await bought()
    assert.equal((await scan('GET', ticket.qrPayload)).body.valid, true)
    assert.equal((await scan('POST', ticket.qrPayload)).body.valid, true)
    const again = (await scan('POST', ticket.qrPayload)).body
    assert.deepEqual([again.valid, again.alreadyUsed], [false, true])
  })

  it('slår opp akkurat den billetten som blir skannet', async () => {
    const { tickets: [first, second] } = await bought(2)
    assert.equal((await scan('POST', second.qrPayload)).body.code, second.ticketCode)
    const statuses = await Promise.all([first, second].map(async ({ id }) => (await t.payload.findByID({ collection: 'tickets', id })).status))
    assert.deepEqual(statuses, ['valid', 'used'])
    for (const [ticket, status] of [[first, 'valid'], [second, 'used']]) {
      const { body } = await t.rest('GET', `/commerce/tickets/status/${ticket.qrPayload}`)
      assert.deepEqual([body.code, body.status], [ticket.ticketCode, status])
    }
  })

  it('avviser en signert kode som ikke finnes', async () => {
    const unknown = qrPayloadFor('TKT-finnes-ikke')
    const { status, body } = await scan('POST', unknown)
    assert.deepEqual([status, body.valid], [404, false])
    assert.equal((await t.rest('GET', `/commerce/tickets/status/${unknown}`)).status, 404)
  })

  it('viser om et medlemskort er gyldig', async () => {
    const member = (name: string, validUntil: string) =>
      t.payload.create({ collection: 'members', data: { name, email: `${name}${n}@example.com`, membershipType: 'ordinary', source: 'door', validUntil } })
    const card = async (memberId: string) => (await scan('GET', qrPayloadFor(`MEM:${memberId}`))).body
    const active = await member('gyldig', '2100-01-01')
    const expired = await member('utlopt', '2020-01-01')
    const a = await card(active.memberId!)
    const b = await card(expired.memberId!)
    assert.deepEqual([a.valid, a.status, b.valid, b.status], [true, 'aktivt', false, 'utløpt'])
    assert.ok(a.event.title.includes(active.memberId))
    assert.ok(b.event.title.includes(expired.memberId))
    assert.equal((await card('EKKO-0000-0000')).valid, false)
    // Medlemsnavnet skal ikke kunne leses av andre enn dørvakten.
    assert.equal((await t.rest('GET', `/commerce/tickets/status/${qrPayloadFor(`MEM:${active.memberId}`)}`)).status, 404)
  })

  it('avviser refunderte og forfalskede billetter', async () => {
    const { tickets: [ticket] } = await bought()
    assert.equal((await scan('POST', `${ticket.ticketCode}.AAAAAAAAAAAAAAAA`)).status, 400)
    await t.payload.update({ collection: 'tickets', id: ticket.id, data: { status: 'refunded' } })
    assert.equal((await scan('POST', ticket.qrPayload)).body.valid, false)
  })

  it('kunden kan se status, men ikke bruke opp eller endre billetten', async () => {
    const { tickets: [ticket] } = await bought()
    assert.equal((await scan('POST', ticket.qrPayload, t.customer)).status, 403)
    assert.equal((await t.rest('PATCH', `/tickets/${ticket.id}`, t.customer, { status: 'valid' })).status, 403)
    const { body } = await t.rest('GET', `/commerce/tickets/status/${ticket.qrPayload}`)
    assert.equal(body.status, 'valid')
    assert.doesNotMatch(JSON.stringify(body), /example\.com/)
    assert.equal((await t.rest('GET', `/commerce/tickets/status/${ticket.ticketCode}.feil`)).status, 404)
  })
})

describe('medlemskap', () => {
  // Som om kunden har stadfestet adressen med engangskode (se customer-login.test.ts)
  const verifyEmail = (id: number, verifiedEmail: string) => t.payload.update({ collection: 'customers', id, data: { verifiedEmail } })

  const sales = (salesOpen: boolean) =>
    t.payload.updateGlobal({ slug: 'membership-config', data: { salesOpen, priceOrdinary: 300, priceStudent: 200 } as any })
  const join = (data: object) => t.rest('POST', '/commerce/membership/checkout', {}, { name: 'Kari', email: 'kari@example.com', membershipType: 'ordinary', ...data })
  const members = async () => (await t.payload.find({ collection: 'members', where: { email: { equals: 'kari@example.com' } } })).docs as any[]

  it('selges bare når salget er åpent', async () => {
    await sales(false)
    assert.equal((await join({})).status, 403)
  })

  it('avviser ugyldige opplysninger og bruker prisen fra oppsettet', async () => {
    await sales(true)
    for (const bad of [{ email: 'ikke-epost' }, { name: '' }, { membershipType: 'gratis' }]) {
      assert.equal((await join(bad)).status, 400)
    }
    for (const [membershipType, amountOre] of [['student', 20_000], ['ordinary', 30_000]]) {
      const { body } = await join({ membershipType, amountOre: 1 })
      assert.equal((await order(body.orderId)).amountOre, amountOre)
    }
  })

  it('selges ikke uten pris', async () => {
    await t.payload.updateGlobal({ slug: 'membership-config', data: { salesOpen: true, priceOrdinary: 0 } as any })
    assert.equal((await join({})).status, 500)
  })

  it('fornyer bare kjøperens eget medlemskap og knytter det til kontoen', async () => {
    await sales(true)
    const other = await t.payload.create({
      collection: 'members',
      data: { name: 'Ola', email: `ola${n}@example.com`, membershipType: 'student', source: 'door', validUntil: '2020-01-01' },
    })
    const buyer = await t.signUp(`medlem${n}@example.com`)
    await verifyEmail(buyer.id, `medlem${n}@example.com`)
    const { body } = await t.rest('POST', '/commerce/membership/checkout', {}, { name: 'Liv', email: ` Medlem${n}@Example.com `, membershipType: 'ordinary' })
    await pay(body.orderId)
    const untouched = await t.payload.findByID({ collection: 'members', id: other.id, depth: 0 })
    assert.deepEqual([untouched.name, untouched.validUntil], ['Ola', other.validUntil])
    const member = (await t.payload.find({ collection: 'members', where: { email: { equals: `medlem${n}@example.com` } }, depth: 0 })).docs[0]
    assert.equal(member.customer, buyer.id)
    assert.match(member.memberId!, new RegExp(`^EKKO-${new Date().getFullYear()}-\\d{4}$`))
    assert.equal((await order(body.orderId)).member, member.id)
  })

  it('gir et ledig medlemsnummer etter at et medlem er slettet', async () => {
    await sales(true)
    const door = (name: string) =>
      t.payload.create({ collection: 'members', data: { name, email: `${name}${n}@example.com`, membershipType: 'ordinary', source: 'door', validUntil: '2100-01-01' } })
    const first = await door('forst')
    const last = await door('sist')
    await t.payload.delete({ collection: 'members', id: first.id })
    const { orderId } = (await join({ email: `ny${n}@example.com` })).body
    assert.equal((await pay(orderId)).status, 302)
    const member = await t.payload.findByID({ collection: 'members', id: (await order(orderId)).member })
    const number = (id?: string | null) => Number(id!.split('-')[2])
    assert.equal(number(member.memberId), number(last.memberId) + 1)
  })

  it('gir alle medlemskapet når flere betaler samtidig', async () => {
    await sales(true)
    const orders: number[] = []
    for (let i = 0; i < 4; i++) orders.push((await join({ email: `samtidig${n}-${i}@example.com` })).body.orderId)
    assert.deepEqual(await Promise.all(orders.map(async (id) => (await pay(id)).status)), [302, 302, 302, 302])
    assert.equal(new Set(await Promise.all(orders.map(async (id) => (await order(id)).member))).size, 4)
  })

  it('kunden ser bare sitt eget medlemskap', async () => {
    const mine = async (headers: object) => (await t.rest('GET', '/commerce/my/membership', headers as any)).body.member
    const member = await t.payload.create({
      collection: 'members',
      data: { name: 'Eva', email: `eva${n}@example.com`, membershipType: 'ordinary', source: 'door', validUntil: '2020-01-01' },
    })
    const eva = await t.signUp(`eva${n}@example.com`)
    await verifyEmail(eva.id, `eva${n}@example.com`)
    const stranger = await t.signUp(`ukjent${n}@example.com`)
    await verifyEmail(stranger.id, `ukjent${n}@example.com`)
    assert.equal(await mine(stranger.headers), null)
    for (let i = 0; i < 2; i++) { // først funnet på e-post, så på koblingen til kontoen
      const found = await mine(eva.headers)
      assert.deepEqual([found.memberId, found.active], [member.memberId, false])
    }
    assert.equal((await t.payload.findByID({ collection: 'members', id: member.id, depth: 0 })).customer, eva.id)
    await t.payload.update({ collection: 'members', id: member.id, data: { validUntil: '2100-01-01' } })
    assert.equal((await mine(eva.headers)).active, true)
  })

  it('medlemslisten kan lastes ned av redaksjonen', async () => {
    const member = await t.payload.create({
      collection: 'members',
      data: { name: 'Per "Pelle" Hansen', email: `per${n}@example.com`, membershipType: 'ordinary', source: 'door', validUntil: '2100-01-01' },
    })
    const lines = (await t.rest('GET', '/commerce/members/export.csv', t.editor)).body.split('\n')
    assert.match(lines[0], /memberId;name;email;/)
    assert.ok(lines.some((l: string) => l.startsWith(`"${member.memberId}";"Per ""Pelle"" Hansen";"per${n}@example.com";`)))
  })

  it('gjelder først etter betaling, og fornyelse gir ikke et nytt medlem', async () => {
    await sales(true)
    const first = (await join({})).body.orderId
    assert.equal((await members()).length, 0)
    await pay(first)
    const [member] = await members()
    assert.equal(member.active, true)
    await pay((await join({ email: 'KARI@example.com' })).body.orderId)
    assert.deepEqual((await members()).map((m) => m.memberId), [member.memberId])
  })

  it('å fornye en annens medlemskap gir ikke tilgang til det', async () => {
    await sales(true)
    const member = await t.payload.create({
      collection: 'members',
      data: { name: 'Ola', email: 'ola@example.com', membershipType: 'ordinary', source: 'door', validUntil: '2020-01-01' },
    })
    const buyAs = async (email: string) => {
      const { body } = await t.rest('POST', '/commerce/membership/checkout', t.customer, { name: 'Ola', email, membershipType: 'ordinary' })
      await pay(body.orderId)
      return (await t.payload.find({ collection: 'members', where: { email: { equals: email } }, depth: 0 })).docs[0] as any
    }
    const renewed = await buyAs('ola@example.com')
    assert.equal(renewed.id, member.id)
    assert.equal(renewed.active, true)
    assert.equal(renewed.customer ?? null, null)
    // Et nytt medlem kobles til kontoen som kjøpte det
    assert.equal((await buyAs('ny-medlem@example.com')).customer, t.customerId)
  })

  it('medlemskortet viser navnet som tekst, ikke HTML', async () => {
    const member = await t.payload.create({
      collection: 'members',
      data: { name: '<img src=x onerror=alert(1)>', email: 'html@example.com', membershipType: 'ordinary', source: 'door', validUntil: '2100-01-01' },
    })
    const { status, body } = await t.rest('GET', `/commerce/members/${member.id}/card`, t.editor)
    assert.equal(status, 200)
    assert.ok(!body.includes('<img src=x'))
  })
})
