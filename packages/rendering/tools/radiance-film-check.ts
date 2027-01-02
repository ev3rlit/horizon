/** Reproduce the two CPU film seeds. Pass a JSON scene to replay a device snapshot. */
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { analytic, compare, reference, regions, type FilmInput } from './radiance-film'

const width = 160,
  height = 90
const path = process.argv[2]
const input: FilmInput = path
  ? JSON.parse(await readFile(path, 'utf8'))
  : {
      levels: Array.from({ length: 32 }, (_, i) => i + 1),
      bounce: Array.from({ length: 32 }, (_, i) => (32 - i) / 8),
      shift: 0.17,
      shutter: -0.67,
      gi: true,
    }
const digest = (array: Float64Array) => createHash('sha256').update(array).digest('hex')
const exact = analytic(input, width, height)
const seeds = [1306, 1879]
async function measure(spp: number) {
  const a = await reference(input, width, height, seeds[0], spp)
  const b = await reference(input, width, height, seeds[1], spp)
  const between = compare(a, b, width, height)
  const first = compare(exact, a, width, height),
    second = compare(exact, b, width, height)
  const unresolved = [between, first, second].some((m) =>
    [m.direct, m.indirect, m.specular, m.total].some((c) => c.overTolerance > 0),
  )
  return {
    spp,
    seeds,
    sha256: [digest(a), digest(b)],
    unresolved,
    vsClosedForm: [first, second],
    between,
    betweenRegions: regions(input, a, b, width, height),
  }
}
const runs = [await measure(256), await measure(1024)]
console.log(
  JSON.stringify(
    {
      width,
      height,
      input,
      unit: 'W/(m^2*sr)',
      layout: ['direct', 'indirect', 'specular', 'total'],
      reference: 'rectangle-boundary-integral',
      sha256: digest(exact),
      runs,
    },
    null,
    2,
  ),
)
