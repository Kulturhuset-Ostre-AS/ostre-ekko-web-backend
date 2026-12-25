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
export const PASSWORD = 'test-passord-123'
export const PREVIEW = { 'x-preview-secret': process.env.PREVIEW_SECRET }

type Headers = Record<string, string>
export type Result = { status: number; body: any; cookies: Record<string, string>; setCookie: string[] }
export type Mail = { to: string; subject: string; html?: string; text?: string }

export async function startPayload() {
  const { getPayload, handleEndpoints } = await import('payload')
  const { GRAPHQL_POST } = await import('@payloadcms/next/routes')
  const config = (await import('../src/payload.config')).default
  ;(await config).typescript.autoGenerate = false // ellers starter Payload en egen prosess som lager typer
  const payload: Payload = await getPayload({ config })
  payload.logger.level = 'silent' // avviste forespørsler er poenget her, ikke støy
  await (payload.db as any).drizzle.execute('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
  await payload.db.migrate()

  const mails: Mail[] = []
  payload.sendEmail = async (message) => {
    mails.push(message as Mail)
  }

  const init = (method: string, headers: Headers, body?: unknown): RequestInit => ({
    method,
    headers: { ...(body === undefined || body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  })

  const rest = async (method: string, path: string, headers: Headers = {}, body?: unknown): Promise<Result> => {
    const res = await handleEndpoints({ config, request: new Request(BASE + path, init(method, headers, body)) })
    const text = await res.text()
    const setCookie = res.headers.getSetCookie()
    const cookies = Object.fromEntries(setCookie.map((c) => c.split(';')[0].split(/=(.*)/s).slice(0, 2)))
    let parsed: unknown = text
    try {
      parsed = JSON.parse(text)
    } catch {
      // HTML, CSV og bilder
    }
    return { status: res.status, body: parsed, cookies, setCookie }
  }

  const graphql = async (query: string, headers: Headers = {}, variables = {}): Promise<any> => {
    const post = GRAPHQL_POST(config) as (request: Request) => Promise<Response>
    return (await post(new Request(`${BASE}/graphql?locale=nb`, init('POST', headers, { query, variables })))).json()
  }

  /** Registrerer og logger inn en kunde slik nettsiden gjør. */
  const signUp = async (email: string) => {
    const registered = await rest('POST', '/customers', {}, { email, password: PASSWORD })
    const login = await rest('POST', '/customers/login', {}, { email, password: PASSWORD })
    if (!login.body.token) throw new Error(`Kundeinnlogging feilet: ${JSON.stringify(login.body)}`)
    return { id: registered.body.doc.id as number, headers: { Authorization: `JWT ${login.body.token}` } }
  }

  const editor = await payload.create({
    collection: 'users',
    data: { email: 'redaksjon@example.com', password: PASSWORD, enableAPIKey: true, apiKey: 'test-api-key' } as any,
  })
  const customer = await signUp('kunde@example.com') // hvem som helst kan registrere seg

  return {
    config: await config,
    payload,
    rest,
    graphql,
    editorId: editor.id,
    mails,
    signUp,
    customerId: customer.id,
    customer: customer.headers,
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
