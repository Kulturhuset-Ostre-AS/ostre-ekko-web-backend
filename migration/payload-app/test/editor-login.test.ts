import assert from 'node:assert/strict'
import { createHash, createHmac, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test'
import { isoCBOR } from '@simplewebauthn/server/helpers'
import { PASSWORD, startPayload } from './helpers'

/** Innlogging for redaksjonen (src/auth/editor-mfa.ts): ingen økt uten andre faktor. */

const ORIGIN = 'http://localhost:3000'
const SESSION = 'payload-token'

let t: Awaited<ReturnType<typeof startPayload>>
let n = 0
let user: { id: number; email: string }

before(async () => {
  t = await startPayload()
})
after(() => t?.payload.destroy())
// Ny redaktør for hver test, så sperrer og koder ikke smitter.
beforeEach(async () => {
  const email = `redaktor${++n}@example.com`
  user = { id: (await t.payload.create({ collection: 'users', data: { email, password: PASSWORD } as any })).id as number, email }
  t.mails.length = 0
})
afterEach(() => mock.restoreAll())

const post = (path: string, body: object = {}, cookies: Record<string, string> = {}, headers = {}) =>
  t.rest('POST', `/users/mfa${path}`, {
    ...headers,
    ...(Object.keys(cookies).length ? { Cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
  }, body)
const bearer = (token: string) => ({ Authorization: `JWT ${token}` })
const whoAmI = async (token: string) => (await t.rest('GET', '/users/me', bearer(token))).body.user?.email ?? null
const passwordStep = (password = PASSWORD, email = user.email) => post('/password', { email, password })
const mailedCode = () => /\d{6}/.exec(t.mails.at(-1)?.subject ?? '')?.[0] ?? ''
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')
const update = (data: object) => t.payload.update({ collection: 'users', id: user.id, data: data as any })
const logged = async () =>
  (await t.payload.find({ collection: 'sign-in-log' as any, where: { user: { equals: user.id } }, sort: 'id', limit: 50 }))
    .docs.map((d: any) => `${d.method}:${d.result}`)

/** Koden autentiseringsappen viser (RFC 6238), uavhengig av koden som testes. */
function appCode(secret: string, steps = 0): string {
  const bits = [...secret.replace(/\s/g, '')]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps))
  const h = createHmac('sha1', key).update(counter).digest()
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0')
}

/** Hele førstegangsinnloggingen: passord, kode på e-post, oppsett av app. */
async function enroll() {
  const email = await passwordStep()
  const verified = await post('/email/verify', { code: mailedCode() }, email.cookies)
  const { secret } = (await post('/totp/setup', {}, verified.cookies)).body
  const done = await post('/totp/confirm', { code: appCode(secret) }, verified.cookies)
  assert.equal(done.status, 200)
  return { secret: secret as string, backupCodes: done.body.backupCodes as string[], token: done.cookies[SESSION] }
}

describe('passord alene', () => {
  it('gir ingen økt gjennom Payloads vanlige innlogging', async () => {
    const res = await t.rest('POST', '/users/login', {}, { email: user.email, password: PASSWORD })
    assert.equal(res.status, 403)
    assert.equal(res.body.token, undefined)
    assert.ok(!res.cookies[SESSION])
    const gql = await t.graphql(`mutation { loginUser(email: "${user.email}", password: "${PASSWORD}") { token } }`)
    assert.ok(gql.errors)
    assert.equal(gql.data?.loginUser?.token ?? null, null)
  })

  it('gir ingen økt i passordtrinnet', async () => {
    const res = await passwordStep()
    assert.equal(res.body.next, 'email')
    assert.ok(!res.cookies[SESSION])
    assert.match(res.setCookie[0], /HttpOnly; SameSite=Strict/)
  })

  it('gir samme svar for feil passord og ukjent konto', async () => {
    const known = await passwordStep('feil-passord')
    const unknown = await passwordStep('feil-passord', 'finnes-ikke@example.com')
    assert.equal(known.status, 401)
    assert.deepEqual([unknown.status, unknown.body], [known.status, known.body])
    assert.deepEqual(await logged(), ['password:wrongPassword'])
  })

  it('låser kontoen etter fem feil, også for riktig passord', async () => {
    for (let i = 0; i < 5; i++) assert.notEqual((await passwordStep('feil-passord')).status, 200)
    assert.equal((await passwordStep()).status, 429)
  })
})

describe('første innlogging', () => {
  it('krever kode på e-post og oppsett av app før økten finnes', async () => {
    const { token, backupCodes } = await enroll()
    assert.equal(await whoAmI(token), user.email)
    assert.equal(backupCodes.length, 10)
    assert.deepEqual(await logged(), ['email:appAdded', 'email:ok'])
  })

  it('lar ingen hoppe over et trinn', async () => {
    const { cookies } = await passwordStep()
    for (const path of ['/totp/setup', '/totp/confirm', '/passkey/register/options', '/code']) {
      assert.equal((await post(path, { code: '000000' }, cookies)).status, 401, path)
    }
    assert.equal((await post('/email/verify', { code: wrong(mailedCode()) }, cookies)).status, 401)
    assert.equal((await post('/email/verify', { code: '' }, cookies)).status, 401)
  })

  it('godtar ikke en utløpt e-postkode', async () => {
    const { cookies } = await passwordStep()
    await update({ mfaEmailCodeExpires: new Date(Date.now() - 1000).toISOString() })
    assert.equal((await post('/email/verify', { code: mailedCode() }, cookies)).status, 401)
  })

  it('sender ikke ny kode med en gang', async () => {
    await passwordStep()
    await passwordStep()
    assert.equal(t.mails.length, 1)
  })

  it('sender ny kode når det har gått et minutt', async () => {
    await passwordStep()
    const later = Date.now() + 61_000
    mock.method(Date, 'now', () => later)
    await passwordStep()
    assert.equal(t.mails.length, 2)
  })

  it('sperrer etter fem feil koder, også for riktig kode, til det har gått et kvarter', async () => {
    const { cookies } = await passwordStep()
    const code = mailedCode()
    for (let i = 0; i < 5; i++) assert.equal((await post('/email/verify', { code: wrong(code) }, cookies)).status, 401)
    assert.equal((await post('/email/verify', { code }, cookies)).status, 429)
    assert.deepEqual(await logged(), [...Array(4).fill('email:wrongCode'), 'email:codeLocked'])
    const start = Date.now()
    const status = async (minutes: number) => {
      mock.method(Date, 'now', () => start + minutes * 60_000)
      return (await passwordStep()).status
    }
    assert.equal(await status(14), 429)
    assert.equal(await status(16), 200)
  })

  it('sperren gjelder også når appen settes opp', async () => {
    const step = await passwordStep()
    const { cookies } = await post('/email/verify', { code: mailedCode() }, step.cookies)
    const { secret } = (await post('/totp/setup', {}, cookies)).body
    for (let i = 0; i < 5; i++) assert.equal((await post('/totp/confirm', { code: wrong(appCode(secret)) }, cookies)).status, 401)
    assert.equal((await post('/totp/confirm', { code: appCode(secret) }, cookies)).status, 429)
  })

  it('setter ikke opp appen med feil kode', async () => {
    const step = await passwordStep()
    const { cookies } = await post('/email/verify', { code: mailedCode() }, step.cookies)
    const { secret } = (await post('/totp/setup', {}, cookies)).body
    const res = await post('/totp/confirm', { code: wrong(appCode(secret)) }, cookies)
    assert.equal(res.status, 401)
    assert.ok(!res.cookies[SESSION])
  })
})

describe('app og reservekoder', () => {
  it('en appkode gir økt, men bare én gang', async () => {
    const { secret } = await enroll()
    const code = appCode(secret, 1)
    const step = await passwordStep()
    assert.equal(step.body.next, 'code')
    const res = await post('/code', { code }, step.cookies)
    assert.equal(await whoAmI(res.cookies[SESSION]), user.email)
    assert.match(res.setCookie.find((c) => c.startsWith(SESSION))!, /HttpOnly/)
    assert.equal((await post('/code', { code }, (await passwordStep()).cookies)).status, 401)
  })

  it('godtar ikke gamle appkoder', async () => {
    const { secret } = await enroll()
    await update({ mfaTotpLastStep: null })
    assert.equal((await post('/code', { code: appCode(secret, -3) }, (await passwordStep()).cookies)).status, 401)
  })

  it('en reservekode virker én gang', async () => {
    const { backupCodes } = await enroll()
    const res = await post('/code', { code: backupCodes[0].toUpperCase() }, (await passwordStep()).cookies)
    assert.equal(res.body.backupCodesLeft, 9)
    assert.equal(await whoAmI(res.cookies[SESSION]), user.email)
    assert.equal((await post('/code', { code: backupCodes[0] }, (await passwordStep()).cookies)).status, 401)
  })

  it('nye reservekoder gjør de gamle ugyldige', async () => {
    const { backupCodes, token } = await enroll()
    const fresh = (await post('/backup-codes', {}, {}, bearer(token))).body.backupCodes
    const { cookies } = await passwordStep()
    assert.equal((await post('/code', { code: backupCodes[0] }, cookies)).status, 401)
    assert.equal((await post('/code', { code: fresh[0] }, cookies)).status, 200)
  })

  it('sperrer etter fem feil koder, også for riktig kode', async () => {
    const { backupCodes } = await enroll()
    const { cookies } = await passwordStep()
    for (let i = 0; i < 5; i++) assert.equal((await post('/code', { code: 'aaaa-aaaa' }, cookies)).status, 401)
    assert.equal((await post('/code', { code: backupCodes[0] }, cookies)).status, 429)
    assert.equal((await passwordStep()).status, 429)
    assert.ok((await logged()).includes('backup:codeLocked'))
  })
})

it('appen kan fjernes, og da kreves kode på e-post igjen', async () => {
  const { token } = await enroll()
  assert.equal((await post('/totp/remove', {}, {}, bearer(token))).status, 200)
  assert.ok((await logged()).includes('account:appRemoved'))
  assert.equal((await passwordStep()).body.next, 'email')
})

describe('mellomtrinnets cookie', () => {
  it('gjelder bare for sitt eget trinn', async () => {
    const { backupCodes } = await enroll()
    const code = (await passwordStep()).cookies
    await post('/email/verify', { code: '000000' }, code)
    assert.ok(!(await logged()).includes('email:wrongCode')) // stoppet før koden ble sjekket
    await update({ mfaTotpSecret: null })
    const email = await passwordStep()
    assert.equal(email.body.next, 'email')
    assert.equal((await post('/code', { code: backupCodes[0] }, email.cookies)).status, 401)
  })

  it('varer i ti minutter, sendes bare over https og er signert med hemmeligheten vår', async () => {
    assert.match((await passwordStep()).setCookie[0], /Max-Age=600$/)
    process.env.PAYLOAD_PUBLIC_SERVER_URL = 'https://admin.example.com'
    try {
      assert.match((await passwordStep()).setCookie[0], /; Secure$/)
    } finally {
      delete process.env.PAYLOAD_PUBLIC_SERVER_URL
    }
    const { cookies } = await passwordStep()
    const code = mailedCode()
    process.env.PAYLOAD_SECRET = 'annen'
    try {
      assert.equal((await post('/email/verify', { code }, cookies)).status, 401)
    } finally {
      process.env.PAYLOAD_SECRET = 'test-secret'
    }
    assert.equal((await post('/email/verify', { code }, cookies)).status, 200)
  })

  it('kan ikke forfalskes, mangle eller være utløpt', async () => {
    const { backupCodes } = await enroll()
    const { cookies } = await passwordStep()
    const [name, value] = Object.entries(cookies)[0]
    const [payload, mac] = value.split('.')
    const state = JSON.parse(Buffer.from(payload, 'base64url').toString())
    const forged = Buffer.from(JSON.stringify({ ...state, uid: t.editorId, st: 'enroll' })).toString('base64url')
    for (const bad of [{}, { [name]: `${forged}.${mac}` }, { [name]: payload }]) {
      assert.equal((await post('/code', { code: backupCodes[0] }, bad)).status, 401)
      assert.equal((await post('/totp/setup', {}, bad)).status, 401)
    }
    const later = Date.now() + 11 * 60_000
    mock.method(Date, 'now', () => later)
    assert.equal((await post('/code', { code: backupCodes[0] }, cookies)).status, 401)
  })
})

describe('passkey', () => {
  const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url')
  const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest()

  /** En passkey i programvare. */
  function authenticator() {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const { x, y } = publicKey.export({ format: 'jwk' })
    const id = randomBytes(16)
    let counter = 0
    const authData = (verified: boolean, extra: Uint8Array = Buffer.alloc(0)) => {
      const count = Buffer.alloc(4)
      count.writeUInt32BE(counter)
      const flags = 0x01 | (verified ? 0x04 : 0) | (extra.length ? 0x40 : 0)
      return Buffer.concat([sha256('localhost'), Buffer.from([flags]), count, extra])
    }
    const client = (type: string, challenge: string, origin: string) =>
      Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
    const wrap = (response: object) => ({ id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response })
    return {
      register(challenge: string, { verified = true } = {}) {
        const cose = isoCBOR.encode(new Map<number, any>([
          [1, 2], [3, -7], [-1, 1],
          [-2, new Uint8Array(Buffer.from(x!, 'base64url'))], [-3, new Uint8Array(Buffer.from(y!, 'base64url'))],
        ]) as any)
        const credential = Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, cose])
        const attestation = isoCBOR.encode(new Map<string, any>([
          ['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData(verified, credential))],
        ]) as any)
        return wrap({ clientDataJSON: b64(client('webauthn.create', challenge, ORIGIN)), attestationObject: b64(attestation), transports: ['internal'] })
      },
      sign(challenge: string, { origin = ORIGIN, verified = true, key = privateKey } = {}) {
        counter++
        const data = authData(verified)
        const clientData = client('webauthn.get', challenge, origin)
        const signature = createSign('sha256').update(Buffer.concat([data, sha256(clientData)])).sign(key)
        return wrap({ clientDataJSON: b64(clientData), authenticatorData: b64(data), signature: b64(signature) })
      },
    }
  }

  async function register(token: string) {
    const device = authenticator()
    const options = await post('/passkey/register/options', {}, {}, bearer(token))
    const res = await post('/passkey/register/verify', { response: device.register(options.body.challenge), name: 'Mac' }, options.cookies, bearer(token))
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return device
  }
  const start = () => post('/passkey/login/options')

  it('gir økt uten passord', async () => {
    const device = await register((await enroll()).token)
    const { body, cookies } = await start()
    const res = await post('/passkey/login/verify', { response: device.sign(body.challenge) }, cookies)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(await whoAmI(res.cookies[SESSION]), user.email)
  })

  it('kan settes opp ved første innlogging i stedet for app', async () => {
    const step = await passwordStep()
    const enrolling = (await post('/email/verify', { code: mailedCode() }, step.cookies)).cookies
    const options = await post('/passkey/register/options', {}, enrolling)
    const res = await post('/passkey/register/verify', { response: authenticator().register(options.body.challenge) }, { ...enrolling, ...options.cookies })
    assert.equal(await whoAmI(res.cookies[SESSION]), user.email)
    assert.equal(res.body.backupCodes.length, 10)
    const next = await passwordStep()
    assert.deepEqual([next.body.next, next.body.hasTotp, next.body.hasPasskey], ['code', false, true])
    assert.equal((await post('/code', { code: res.body.backupCodes[0] }, next.cookies)).status, 200)
  })

  it('kan bare legges til med en utfordring laget for samme konto, og med brukerbekreftelse', async () => {
    const mine = bearer((await enroll()).token)
    const options = await post('/passkey/register/options', {}, {}, mine)
    const login = await start()
    const add = (challenge: string, cookies: Record<string, string>, headers = mine, verified = true) =>
      post('/passkey/register/verify', { response: authenticator().register(challenge, { verified }) }, cookies, headers)
    assert.equal((await add(options.body.challenge, {})).status, 400)
    assert.equal((await add(login.body.challenge, login.cookies)).status, 400)
    assert.equal((await add(options.body.challenge, options.cookies, t.editor)).status, 400)
    assert.equal((await add(options.body.challenge, options.cookies, mine, false)).status, 400)
    assert.deepEqual((await t.rest('GET', '/users/mfa/status', mine)).body.passkeys, [])
    assert.equal((await add(options.body.challenge, options.cookies)).status, 200)
  })

  it('logger inn eieren av passkeyen, også når flere har en', async () => {
    const first = user
    const device = await register((await enroll()).token)
    const email = `annen-redaktor${n}@example.com`
    user = { id: (await t.payload.create({ collection: 'users', data: { email, password: PASSWORD } as any })).id as number, email }
    const other = await register((await enroll()).token)
    for (const [owner, key] of [[first, device], [user, other]] as const) {
      const { body, cookies } = await start()
      const res = await post('/passkey/login/verify', { response: key.sign(body.challenge) }, cookies)
      assert.equal(await whoAmI(res.cookies[SESSION]), owner.email)
    }
  })

  it('godtar ikke en utfordring laget for å legge til en passkey', async () => {
    const { token } = await enroll()
    const device = await register(token)
    const { body, cookies } = await post('/passkey/register/options', {}, {}, bearer(token))
    assert.equal((await post('/passkey/login/verify', { response: device.sign(body.challenge) }, cookies)).status, 400)
  })

  it('bare den valgte fjernes, og det havner i loggen', async () => {
    const { token } = await enroll()
    const lost = await register(token)
    const kept = await register(token)
    const id = lost.sign('x').id
    await post('/passkey/remove', { id: 'finnes-ikke' }, {}, bearer(token))
    assert.ok(!(await logged()).includes('account:passkeyRemoved'))
    await post('/passkey/remove', { id }, {}, bearer(token))
    assert.ok((await logged()).includes('account:passkeyRemoved'))
    const { body, cookies } = await start()
    assert.equal((await post('/passkey/login/verify', { response: kept.sign(body.challenge) }, cookies)).status, 200)
  })

  it('avvises med feil signatur, nettsted, utfordring eller uten brukerbekreftelse', async () => {
    const device = await register((await enroll()).token)
    const { body, cookies } = await start()
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
    const attempts = {
      'annen nøkkel': device.sign(body.challenge, { key: other }),
      'annet nettsted': device.sign(body.challenge, { origin: 'https://falsk.example.com' }),
      'annen utfordring': device.sign(b64(randomBytes(32))),
      'uten brukerbekreftelse': device.sign(body.challenge, { verified: false }),
      'ukjent passkey': authenticator().sign(body.challenge),
    }
    for (const [what, response] of Object.entries(attempts)) {
      const res = await post('/passkey/login/verify', { response }, cookies)
      assert.equal(res.status, 401, what)
      assert.ok(!res.cookies[SESSION], what)
    }
    assert.equal((await post('/passkey/login/verify', { response: device.sign(body.challenge) })).status, 400)
  })

  it('samme svar kan ikke brukes to ganger', async () => {
    const device = await register((await enroll()).token)
    const { body, cookies } = await start()
    const response = device.sign(body.challenge)
    assert.equal((await post('/passkey/login/verify', { response }, cookies)).status, 200)
    assert.equal((await post('/passkey/login/verify', { response }, cookies)).status, 401)
  })

  it('virker ikke etter at den er fjernet', async () => {
    const { token } = await enroll()
    const device = await register(token)
    const { passkeys } = (await t.rest('GET', '/users/mfa/status', bearer(token))).body
    assert.equal((await post('/passkey/remove', { id: passkeys[0].id }, {}, bearer(token))).status, 200)
    const { body, cookies } = await start()
    assert.equal((await post('/passkey/login/verify', { response: device.sign(body.challenge) }, cookies)).status, 401)
  })
})

