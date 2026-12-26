import type { Endpoint, Payload, PayloadRequest } from 'payload'
import { addDataAndFileToRequest, headersWithCors } from 'payload'
import { sql } from '@payloadcms/db-postgres'
import { createHmac, randomInt, timingSafeEqual } from 'crypto'

// Engangskoder på e-post for kundekontoer:
//   Glemt passord (jf. redaktørønske 2026-08-04):
//   POST /commerce/auth/otp/request   { email }                 -> alltid 200 (lekker ikke om kontoen finnes)
//   POST /commerce/auth/otp/verify    { email, code, password } -> verifiserer koden og setter nytt passord
//   Stadfeste e-posten (innlogget kunde):
//   POST /commerce/auth/email/request                           -> sender kode til kontoens egen adresse
//   POST /commerce/auth/email/verify  { code }                  -> adressen er stadfestet
//
// Registrering er åpen og sjekker ikke e-posten, så en konto sier ingenting om hvem
// som eier adressen. Alt som kobles på e-post alene (medlemskap) krever derfor
// hasVerifiedEmail(). Begge kodene beviser at kunden leser innboksen.
//
// Koden er 6 sifre, hashet med PAYLOAD_SECRET sammen med formål og adresse, og gyldig i
// 10 min. Grensene (MAX_*) telles atomisk i databasen, så samtidige forespørsler ikke
// slipper forbi: høyst 50 gjetninger i døgnet per konto.
//
// Under panseret gjenbruker passordbyttet Payloads reset-token (forgotPassword m/
// disableEmail). Frontenden logger inn med det nye passordet etterpå, så vi slipper å
// prege sesjons-cookies selv. Lenke-flyten (/konto/nytt-passord) finnes som reserve.

const json = (req: PayloadRequest, status: number, body: unknown) =>
  Response.json(body, { status, headers: headersWithCors({ headers: new Headers(), req }) })

const OTP_TTL_MS = 10 * 60 * 1000
const MAX_ATTEMPTS = 5 // per kode
const MAX_CODES_PER_DAY = 10
const RESEND_WAIT_S = 60

type Purpose = 'password' | 'email'
type Customer = {
  id: number
  email: string
  verifiedEmail?: string | null
  otpCodeHash?: string | null
  otpResetToken?: string | null
  otpExpiresAt?: string | null
}

/** Har kunden bevist at de eier adressen kontoen har NÅ? Bytter de e-post, må de stadfeste på nytt. */
export const hasVerifiedEmail = (c: { email?: string | null; verifiedEmail?: string | null } | null | undefined): boolean =>
  Boolean(c?.email && c.verifiedEmail === c.email)

// Adressen er med, så en kode sendt til én innboks ikke kan stadfeste en annen.
const hashCode = (purpose: Purpose, email: string, code: string) =>
  createHmac('sha256', process.env.PAYLOAD_SECRET || 'dev-secret-change-me').update(`otp:${purpose}:${email}:${code}`).digest('hex')

async function findCustomer(req: PayloadRequest, where: { email: { equals: string } } | { id: { equals: number | string } }) {
  const r = await req.payload.find({
    collection: 'customers', where, limit: 1, depth: 0, overrideAccess: true, showHiddenFields: true,
  })
  return (r.docs[0] as unknown as Customer) || null
}

const save = (req: PayloadRequest, id: number, data: Record<string, unknown>) =>
  req.payload.update({ collection: 'customers', id, overrideAccess: true, data })

/** Kjører en betinget UPDATE; true hvis raden oppfylte betingelsen. */
async function claim(payload: Payload, query: ReturnType<typeof sql>): Promise<boolean> {
  const res = await (payload.db as any).drizzle.execute(query)
  return res.rows.length > 0
}

