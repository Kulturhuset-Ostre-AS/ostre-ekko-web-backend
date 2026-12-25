import type { Payload } from 'payload'

/**
 * Testene kjører mot en ekte Payload og Postgres, gjennom de samme REST- og
 * GraphQL-inngangene som nettsiden bruker. Databasen TØMMES for hver testfil, så den
 * må settes eksplisitt og ha «test» i navnet.
 */
const uri = process.env.TEST_DATABASE_URI
if (!uri || !/test/.test(new URL(uri).pathname)) {
  throw new Error('Sett TEST_DATABASE_URI til en egen Postgres-database med «test» i navnet (den blir tømt)')
}
process.env.DATABASE_URI = uri
process.env.PAYLOAD_SECRET = 'test-secret'
process.env.PREVIEW_SECRET = 'test-preview-secret'
process.env.PAYLOAD_MIGRATING = 'true' // skjemaet skal komme fra migreringene, ikke fra dev-push
for (const name of ['GCS_BUCKET', 'RESEND_API_KEY', 'PAYMENT_PROVIDER']) delete process.env[name]

const BASE = 'http://localhost:3000/api'
const PASSWORD = 'test-passord-123'
export const PREVIEW = { 'x-preview-secret': process.env.PREVIEW_SECRET }

type Headers = Record<string, string>
export type Result = { status: number; body: any }

export async function startPayload() {
  const { getPayload, handleEndpoints } = await import('payload')
  const { GRAPHQL_POST } = await import('@payloadcms/next/routes')
  const config = (await import('../src/payload.config')).default
  const payload: Payload = await getPayload({ config })
  payload.logger.level = 'silent' // avviste forespørsler er poenget her, ikke støy
  await (payload.db as any).drizzle.execute('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
  await payload.db.migrate()

  const init = (method: string, headers: Headers, body?: unknown): RequestInit => ({
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  const rest = async (method: string, path: string, headers: Headers = {}, body?: unknown): Promise<Result> => {
    const res = await handleEndpoints({ config, request: new Request(BASE + path, init(method, headers, body)) })
    const text = await res.text()
    try {
      return { status: res.status, body: JSON.parse(text) }
    } catch {
      return { status: res.status, body: text }
    }
  }

  const graphql = async (query: string, headers: Headers = {}, variables = {}): Promise<any> => {
    const post = GRAPHQL_POST(config) as (request: Request) => Promise<Response>
    return (await post(new Request(`${BASE}/graphql?locale=nb`, init('POST', headers, { query, variables })))).json()
  }

  const editor = await payload.create({
    collection: 'users',
    data: { email: 'redaksjon@example.com', password: PASSWORD, enableAPIKey: true, apiKey: 'test-api-key' } as any,
  })
  // Kunden registrerer seg selv, slik hvem som helst kan gjøre.
  const credentials = { email: 'kunde@example.com', password: PASSWORD }
  const registered = await rest('POST', '/customers', {}, credentials)
  const login = await rest('POST', '/customers/login', {}, credentials)
  if (!login.body.token) throw new Error(`Kundeinnlogging feilet: ${JSON.stringify(login.body)}`)

  return {
    config: await config,
    payload,
    rest,
    graphql,
    editorId: editor.id,
    customerId: registered.body.doc.id as number,
    customer: { Authorization: `JWT ${login.body.token}` },
    editor: { Authorization: 'users API-Key test-api-key' },
  }
}

/** Oppretter et dokument direkte i databasen, utenom tilgangsreglene. */
export const create = (payload: Payload, collection: string, data: Record<string, unknown>): Promise<any> =>
  payload.create({
    collection: collection as any,
    data: { slug: String(data.title).toLowerCase(), _status: 'published', ...data } as any,
    draft: data._status === 'draft',
  })
