import { fail } from '../../ir/fault'

/** A table of colours for `colorLut`. */
export type CubeLut = Readonly<{
  title: string
  /** Entries along each axis. */
  size: number
  /** rgb of each entry. Red runs fastest, then green, then blue. */
  data: Float32Array
}>

/** Reads the text of a three-dimensional `.cube` file (Adobe, version 1.0). Only the usual domain
 * from 0 to 1 is accepted, because a table for the finished picture needs no other. */
export function parseCubeLut(text: string): CubeLut {
  let title = ''
  let size = 0
  let data: Float32Array | null = null
  let filled = 0
  text.split(/\r\n|\n|\r/).forEach((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const bad = (reason: string, message: string, context: Record<string, unknown> = {}): never =>
      fail(reason, ['cube', index + 1], `Line ${index + 1}: ${message}`, context, 'validation')
    const [word, ...rest] = line.split(/\s+/)
    if (word === 'TITLE') {
      title = line.slice(5).trim().replace(/^"|"$/g, '')
      return
    }
    if (word === 'LUT_1D_SIZE') bad('cubeKind', 'only three-dimensional tables are supported')
    if (word === 'LUT_3D_SIZE') {
      size = Number(rest[0])
      if (!Number.isInteger(size) || size < 2 || size > 256 || data)
        bad('cubeSize', 'expected one LUT_3D_SIZE from 2 to 256', { size: rest[0] })
      data = new Float32Array(size ** 3 * 3)
      return
    }
    if (word === 'DOMAIN_MIN' || word === 'DOMAIN_MAX') {
      const wanted = word === 'DOMAIN_MIN' ? 0 : 1
      if (rest.length !== 3 || rest.some((value) => Number(value) !== wanted))
        bad('cubeDomain', `${word} must be ${wanted} ${wanted} ${wanted}`, { domain: rest })
      return
    }
    const values = [word, ...rest].map(Number)
    if (values.length !== 3 || !values.every(Number.isFinite))
      bad('cubeLine', `expected a keyword or three numbers, not "${line.slice(0, 40)}"`)
    if (!data) return bad('cubeSize', 'LUT_3D_SIZE must come before the colours')
    if (filled >= data.length) bad('cubeCount', `more than ${size ** 3} colours`, { size })
    data.set(values, filled)
    filled += 3
  })
  if (!data || filled !== size ** 3 * 3)
    return fail(
      'cubeCount',
      ['cube'],
      data ? `Expected ${size ** 3} colours, found ${filled / 3}` : 'There is no LUT_3D_SIZE',
      { size, found: filled / 3 },
      'validation',
    )
  return { title, size, data }
}