/** Plass til én kode til? Høyst én i minuttet og MAX_CODES_PER_DAY i døgnet. */
const claimSend = (payload: Payload, id: number) => {
  const sameDay = sql`"otp_day_start" > now() - interval '1 day'`
  return claim(payload, sql`
    UPDATE "customers" SET
      "otp_codes_sent" = CASE WHEN ${sameDay} THEN "otp_codes_sent" + 1 ELSE 1 END,
      "otp_day_start" = CASE WHEN ${sameDay} THEN "otp_day_start" ELSE now() END,
      "otp_sent_at" = now()
    WHERE "id" = ${id}
      AND ("otp_sent_at" IS NULL OR "otp_sent_at" <= now() - make_interval(secs => ${RESEND_WAIT_S}))
      AND ("otp_day_start" IS NULL OR NOT ${sameDay} OR "otp_codes_sent" < ${MAX_CODES_PER_DAY})
    RETURNING "id"`)
}

/** Bruker opp ett forsøk. Telles FØR koden sjekkes. */
const claimAttempt = (payload: Payload, id: number) =>
  claim(payload, sql`
    UPDATE "customers" SET "otp_attempts" = COALESCE("otp_attempts", 0) + 1
    WHERE "id" = ${id} AND COALESCE("otp_attempts", 0) < ${MAX_ATTEMPTS}
    RETURNING "id"`)

/** Lager og sender en ny kode. false hvis grensen er nådd; forrige kode gjelder da fortsatt. */
async function sendCode(req: PayloadRequest, customer: Customer, purpose: Purpose): Promise<boolean> {
  if (!(await claimSend(req.payload, customer.id))) return false
  const { email } = customer
  // Payloads eget reset-token: koden er bare en brukervennlig nøkkel til det.
  const token = purpose === 'password'
    ? await req.payload.forgotPassword({ collection: 'customers', data: { email }, disableEmail: true })
    : null
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  await save(req, customer.id, {
    otpCodeHash: hashCode(purpose, email, code),
    otpResetToken: token,
    otpExpiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
    otpAttempts: 0,
  })
  const text = purpose === 'password'
    ? { use: 'for å velge nytt passord', ignore: 'passordet er uendret' }
    : { use: 'for å stadfeste e-postadressen din', ignore: 'ingenting skjer uten koden' }
  await req.payload.sendEmail({
    to: email,
    subject: `${code} er engangskoden din – Østre / EKKO`,
    html: `
      <div style="background: #ffffff; padding: 24px; font-family: Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #111111;">
        <p style="font-size: 13px; letter-spacing: 0.12em; text-transform: uppercase; border-bottom: 2px solid #111; padding-bottom: 10px;">Østre&nbsp;/&nbsp;EKKO</p>
        <h1 style="font-size: 22px; margin: 18px 0 8px;">Engangskoden din</h1>
        <p style="font-size: 15px;">Skriv inn koden på nettsiden ${text.use}.
        Den er gyldig i 10 minutter.</p>
        <p style="font-size: 34px; letter-spacing: 0.35em; font-weight: bold; margin: 20px 0; font-family: monospace;">${code}</p>
        <p style="font-size: 13px; color: #777;">Ba du ikke om koden, kan du se bort fra e-posten — ${text.ignore}.</p>
      </div>`,
  })
  return true
}

const GENERIC = { status: 400, error: 'Feil eller utløpt kode — be om en ny.' }

/** null hvis koden stemmer, ellers svaret kunden skal få. */
async function rejectCode(req: PayloadRequest, customer: Customer | null, purpose: Purpose, code: string) {
  if (!customer?.otpCodeHash || !customer.otpExpiresAt) return GENERIC
  if (new Date(customer.otpExpiresAt).getTime() < Date.now()) return GENERIC
  if (!(await claimAttempt(req.payload, customer.id))) return { status: 429, error: 'For mange forsøk — be om en ny kode.' }
  const expected = Buffer.from(customer.otpCodeHash, 'hex')
  const got = Buffer.from(hashCode(purpose, customer.email, code), 'hex')
  return expected.length === got.length && timingSafeEqual(expected, got) ? null : GENERIC
}

