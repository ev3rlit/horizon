import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { parseCubeLut } from '../src/features'
import { toHalf } from '../src/features/common/half'
import { whiteBalance } from '../src/features/post/grade'
import { blackBody } from './post-reference'

const colors = (count: number) => Array.from({ length: count }, (_, i) => `${i / count} 0 1`).join('\n')

test('a cube file is read as it was written', () => {
  const lut = parseCubeLut(
    `# made by hand\r\nTITLE "Two by two"\r\n\r\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1.0 1.0 1.0\nLUT_3D_SIZE 2\n${colors(8)}\n`,
  )
  assert.equal(lut.title, 'Two by two')
  assert.equal(lut.size, 2)
  assert.deepEqual([...lut.data.slice(0, 6)], [0, 0, 1, 0.125, 0, 1])
  assert.equal(lut.data.length, 24)
})

test('mistakes in a cube file are found with their line', () => {
  const wrong = (text: string, code: string, line?: number) =>
    assert.throws(
      () => parseCubeLut(text),
      (error) => {
        assert.ok(error instanceof EngineFault)
        assert.equal(error.data.code, `render.${code}`)
        if (line) assert.deepEqual(error.data.path, ['cube', line])
        return true
      },
    )
  wrong('LUT_1D_SIZE 16', 'cubeKind', 1)
  wrong('LUT_3D_SIZE 1', 'cubeSize', 1)
  wrong('LUT_3D_SIZE 2\nLUT_3D_SIZE 2', 'cubeSize', 2)
  wrong('LUT_3D_SIZE 2\nDOMAIN_MAX 2 2 2', 'cubeDomain', 2)
  wrong('0 0 0', 'cubeSize', 1)
  wrong('LUT_3D_SIZE 2\n0 0 zero', 'cubeLine', 2)
  wrong(`LUT_3D_SIZE 2\n${colors(9)}`, 'cubeCount', 10)
  wrong(`LUT_3D_SIZE 2\n${colors(7)}`, 'cubeCount')
  wrong('', 'cubeCount')
})

test('numbers become the nearest half float', () => {
  const known: readonly (readonly [number, number])[] = [
    [0, 0],
    [-0, 0x8000],
    [1, 0x3c00],
    [-2, 0xc000],
    [65504, 0x7bff],
    [65520, 0x7c00],
    [2 ** -24, 1],
    [2 ** -14, 0x0400],
    [1 / 3, 0x3555],
    // Rounds up into the next exponent.
    [1.9999, 0x4000],
  ]
  for (const [value, bits] of known) assert.equal(toHalf(value), bits, `${value}`)
})

test('the white balance makes a black body of its temperature grey', () => {
  const neutral = whiteBalance(6500, 0)
  neutral.forEach((row, i) =>
    row.forEach((value, k) => assert.ok(Math.abs(value - (i === k ? 1 : 0)) < 1e-9)),
  )
  // Daylight of 6500 K, not of a black body, is the white of sRGB, so compare below 4000 K only.
  for (const kelvin of [2000, 2856, 3800]) {
    const light = blackBody(kelvin)
    const seen = whiteBalance(kelvin, 0).map((row) => row.reduce((s, m, k) => s + m * light[k], 0))
    const spread = (Math.max(...seen) - Math.min(...seen)) / Math.max(...seen)
    assert.ok(spread < 0.07, `${kelvin} K: ${seen.join(' ')}`)
  }
})
