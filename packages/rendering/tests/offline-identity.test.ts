import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { assetIdentity, binaryKey, identityBytes } from '../src/offline/identity'

test('identity byte fixture carries the domain, revision, tags, lengths and little-endian doubles', () => {
  const text =
    '040100000073' +
    '02000000' +
    '0505000000' +
    '00' +
    '01' +
    '02' +
    '03000000000000f83f' +
    '0403000000ed82a4'
  const bytes = identityBytes('s', [null, false, true, 1.5, '키'])
  assert.equal(Buffer.from(bytes).toString('hex'), text)
  assert.equal(
    binaryKey('s', [null, false, true, 1.5, '키']),
    createHash('sha256').update(Buffer.from(text, 'hex')).digest('hex'),
  )
})

test('object keys are UTF-8 ordered, missing optionals and negative zero normalize, arrays keep order', () => {
  const a = identityBytes('q', { '𐀀': 1, '\ue000': -0, unused: undefined })
  const b = identityBytes('q', { '\ue000': 0, '𐀀': 1 })
  assert.deepEqual(a, b)
  const bytes = Buffer.from(a)
  assert(bytes.indexOf('\ue000') > 0 && bytes.indexOf('\ue000') < bytes.indexOf('𐀀'))
  assert.notEqual(binaryKey('source', [1, 2]), binaryKey('observation', [1, 2]))
  assert.notEqual(binaryKey('q', [1, 2]), binaryKey('q', [2, 1]))
  assert.notEqual(binaryKey('q', [1, 2]), binaryKey('q', { '0': 1, '1': 2 }))
  const text = '🟢키'.repeat(10000)
  assert(Buffer.from(identityBytes('q', text)).subarray(-70000).equals(Buffer.from(text)))
})

test('identity refuses non-finite, ambiguous or shared inputs, and hashes exactly the typed slice', () => {
  for (const x of [NaN, Infinity, -Infinity, '\ud800', new Date(), [undefined], Array(3)])
    assert.throws(() => binaryKey('a', x))
  const v = Uint8Array.of(5, 6, 7)
  const id = assetIdentity(v.subarray(1, 2))
  assert.deepEqual(id, assetIdentity(Uint8Array.of(6)))
  assert.notDeepEqual(id, assetIdentity(Int8Array.of(6)))
  assert.throws(() => assetIdentity(new Uint8Array(new SharedArrayBuffer(2))))
})
