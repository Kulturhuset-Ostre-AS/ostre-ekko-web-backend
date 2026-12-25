import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { create, PREVIEW, startPayload } from './helpers'

/** Bare det som er publisert, forbi publiseringsdatoen og ikke utløpt, er offentlig. */

const PAST = '2020-01-01T00:00:00.000Z'
const FUTURE = '2100-01-01T00:00:00.000Z'
const VERSIONED = ['events', 'news', 'arena', 'artists', 'performance']
const HIDDEN = {
  Kladd: { _status: 'draft' },
  Planlagt: { postDate: FUTURE },
  Utgaatt: { postDate: PAST, expiryDate: PAST },
}
const VISIBLE = { Synlig: {}, SynligMedDatoer: { postDate: PAST, expiryDate: FUTURE } }
const titles = (docs: any[]) => docs.map((d) => d.title).sort()

let t: Awaited<ReturnType<typeof startPayload>>
const ids: Record<string, number[]> = {}
let main: any

before(async () => {
  t = await startPayload()
  for (const collection of VERSIONED) {
    ids[collection] = []
    for (const [title, data] of Object.entries({ ...HIDDEN, ...VISIBLE })) {
      ids[collection].push((await create(t.payload, collection, { title, ...data })).id)
    }
  }
  const performance = await create(t.payload, 'performance', { title: 'Konsert', artist: ids.artists })
  main = await create(t.payload, 'events', {
    title: 'Festival',
    performances: [performance.id, ...ids.performance],
    linkedEvents: ids.events,
    linkednews: ids.news,
  })
  await t.payload.updateGlobal({ slug: 'ekko_festival_info', data: { linkedFestival: ids.events } as any })
})
after(() => t?.payload.destroy())

it('dekker alle samlinger med utkast', () => {
  const versioned = t.config.collections.filter((c) => c.versions && c.versions.drafts).map((c) => c.slug)
  assert.deepEqual(versioned.sort(), [...VERSIONED].sort())
})

for (const who of ['anonym', 'kunde'] as const) {
  describe(who, () => {
    const headers = () => (who === 'kunde' ? t.customer : {})

    for (const collection of VERSIONED) {
      it(`ser bare det offentlige i ${collection}`, async () => {
        const extra = { events: ['Festival'], performance: ['Konsert'] }[collection] ?? []
        const { body } = await t.rest('GET', `/${collection}?limit=100`, headers())
        assert.deepEqual(titles(body.docs), [...Object.keys(VISIBLE), ...extra].sort())
        // Å be om kladder skal ikke hjelpe
        const drafts = await t.rest('GET', `/${collection}?limit=100&draft=true`, headers())
        for (const title of Object.keys(HIDDEN)) assert.ok(!titles(drafts.body.docs).includes(title), title)
        for (const id of ids[collection].slice(0, Object.keys(HIDDEN).length)) {
          assert.equal((await t.rest('GET', `/${collection}/${id}?draft=true`, headers())).status, 404)
        }
      })
    }

    it('ser ikke det skjulte gjennom et publisert arrangement', async () => {
      const { data } = await t.graphql(
        `query ($id: Int!) { Event(id: $id) {
          performances { title artist { title } } linkedEvents { title } linkednews { title }
        } Ekko_festival_info { linkedFestival { title } } }`,
        headers(),
        { id: main.id },
      )
      const visible = Object.keys(VISIBLE).sort()
      assert.deepEqual(titles(data.Event.performances), ['Konsert', ...visible].sort())
      assert.deepEqual(titles(data.Event.performances.find((p: any) => p.title === 'Konsert').artist), visible)
      assert.deepEqual(titles(data.Event.linkedEvents), visible)
      assert.deepEqual(titles(data.Event.linkednews), visible)
      assert.deepEqual(titles(data.Ekko_festival_info.linkedFestival), visible)
    })
  })
}

it('en kladd oppå et publisert arrangement endrer ikke det publikum ser', async () => {
  const event = await create(t.payload, 'events', { title: 'Publisert' })
  await t.payload.update({ collection: 'events', id: event.id, data: { title: 'Ny kladd' }, draft: true })
  assert.equal((await t.rest('GET', `/events/${event.id}`)).body.title, 'Publisert')
})

it('avpublisering skjuler med en gang', async () => {
  const event = await create(t.payload, 'events', { title: 'Avpublisert' })
  await t.payload.update({ collection: 'events', id: event.id, data: { _status: 'draft' } })
  assert.equal((await t.rest('GET', `/events/${event.id}`)).status, 404)
})

it('redaksjonen og forhåndsvisningen ser alt', async () => {
  for (const headers of [t.editor, PREVIEW]) {
    const { body } = await t.rest('GET', '/news?limit=100', headers)
    assert.deepEqual(titles(body.docs), Object.keys({ ...HIDDEN, ...VISIBLE }).sort())
  }
  const wrong = await t.rest('GET', '/news?limit=100', { 'x-preview-secret': 'feil' })
  assert.deepEqual(titles(wrong.body.docs), Object.keys(VISIBLE).sort())
})

describe('billettsalget', () => {
  const ticketTypes = [{ name: 'Ordinær', priceKr: 100, quantity: 5, onSale: true }]

  it('viser og selger ikke billetter til skjulte arrangementer', async () => {
    for (const [title, data] of Object.entries(HIDDEN)) {
      const event = await create(t.payload, 'events', { title: `Billett${title}`, ticketTypes, ...data })
      for (const ref of [event.id, event.slug]) {
        assert.equal((await t.rest('GET', `/commerce/tickets/availability?event=${ref}`)).status, 404, title)
      }
      const items = [{ typeId: event.ticketTypes[0].id, quantity: 1 }]
      const bought = await t.rest('POST', '/commerce/tickets/checkout', t.customer, { eventId: event.id, items })
      assert.equal(bought.status, 404, title)
    }
    assert.equal((await t.payload.count({ collection: 'orders' })).totalDocs, 0)
  })

  it('selger billetter til et publisert arrangement', async () => {
    const event = await create(t.payload, 'events', { title: 'Til salgs', slug: 'til-salgs', ticketTypes })
    for (const ref of [event.id, event.slug]) {
      const { status, body } = await t.rest('GET', `/commerce/tickets/availability?event=${ref}`)
      assert.equal(status, 200)
      assert.equal(body.types[0].remaining, 5)
    }
    const items = [{ typeId: event.ticketTypes[0].id, quantity: 1 }]
    const { status, body } = await t.rest('POST', '/commerce/tickets/checkout', t.customer, { eventId: event.id, items })
    assert.equal(status, 200)
    assert.ok(body.orderId)
  })
})
