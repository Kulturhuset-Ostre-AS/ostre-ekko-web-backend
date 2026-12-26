import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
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
    const { body } = await join({ membershipType: 'student', amountOre: 1 })
    assert.equal((await order(body.orderId)).amountOre, 20_000)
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
