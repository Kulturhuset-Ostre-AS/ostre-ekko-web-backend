import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { create, startPayload } from './helpers'

/**
 * Hvem som får gjøre hva. Testene går gjennom ALT som finnes i Payload-oppsettet, så en
 * ny samling, global eller et nytt endepunkt er stengt eller får testen til å feile til
 * noen har ført det opp her.
 */

// Samlinger alle kan lese (de med utkast filtreres — se publishing.test.ts).
const PUBLIC_READ = [
  'events', 'news', 'arena', 'artists', 'performance',
  'locations', 'organizers', 'tags', 'media', 'navigationNodes',
]
// Det en kunde får gjøre utover å lese det offentlige: sin egen konto og sine egne billetter.
const CUSTOMER_OWN: Record<string, string[]> = { customers: ['create', 'read', 'update'], tickets: ['read'] }
const ANONYMOUS_OWN: Record<string, string[]> = { customers: ['create'] }

// Egne endepunkter (src/commerce). «public» og «customer» må selv passe på hva de gir ut.
const ENDPOINTS: Record<string, 'public' | 'customer' | 'editor'> = {
  'post /commerce/membership/checkout': 'public',
  'get /commerce/mock-pay': 'public',
  'post /commerce/mock-pay/complete': 'public',
  'get /commerce/orders/:id/status': 'public',
  'get /commerce/members/export.csv': 'editor',
  'get /commerce/config': 'public',
  'get /commerce/tickets/availability': 'public',
  'post /commerce/tickets/checkout': 'customer',
  'get /commerce/my/tickets': 'customer',
  'post /commerce/my/tickets/email': 'customer',
  'get /commerce/my/membership': 'customer',
  'get /commerce/tickets/qr/:payload': 'public',
  'get /commerce/tickets/status/:payload': 'public',
  'get /commerce/scan/:payload': 'editor',
  'post /commerce/scan/:payload': 'editor',
  'get /commerce/reports/sales': 'editor',
  'get /commerce/members/:id/card': 'editor',
  'get /commerce/members/cards': 'editor',
  'get /commerce/wallet/status': 'public',
  'get /commerce/tickets/:code/pass': 'customer',
  'get /commerce/tickets/:code/gpay': 'customer',
  'post /commerce/auth/otp/request': 'public',
  'post /commerce/auth/otp/verify': 'public',
  'post /commerce/auth/email/request': 'customer',
  'post /commerce/auth/email/verify': 'customer',
}

let t: Awaited<ReturnType<typeof startPayload>>
before(async () => {
  t = await startPayload()
})
after(() => t?.payload.destroy())

const collectionRequests = (slug: string): Record<string, [method: string, path: string, body?: object]> => ({
  create: ['POST', `/${slug}`, {}],
  read: ['GET', `/${slug}`],
  readVersions: ['GET', `/${slug}/versions`],
  update: ['PATCH', `/${slug}/1`, {}],
  delete: ['DELETE', `/${slug}/999999`],
})

describe('samlinger', () => {
  for (const who of ['anonym', 'kunde'] as const) {
    it(`${who} får bare det som er ført opp`, async () => {
      const own = who === 'kunde' ? CUSTOMER_OWN : ANONYMOUS_OWN
      const wrong: string[] = []
      // Payloads interne samlinger svarer på hver sin måte over REST; reglene deres sjekkes under.
      for (const c of t.config.collections.filter((c) => !c.slug.startsWith('payload-'))) {
        for (const [op, [method, path, body]] of Object.entries(collectionRequests(c.slug))) {
          if (op === 'readVersions' && !c.versions) continue
          const allowed = own[c.slug]?.includes(op) || (op === 'read' && PUBLIC_READ.includes(c.slug))
          const { status } = await t.rest(method, path, who === 'kunde' ? t.customer : {}, body)
          if ((status === 403) === Boolean(allowed)) wrong.push(`${op} ${c.slug}: ${status}`)
        }
      }
      assert.deepEqual(wrong, [])
    })
  }

  it('reglene stenger kunden ute, også fra Payloads interne samlinger', async () => {
    const { user } = await t.payload.auth({ headers: new Headers(t.customer) })
    assert.equal(user?.collection, 'customers')
    const req = { user, headers: new Headers(), payload: t.payload } as any
    const open: string[] = []
    for (const c of t.config.collections) {
      for (const op of ['create', 'readVersions', 'update', 'delete', 'unlock'] as const) {
        const rule = c.access[op] as ((args: any) => unknown) | undefined
        // Uten regel slipper Payload alle innloggede til.
        if ((rule ? await rule({ req }) : true) && !CUSTOMER_OWN[c.slug]?.includes(op)) open.push(`${op} ${c.slug}`)
      }
    }
    assert.deepEqual(open, [])
  })
})

