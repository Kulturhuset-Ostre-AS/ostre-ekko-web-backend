import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, it } from 'node:test'
import { PASSWORD, startPayload } from './helpers'

/** Kundekontoer: innlogging, glemt passord med engangskode, og hva kontoen lekker. */

let t: Awaited<ReturnType<typeof startPayload>>
let n = 0
let email: string
let customer: Awaited<ReturnType<typeof t.signUp>>

before(async () => {
  t = await startPayload()
})
after(() => t?.payload.destroy())
beforeEach(async () => {
  email = `kunde${++n}@example.com`
  customer = await t.signUp(email)
  t.mails.length = 0
})

const NEW = 'nytt-passord-123'
const login = (password = PASSWORD) => t.rest('POST', '/customers/login', {}, { email, password })
const requestCode = async (to = email) => {
  const res = await t.rest('POST', '/commerce/auth/otp/request', {}, { email: to })
  return { res, code: /^\d{6}/.exec(t.mails.at(-1)?.subject ?? '')?.[0] ?? '' }
}
const verify = (code: string, password = NEW, of = email) =>
  t.rest('POST', '/commerce/auth/otp/verify', {}, { email: of, code, password })
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')

describe('innlogging', () => {
  it('virker med riktig passord, og økten gjelder ikke som redaktør', async () => {
    const res = await login()
    assert.equal(res.status, 200)
    assert.match(res.setCookie[0], /HttpOnly/)
    const headers = { Authorization: `JWT ${res.body.token}` }
    assert.equal((await t.rest('GET', '/customers/me', headers)).body.user.email, email)
    assert.equal((await t.rest('GET', '/users/me', headers)).body.user, null)
  })

  it('låses etter ti feil passord', async () => {
    for (let i = 0; i < 10; i++) assert.notEqual((await login('feil-passord')).status, 200)
    assert.notEqual((await login()).status, 200)
  })

  it('cookien virker bare fra våre egne nettsteder', async () => {
    const { cookies } = await login()
    const me = async (Origin: string) =>
      (await t.rest('GET', '/customers/me', { Cookie: `payload-token=${cookies['payload-token']}`, Origin })).body.user?.email ?? null
    assert.equal(await me('http://localhost:5173'), email)
    assert.equal(await me('https://falsk.example.com'), null)
  })

  it('utlogging avslutter økten', async () => {
    assert.equal((await t.rest('POST', '/customers/logout', customer.headers)).status, 200)
    assert.equal((await t.rest('GET', '/customers/me', customer.headers)).body.user, null)
  })

  it('samme e-post kan ikke registreres to ganger', async () => {
    assert.equal((await t.rest('POST', '/customers', {}, { email, password: NEW })).status, 400)
    assert.equal((await login()).status, 200)
  })
})

describe('glemt passord med engangskode', () => {
  it('bytter passordet, og koden virker én gang', async () => {
    const { code } = await requestCode()
    assert.equal((await verify(code)).status, 200)
    assert.equal((await login()).status, 401)
    assert.equal((await login(NEW)).status, 200)
    assert.equal((await verify(code, 'enda-et-passord')).status, 400)
  })

  it('avslører ikke om kontoen finnes', async () => {
    const known = await requestCode()
    const unknown = await requestCode('finnes-ikke@example.com')
    assert.deepEqual([unknown.res.status, unknown.res.body], [known.res.status, known.res.body])
    assert.equal(t.mails.length, 1)
    const a = await verify(wrong(known.code))
    const b = await verify('123456', NEW, 'finnes-ikke@example.com')
    assert.deepEqual([b.status, b.body], [a.status, a.body])
  })

  it('stenger etter fem feil forsøk, også for riktig kode', async () => {
    const { code } = await requestCode()
    for (let i = 0; i < 5; i++) assert.equal((await verify(wrong(code))).status, 400)
    assert.equal((await verify(code)).status, 429)
    assert.equal((await login()).status, 200)
  })

  it('koden varer i ti minutter og slettes når den er brukt', async () => {
    const stored = async () => (await t.payload.findByID({ collection: 'customers', id: customer.id, showHiddenFields: true })) as any
    const { code } = await requestCode(` ${email.toUpperCase()} `)
    const minutes = (new Date((await stored()).otpExpiresAt).getTime() - Date.now()) / 60_000
    assert.ok(minutes > 9 && minutes <= 10, String(minutes))
    assert.equal((await verify(code)).status, 200)
    const { otpCodeHash, otpResetToken, otpExpiresAt } = await stored()
    assert.deepEqual([otpCodeHash, otpResetToken, otpExpiresAt], [null, null, null])
  })

  it('koden lagres hashet med hemmeligheten vår', async () => {
    const { code } = await requestCode()
    process.env.PAYLOAD_SECRET = 'annen'
    try {
      assert.equal((await verify(code)).status, 400)
    } finally {
      process.env.PAYLOAD_SECRET = 'test-secret'
    }
    assert.equal((await verify(code)).status, 200)
  })

  it('sender bare koden, ikke også en lenke', async () => {
    await requestCode()
    assert.equal(t.mails.length, 1)
  })

  it('godtar ikke utløpt kode, en annens kode eller for kort passord', async () => {
    const { code } = await requestCode()
    const other = `annen${n}@example.com`
    await t.signUp(other)
    assert.equal((await verify(code, NEW, other)).status, 400)
    assert.equal((await verify(code, 'kort')).status, 400)
    await t.payload.update({ collection: 'customers', id: customer.id, data: { otpExpiresAt: new Date(Date.now() - 1000).toISOString() } as any })
    assert.equal((await verify(code)).status, 400)
  })

  it('koden og andre hemmeligheter kan ikke leses eller settes gjennom API-et', async () => {
    await requestCode()
    for (const path of ['/customers/me', `/customers/${customer.id}`]) {
      assert.doesNotMatch(JSON.stringify((await t.rest('GET', path, customer.headers)).body), /otp|"hash"|"salt"|resetPassword/)
    }
    await t.rest('PATCH', `/customers/${customer.id}`, customer.headers, { otpAttempts: -100 })
    const doc = await t.payload.findByID({ collection: 'customers', id: customer.id, showHiddenFields: true })
    assert.equal((doc as any).otpAttempts, 0)
  })
})

