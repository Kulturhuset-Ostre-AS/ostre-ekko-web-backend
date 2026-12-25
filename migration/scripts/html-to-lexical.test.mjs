import assert from 'node:assert/strict'
import { test } from 'node:test'
import { htmlToLexical, htmlToPlain } from './html-to-lexical.mjs'

const all = (node) => [node, ...(node.children || []).flatMap(all)]
const nodes = (html) => all(htmlToLexical(html).root)

test('bold, italic and links survive', () => {
  const list = nodes('<p>a <strong>b</strong> <em>c</em> <a href="https://ekko.no">d</a></p>')
  const text = (t) => list.find((n) => n.text === t)
  assert.deepEqual([text('a ')?.format ?? text('a')?.format, text('b').format, text('c').format], [0, 1, 2])
  assert.equal(list.find((n) => n.type === 'link').fields.url, 'https://ekko.no')
})

test('headings and lists survive', () => {
  const list = nodes('<h2>T</h2><ul><li>x</li><li>y</li></ul>')
  assert.equal(list.find((n) => n.type === 'heading').tag, 'h2')
  assert.equal(list.filter((n) => n.type === 'listitem').length, 2)
})

test('empty content gives no value, and plain text drops tags', () => {
  assert.ok(!htmlToLexical(''))
  assert.ok(!htmlToLexical(null))
  assert.equal(htmlToPlain('<p>a <b>b</b></p>').trim(), 'a b')
})