/** Koden er brukt opp, og kunden har vist at de leser innboksen. */
const codeUsed = (req: PayloadRequest, customer: Customer) =>
  save(req, customer.id, { otpCodeHash: null, otpResetToken: null, otpExpiresAt: null, otpAttempts: 0, verifiedEmail: customer.email })

const cleanCode = (code: unknown) => String(code || '').replace(/\s+/g, '')

// ---------------------------------------------------------------- glemt passord
const otpRequest: Endpoint = {
  path: '/commerce/auth/otp/request',
  method: 'post',
  handler: async (req) => {
    await addDataAndFileToRequest(req)
    const email = String((req.data as any)?.email || '').toLowerCase().trim()
    if (!email) return json(req, 400, { error: 'email kreves' })

    const customer = await findCustomer(req, { email: { equals: email } })
    if (customer) {
      try {
        await sendCode(req, customer, 'password')
      } catch (err) {
        req.payload.logger.error({ err, email }, 'otp request failed')
      }
    }
    // Alltid samme svar — avslører ikke om kontoen finnes.
    return json(req, 200, { sent: true })
  },
}

const otpVerify: Endpoint = {
  path: '/commerce/auth/otp/verify',
  method: 'post',
  handler: async (req) => {
    await addDataAndFileToRequest(req)
    const d = (req.data || {}) as { email?: string; code?: string; password?: string }
    const email = String(d.email || '').toLowerCase().trim()
    const code = cleanCode(d.code)
    const password = String(d.password || '')
    if (!email || !code || !password) return json(req, 400, { error: 'email, code og password kreves' })
    if (password.length < 8) return json(req, 400, { error: 'Passordet må ha minst 8 tegn' })

    const customer = await findCustomer(req, { email: { equals: email } })
    const rejected = await rejectCode(req, customer, 'password', code)
    if (rejected) return json(req, rejected.status, { error: rejected.error })

    try {
      await req.payload.resetPassword({
        collection: 'customers',
        data: { token: String(customer!.otpResetToken), password },
        overrideAccess: true,
      })
    } catch (err) {
      req.payload.logger.error({ err, email }, 'otp reset failed')
      return json(req, 400, { error: GENERIC.error })
    }
    await codeUsed(req, customer!)
    return json(req, 200, { ok: true })
  },
}

// ---------------------------------------------------------------- stadfeste e-posten
const currentCustomer = (req: PayloadRequest) =>
  req.user?.collection === 'customers' ? findCustomer(req, { id: { equals: req.user.id } }) : null

const emailRequest: Endpoint = {
  path: '/commerce/auth/email/request',
  method: 'post',
  handler: async (req) => {
    const customer = await currentCustomer(req)
    if (!customer) return json(req, 401, { error: 'ikke innlogget' })
    if (hasVerifiedEmail(customer)) return json(req, 200, { verified: true })
    if (!(await sendCode(req, customer, 'email'))) {
      return json(req, 429, { error: 'Vi har nylig sendt deg en kode. Sjekk innboksen, eller prøv igjen senere.' })
    }
    return json(req, 200, { sent: true })
  },
}

const emailVerify: Endpoint = {
  path: '/commerce/auth/email/verify',
  method: 'post',
  handler: async (req) => {
    const customer = await currentCustomer(req)
    if (!customer) return json(req, 401, { error: 'ikke innlogget' })
    await addDataAndFileToRequest(req)
    const rejected = await rejectCode(req, customer, 'email', cleanCode((req.data as any)?.code))
    if (rejected) return json(req, rejected.status, { error: rejected.error })
    await codeUsed(req, customer)
    return json(req, 200, { ok: true })
  },
}

export const otpEndpoints: Endpoint[] = [otpRequest, otpVerify, emailRequest, emailVerify]
