import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.PAYLOAD_SECRET = 'test-secret'
process.env.PREVIEW_SECRET = 'hemmelig&nøkkel'
process.env.FRONTEND_URL = 'https://ekko.example.com/'
const { newTicketCode, normalizeQrScan, qrPayloadFor, qrUrlFor, verifyQrPayload } = await import('../src/commerce/qr')
const { seasonFromKey, seasonOnSale } = await import('../src/commerce/seasons')
const { livePreviewFor, previewFor } = await import('../src/preview')

describe('QR-koder', () => {
  it('godtar egne koder, også som lenke', () => {
    const code = newTicketCode()
    assert.equal(verifyQrPayload(qrPayloadFor(code)), code)
    assert.equal(verifyQrPayload(normalizeQrScan(qrUrlFor(code))), code)
  })

  it('avviser endrede, usignerte og tomme koder', () => {
    const payload = qrPayloadFor('TKT-1')
    for (const bad of ['', '.', 'TKT-1', 'TKT-1.', payload.replace('TKT-1', 'TKT-2'), payload.slice(0, -1), `${payload}x`]) {
      assert.equal(verifyQrPayload(bad), null, bad)
    }
  })

  it('signaturen avhenger av hemmeligheten', () => {
    const payload = qrPayloadFor('TKT-1')
    process.env.PAYLOAD_SECRET = 'annen'
    assert.equal(verifyQrPayload(payload), null)
    process.env.PAYLOAD_SECRET = 'test-secret'
  })
})

describe('medlemssesonger', () => {
  it('vår selges fra desember, høst fra mai', () => {
    const key = (y: number, m: number, d: number) => seasonOnSale(new Date(y, m - 1, d, 12)).key
    assert.equal(key(2026, 11, 30), '2026-host')
    assert.equal(key(2026, 12, 1), '2027-var')
    assert.equal(key(2027, 4, 30), '2027-var')
    assert.equal(key(2027, 5, 1), '2027-host')
  })

  it('utløper ved sesongslutt og avviser ukjente nøkler', () => {
    assert.deepEqual(seasonFromKey('2027-var')?.validUntil, new Date(2027, 5, 30, 23, 59, 59))
    assert.deepEqual(seasonFromKey('2027-host')?.validUntil, new Date(2027, 11, 31, 23, 59, 59))
    for (const bad of ['', '2027', '2027-vinter', 'x2027-var']) assert.equal(seasonFromKey(bad), null)
  })
})

describe('forhåndsvisning', () => {
  it('lenker til riktig side og språk, med nøkkelen kodet', () => {
    const url = (collection: string, doc: object, locale: string) => previewFor(collection)!(doc as any, { locale } as any)
    const secret = `?preview=${encodeURIComponent('hemmelig&nøkkel')}`
    assert.equal(url('events', { slug: 'a', entryType: 'event' }, 'nb'), `https://ekko.example.com/ostre/a${secret}`)
    assert.equal(url('events', { slug: 'a', entryType: 'festival' }, 'en'), `https://ekko.example.com/en/festival/a${secret}`)
    assert.equal(url('news', { slug: 'a' }, 'nb'), `https://ekko.example.com/ostre/news/a${secret}`)
    assert.equal(url('events', {}, 'nb'), null)
    assert.equal(livePreviewFor('events')({ data: {}, locale: { code: 'en' } }), `https://ekko.example.com/en${secret}`)
  })
})
