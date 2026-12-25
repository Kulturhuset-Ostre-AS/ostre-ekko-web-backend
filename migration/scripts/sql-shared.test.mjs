import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scalarData, statusOf } from './sql-shared.mjs'

const row = { id: '1', title: 'T', slug: 't', enabled: '1' }

for (const collection of ['events', 'news', 'arena', 'artists', 'performance']) {
  test(`${collection}: Craft post and expiry dates are imported as UTC`, () => {
    const d = scalarData(collection, { ...row, postDate: '2100-01-02 10:30:00', expiryDate: '2100-02-01 00:00:00' })
    assert.equal(d.postDate, '2100-01-02T10:30:00.000Z')
    assert.equal(d.expiryDate, '2100-02-01T00:00:00.000Z')
  })

  test(`${collection}: a date removed in Craft is cleared`, () => {
    const d = scalarData(collection, { ...row, postDate: null, expiryDate: null })
    assert.equal(d.postDate, null)
    assert.equal(d.expiryDate, null)
  })
}

test('entries disabled in Craft become drafts', () => {
  assert.equal(statusOf(row), 'published')
  for (const enabled of ['0', 0, false, null]) assert.equal(statusOf({ ...row, enabled }), 'draft')
})
