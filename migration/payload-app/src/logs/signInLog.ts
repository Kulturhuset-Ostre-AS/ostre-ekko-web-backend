import type { CollectionConfig, Field, Payload } from 'payload'
import { isStaff } from './staff'

/**
 * Innloggingslogg (Admin → Innloggingslogg): hvem som har logget inn i admin, når og
 * hvordan, mislykkede forsøk på kontoer som finnes, og endringer i hvordan en konto
 * logger inn (passkey/app lagt til eller fjernet, nye reservekoder).
 *
 * Endringsloggen (changeLog.ts) viser bare hvem som har endret noe; den som logger
 * inn og bare ser seg rundt, setter ingen spor der. Denne gjør det.
 *
 * Innloggingen er Ekkos egen (src/auth/editor-mfa.ts), så loggingen skjer i
 * endepunktene der, via `logSignIn`. Oppføringene kan ikke endres eller slettes
 * fra admin, og bare redaksjonen (ikke API-nøkler) kan lese dem.
 *
 * Mislykkede forsøk logges bare når kontoen finnes, så ingen kan fylle loggen med
 * oppdiktede adresser.
 */

export const SIGN_IN_LOG = 'sign-in-log'

const METHODS = [
  { value: 'passkey', label: 'Passkey' },
  { value: 'app', label: 'Passord + kode fra app' },
  { value: 'backup', label: 'Passord + reservekode' },
  { value: 'email', label: 'Passord + kode på e-post (første gang)' },
  { value: 'password', label: 'Passord' },
  { value: 'account', label: 'Kontosiden' },
] as const

const RESULTS = [
  { value: 'ok', label: 'Logget inn' },
  { value: 'wrongPassword', label: 'Feil passord' },
  { value: 'locked', label: 'Kontoen låst (for mange feil passord)' },
  { value: 'wrongCode', label: 'Feil kode' },
  { value: 'codeLocked', label: 'Sperret (for mange feil koder)' },
  { value: 'passkeyAdded', label: 'Passkey lagt til' },
  { value: 'passkeyRemoved', label: 'Passkey fjernet' },
  { value: 'appAdded', label: 'Autentiseringsapp satt opp' },
  { value: 'appRemoved', label: 'Autentiseringsapp fjernet' },
  { value: 'backupCodes', label: 'Nye reservekoder laget' },
] as const

export type SignInMethod = (typeof METHODS)[number]['value']
export type SignInResult = (typeof RESULTS)[number]['value']

/**
 * Skriv en oppføring. Feiler loggen, stopper det aldri innloggingen. Er det en
 * fullført innlogging, settes også «Sist innlogget» på kontoen, rett i databasen
 * (ingen kroker), så innloggingen ikke dukker opp som en endring i endringsloggen.
 */
export async function logSignIn(
  payload: Payload,
  user: { id: number | string; email?: string | null },
  method: SignInMethod,
  result: SignInResult,
) {
  try {
    await payload.create({
      collection: SIGN_IN_LOG as any,
      overrideAccess: true,
      data: { user: user.id, userEmail: user.email ?? null, method, result } as any,
    })
  } catch (e) {
    payload.logger.warn(`Innloggingsloggen kunne ikke skrives: ${(e as Error).message}`)
  }
  if (result !== 'ok') return
  try {
    await payload.db.updateOne({ collection: 'users', id: user.id, data: { lastSignIn: new Date().toISOString() } as any, returning: false })
  } catch (e) {
    payload.logger.warn(`«Sist innlogget» kunne ikke skrives: ${(e as Error).message}`)
  }
}

/** Mislykket passord: logg bare hvis kontoen finnes. */
export async function logFailedPassword(payload: Payload, email: string, result: 'wrongPassword' | 'locked') {
  try {
    const found = await payload.find({
      collection: 'users',
      where: { email: { equals: email.toLowerCase().trim() } },
      depth: 0,
      limit: 1,
      pagination: false,
      overrideAccess: true,
    })
    const user = found.docs[0] as { id: number | string; email?: string } | undefined
    if (user) await logSignIn(payload, user, 'password', result)
  } catch {
    // aldri i veien for svaret på innloggingen
  }
}

export const SignInLog: CollectionConfig = {
  slug: SIGN_IN_LOG,
  labels: { singular: 'Innlogging', plural: 'Innloggingslogg' },
  admin: {
    group: 'Admin',
    useAsTitle: 'userEmail',
    defaultColumns: ['createdAt', 'userEmail', 'method', 'result'],
    description:
      'Hvem som har logget inn i admin, når og hvordan, mislykkede forsøk, og når noen har lagt til eller fjernet passkey eller autentiseringsapp. Kan ikke endres eller slettes.',
    hidden: ({ user }) => !user || (user as { collection?: string }).collection !== 'users',
  },
  defaultSort: '-createdAt',
  access: { read: isStaff, create: () => false, update: () => false, delete: () => false },
  timestamps: true,
  fields: [
    { name: 'user', type: 'relationship', relationTo: 'users', maxDepth: 0, label: 'Bruker', index: true },
    // Beholdes om kontoen slettes.
    { name: 'userEmail', type: 'text', label: 'E-post' },
    { name: 'method', type: 'select', label: 'Måte', options: [...METHODS], required: true },
    { name: 'result', type: 'select', label: 'Resultat', options: [...RESULTS], required: true, index: true },
  ],
}

/** «Sist innlogget» på kontoen og i brukerlisten. Skrives bare av `logSignIn`. */
export const lastSignInField: Field = {
  name: 'lastSignIn',
  type: 'date',
  label: 'Sist innlogget',
  index: true,
  access: { create: () => false, update: () => false },
  admin: {
    readOnly: true,
    position: 'sidebar',
    date: { pickerAppearance: 'dayAndTime', displayFormat: 'd. MMM yyyy HH:mm' },
    description: 'Fra innloggingsloggen, som startet da loggen ble tatt i bruk.',
  },
}