describe('grenser for engangskoder', () => {
  const limits = (data: object) => t.payload.update({ collection: 'customers', id: customer.id, data: data as any })
  const waited = () => limits({ otpSentAt: new Date(Date.now() - 61_000).toISOString() })

  it('sender ikke ny kode før det har gått et minutt, og den første virker fortsatt', async () => {
    const { code } = await requestCode()
    assert.equal((await requestCode()).res.status, 200) // svaret avslører ikke grensen
    assert.equal(t.mails.length, 1)
    assert.equal((await verify(code)).status, 200)
  })

  it('sender høyst ti koder i døgnet', async () => {
    for (let i = 0; i < 12; i++) {
      await requestCode()
      await waited()
    }
    assert.equal(t.mails.length, 10)
    await limits({ otpDayStart: new Date(Date.now() - 25 * 3_600_000).toISOString() })
    await requestCode()
    assert.equal(t.mails.length, 11)
  })

  it('samtidige forespørsler slipper ikke forbi grensene', async () => {
    await Promise.all(Array.from({ length: 5 }, () => requestCode()))
    assert.equal(t.mails.length, 1)
    const code = /^\d{6}/.exec(t.mails[0].subject)![0]
    const guesses = await Promise.all(Array.from({ length: 12 }, () => verify(wrong(code))))
    assert.equal(guesses.filter((g) => g.status === 400).length, 5)
    assert.equal(guesses.filter((g) => g.status === 429).length, 7)
  })
})

describe('stadfesting av e-post', () => {
  const request = () => t.rest('POST', '/commerce/auth/email/request', customer.headers, {})
  const confirm = (code: string) => t.rest('POST', '/commerce/auth/email/verify', customer.headers, { code })
  const code = () => /^\d{6}/.exec(t.mails.at(-1)?.subject ?? '')?.[0] ?? ''
  const membership = async () => (await t.rest('GET', '/commerce/my/membership', customer.headers)).body
  const addMember = (of = email) => t.payload.create({
    collection: 'members',
    data: { name: 'Medlem', email: of, membershipType: 'ordinary', source: 'door', validUntil: '2100-01-01' },
  })

  it('medlemskapet vises først når e-posten er stadfestet', async () => {
    const { memberId } = await addMember()
    assert.deepEqual(await membership(), { member: null, verifyEmail: true })
    assert.equal((await request()).status, 200)
    assert.equal(t.mails[0].to, email)
    assert.equal((await confirm(wrong(code()))).status, 400)
    assert.deepEqual(await membership(), { member: null, verifyEmail: true })
    assert.equal((await confirm(code())).status, 200)
    assert.equal((await membership()).member.memberId, memberId)
    assert.deepEqual((await request()).body, { verified: true })
  })

  it('nytt passord med engangskode stadfester også e-posten', async () => {
    await addMember()
    await verify((await requestCode()).code)
    const { body } = await login(NEW)
    const res = await t.rest('GET', '/commerce/my/membership', { Authorization: `JWT ${body.token}` })
    assert.ok(res.body.member)
  })

  it('gjelder ikke lenger når kunden bytter til en annens adresse', async () => {
    const victim = `medlem${n}@example.com`
    await addMember(victim)
    await request()
    await confirm(code())
    assert.equal((await t.rest('PATCH', `/customers/${customer.id}`, customer.headers, { email: victim })).status, 200)
    assert.deepEqual(await membership(), { member: null, verifyEmail: true })
  })

  it('en kode sendt til én adresse stadfester ikke en annen', async () => {
    await request()
    await t.rest('PATCH', `/customers/${customer.id}`, customer.headers, { email: `medlem${n}@example.com` })
    assert.equal((await confirm(code())).status, 400)
  })

  it('en stadfestingskode kan ikke brukes til å bytte passord', async () => {
    await request()
    assert.equal((await verify(code())).status, 400)
    assert.equal((await login()).status, 200)
  })

  it('kan ikke settes av kunden selv, heller ikke ved registrering', async () => {
    await t.rest('PATCH', `/customers/${customer.id}`, customer.headers, { verifiedEmail: email })
    assert.equal((await membership()).verifyEmail, true)
    const other = `ny${n}@example.com`
    await t.rest('POST', '/customers', {}, { email: other, password: PASSWORD, verifiedEmail: other })
    const { docs } = await t.payload.find({ collection: 'customers', where: { email: { equals: other } }, showHiddenFields: true })
    assert.equal((docs[0] as any).verifiedEmail ?? null, null)
  })
})