it('globaler kan leses av alle, men bare endres av redaksjonen', async () => {
  assert.ok(t.config.globals.length > 0)
  for (const { slug } of t.config.globals) {
    assert.equal((await t.rest('GET', `/globals/${slug}`)).status, 200, slug)
    for (const headers of [{}, t.customer]) {
      assert.equal((await t.rest('POST', `/globals/${slug}`, headers, { title: 'endret' })).status, 403, slug)
    }
  }
})

describe('kundekonto', () => {
  it('kan ikke gjøre seg til redaktør', async () => {
    const user = { email: 'ny@example.com', password: 'nytt-passord-123' }
    assert.equal((await t.rest('POST', '/users', t.customer, user)).status, 403)
    assert.equal((await t.rest('PATCH', `/users/${t.editorId}`, t.customer, { password: 'kapret-passord' })).status, 403)
    const created = await t.graphql(
      'mutation { createUser(data: { email: "ny@example.com", password: "nytt-passord-123" }) { id } }',
      t.customer,
    )
    assert.ok(created.errors)
    assert.equal((await t.payload.count({ collection: 'users' })).totalDocs, 1)
  })

  it('kan ikke endre eller slette et arrangement', async () => {
    const event = await create(t.payload, 'events', { title: 'Konsert', entryType: 'event' })
    assert.equal((await t.rest('PATCH', `/events/${event.id}`, t.customer, { title: 'Endret' })).status, 403)
    assert.equal((await t.rest('DELETE', `/events/${event.id}`, t.customer)).status, 403)
    assert.equal((await t.payload.findByID({ collection: 'events', id: event.id })).title, 'Konsert')
  })

  it('ser bare sin egen konto', async () => {
    const other = await t.payload.create({ collection: 'customers', data: { email: 'annen@example.com', password: 'annet-passord-1' } })
    const { body } = await t.rest('GET', '/customers', t.customer)
    assert.deepEqual(body.docs.map((d: any) => d.id), [t.customerId])
    await t.rest('PATCH', `/customers/${other.id}`, t.customer, { name: 'Endret' })
    assert.equal((await t.payload.findByID({ collection: 'customers', id: other.id })).name ?? null, null)
  })
})

describe('egne endepunkter', () => {
  it('er alle ført opp i ENDPOINTS', () => {
    const paths = t.config.endpoints.map((e) => `${e.method} ${e.path}`).filter((p) => p.includes(' /commerce/'))
    assert.deepEqual(paths.filter((p) => !(p in ENDPOINTS)), [])
    assert.deepEqual(Object.keys(ENDPOINTS).filter((p) => !paths.includes(p)), [])
  })

  it('slipper bare inn dem de er for', async () => {
    for (const [endpoint, level] of Object.entries(ENDPOINTS)) {
      if (level === 'public') continue
      const [method, path] = endpoint.split(' ')
      const url = path.replace(/:\w+/, '1')
      const body = method === 'post' ? {} : undefined
      const anonymous = await t.rest(method.toUpperCase(), url, {}, body)
      // 501: Wallet er ikke satt opp i testmiljøet
      assert.ok([401, 403, 404, 501].includes(anonymous.status), `anonym ${endpoint}: ${anonymous.status}`)
      if (level === 'editor') {
        const customer = await t.rest(method.toUpperCase(), url, t.customer, body)
        assert.equal(customer.status, 403, `kunde ${endpoint}`)
      }
    }
  })
})

describe('redaksjonen', () => {
  it('beholder tilgangen, også med API-nøkkel (importen)', async () => {
    const created = await t.rest('POST', '/news', t.editor, { title: 'Nyhet', slug: 'nyhet' })
    assert.equal(created.status, 201)
    const id = created.body.doc.id
    assert.equal((await t.rest('PATCH', `/news/${id}`, t.editor, { title: 'Endret' })).status, 200)
    for (const path of ['/news/versions', '/orders', '/members', '/users', '/payload-locked-documents', '/commerce/members/export.csv']) {
      assert.equal((await t.rest('GET', path, t.editor)).status, 200, path)
    }
    assert.equal((await t.rest('POST', '/globals/about', t.editor, { title: 'Om' })).status, 200)
    assert.equal((await t.rest('DELETE', `/news/${id}`, t.editor)).status, 200)
  })
})
