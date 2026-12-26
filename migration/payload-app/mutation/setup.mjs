// Lastes før hver testfil når Stryker kjører (se stryker.config.json).
import crypto from 'node:crypto'
import { createRequire, syncBuiltinESMExports } from 'node:module'

// Stryker kjører flere testfiler samtidig, og hver av dem tømmer databasen. Hver
// arbeider får derfor sin egen: payload_test_1, payload_test_2 osv.
const worker = process.env.STRYKER_MUTATOR_WORKER
const uri = process.env.TEST_DATABASE_URI
if (worker && uri) {
  const url = new URL(uri)
  url.pathname += `_${worker}`
  const require = createRequire(import.meta.url)
  const pg = createRequire(require.resolve('@payloadcms/db-postgres'))('pg')
  const client = new pg.Client({ connectionString: uri })
  await client.connect()
  try {
    await client.query(`CREATE DATABASE "${url.pathname.slice(1)}"`)
  } catch (error) {
    if (error.code !== '42P04') throw error // finnes fra før
  } finally {
    await client.end()
  }
  process.env.TEST_DATABASE_URI = url.href
}

// Payload strekker passord med svært mange runder pbkdf2. Det er med vilje tregt, og tok
// halve testtiden for innloggingen. Med én runde gir feil passord fortsatt feil hash.
const { pbkdf2 } = crypto
crypto.pbkdf2 = (password, salt, _iterations, ...rest) => pbkdf2(password, salt, 1, ...rest)
syncBuiltinESMExports()