describe('kontoen', () => {
  it('innstillingene for innlogging er stengt for andre enn redaksjonen', async () => {
    for (const headers of [{}, t.customer]) {
      assert.equal((await t.rest('GET', '/users/mfa/status', headers)).status, 401)
      for (const path of ['/totp/setup', '/totp/confirm', '/totp/remove', '/passkey/register/options', '/passkey/register/verify', '/passkey/remove', '/backup-codes']) {
        assert.equal((await post(path, {}, {}, headers)).status, 401, path)
      }
    }
  })

  it('hemmeligheter kan verken leses eller skrives gjennom API-et', async () => {
    const { token, backupCodes } = await enroll()
    for (const path of [`/users/${user.id}`, '/users/me', '/users?limit=100']) {
      const text = JSON.stringify((await t.rest('GET', path, bearer(token))).body)
      assert.doesNotMatch(text, /mfaTotp|mfaBackup|mfaPasskeys|mfaEmailCode|"hash"|"salt"/, path)
    }
    await t.rest('PATCH', `/users/${user.id}`, bearer(token), { mfaTotpSecret: null, mfaPasskeys: [], mfaBackupCodes: [] })
    const step = await passwordStep()
    assert.equal(step.body.hasTotp, true)
    assert.equal((await post('/code', { code: backupCodes[0] }, step.cookies)).status, 200)
  })

  it('nytt passord gir ingen økt forbi andre faktor', async () => {
    const { secret } = await enroll()
    const token = await t.payload.forgotPassword({ collection: 'users', data: { email: user.email }, disableEmail: true })
    const res = await t.rest('POST', '/users/reset-password', {}, { token, password: 'nytt-passord-123' })
    assert.equal(res.status, 200)
    assert.equal(res.body.token, undefined)
    assert.equal(await whoAmI(res.cookies[SESSION] ?? ''), null)
    assert.equal((await passwordStep()).status, 401)
    const step = await passwordStep('nytt-passord-123')
    assert.equal(step.body.next, 'code')
    assert.equal((await post('/code', { code: appCode(secret, 1) }, step.cookies)).status, 200)
  })

  it('utlogging avslutter økten', async () => {
    const { token } = await enroll()
    assert.equal((await t.rest('POST', '/users/logout', bearer(token))).status, 200)
    assert.equal(await whoAmI(token), null)
  })

  it('innloggingsloggen setter «sist innlogget», og er stengt for API-nøkler', async () => {
    const lastSignIn = async () => (await t.payload.findByID({ collection: 'users', id: user.id })).lastSignIn
    await passwordStep('feil-passord')
    assert.equal(await lastSignIn() ?? null, null)
    const { token } = await enroll()
    assert.ok(await lastSignIn())
    await t.rest('PATCH', `/users/${user.id}`, bearer(token), { lastSignIn: '2000-01-01' })
    assert.ok(!String(await lastSignIn()).startsWith('2000'))
    for (const slug of ['sign-in-log', 'change-log']) {
      assert.equal((await t.rest('GET', `/${slug}`, bearer(token))).status, 200, slug)
      assert.equal((await t.rest('GET', `/${slug}`, t.editor)).status, 403, slug)
      assert.equal((await t.rest('POST', `/${slug}`, bearer(token), {})).status, 403, slug)
    }
  })

  it('endringer havner i endringsloggen med navn, men loggen kan ikke endres', async () => {
    const { token } = await enroll()
    const { body } = await t.rest('POST', '/tags', bearer(token), { title: `Merke ${n}`, slug: `merke-${n}` })
    const log = await t.rest('GET', `/change-log?where[docId][equals]=${body.doc.id}`, bearer(token))
    assert.deepEqual(log.body.docs.map((d: any) => [d.action, d.userEmail]), [['create', user.email]])
    for (const slug of ['change-log', 'sign-in-log']) {
      assert.equal((await t.rest('DELETE', `/${slug}/1`, bearer(token))).status, 403)
      assert.equal((await t.rest('PATCH', `/${slug}/1`, bearer(token), {})).status, 403)
    }
  })
})
