import { z } from 'zod'
import { field } from './field'
import { color, slope, surface } from './surface'
import { vocabulary, scalar, distance, matter, rgb, link, entry } from './palette'
import { materialFunction as declare, materialRef as ref, materialName as as } from './source'

const { functions, palette, add } = vocabulary()
export const conditions = { functions, palette }
const ratio = z.number().min(0).max(1)
const metres = z.number().min(-1000).max(1000)
const ascending = (x: number[]) => Math.fround(x[0]) < Math.fround(x[1])

add(
  'contourDistance@1',
  entry(
    '형상',
    '등치선 거리',
    '비율 필드의 등치선까지 거리를 국소 기울기로 근사합니다.',
    { from: link, level: 0.5 },
    { from: scalar },
  ),
  declare(z.strictObject({ as, from: ref, level: z.number() }), { value: distance }, (o, read) => ({
    value: field.distanceToZero(field.subtract(read(o.from, 'field', 'ratio'), o.level)),
  })),
)

add(
  'edgeBand@1',
  entry(
    '형상',
    '경계 띠',
    '미터 거리의 두 지점 사이에 부드러운 경계를 만듭니다. 안쪽과 바깥쪽 마스크를 공유할 수 있습니다.',
    { from: link, rangeM: [0.002, 0.008] },
    { from: distance },
  ),
  declare(
    z.strictObject({ as, from: ref, rangeM: z.tuple([metres, metres]).refine(ascending) }),
    { value: scalar, outside: scalar },
    (o, read) => {
      const outside = field.smooth(read(o.from, 'field', 'm'), ...o.rangeM)
      return { value: field.invert(outside), outside }
    },
  ),
)

add(
  'scaleSlope@1',
  entry(
    '표면',
    '법선 세기',
    '높이를 유지하면서 음영 기울기와 미해상 분산을 조정합니다.',
    { from: link, gain: 0.5 },
    { from: matter, gain: scalar },
  ),
  declare(
    z.strictObject({ as, from: ref, gain: z.union([z.number().min(0).max(16), ref]) }),
    { value: matter },
    (o, read) => ({
      value: surface.scaleSlope(
        read(o.from, 'surface'),
        typeof o.gain === 'number' ? o.gain : field.clamp(read(o.gain, 'field', 'ratio'), 0, 16),
      ),
    }),
  ),
)

add(
  'fineSlope@1',
  entry(
    '표면',
    '국소 미세 기울기',
    '높이는 고정하고 마스크가 지정한 곳의 법선에 미세 기울기를 합성합니다.',
    { from: link, relief: link, mask: link, depthM: 0.0005 },
    { from: matter, relief: scalar, mask: scalar },
  ),
  declare(
    z.strictObject({ as, from: ref, relief: ref, mask: ref, depthM: metres.positive() }),
    { value: matter },
    (o, read) => {
      const fine = slope.of(read(o.relief, 'field', 'ratio'), o.depthM)
      // Scale the slope, not the height. A constant relief cannot create a ridge at the mask boundary.
      return {
        value: surface.detail(
          read(o.from, 'surface'),
          slope.scale(fine, field.clamp(read(o.mask, 'field', 'ratio'))),
        ),
      }
    },
  ),
)

const angle = z.number().min(0).max(90)
add(
  'respond@1',
  entry(
    '표면',
    '조건부 색과 거칠기',
    '공유 마스크와 현재 표면의 기울기에 따라 선형 색과 거칠기를 혼합합니다.',
    { from: link, mask: link, roughness: 0.7 },
    { from: matter, mask: scalar, color: rgb, roughness: scalar },
  ),
  declare(
    z
      .strictObject({
        as,
        from: ref,
        mask: ref,
        tiltDeg: z.tuple([angle, angle]).refine(ascending).optional(),
        color: z.union([z.tuple([ratio, ratio, ratio]), ref]).optional(),
        roughness: z.union([ratio, ref]).optional(),
      })
      .refine((o) => o.color !== undefined || o.roughness !== undefined, 'Expected color or roughness'),
    { value: matter },
    (o, read) => {
      const from = read(o.from, 'surface')
      let weight = field.clamp(read(o.mask, 'field', 'ratio'))
      if (o.tiltDeg) {
        const [a, b] = o.tiltDeg.map((x) => Math.cos((x * Math.PI) / 180))
        weight = field.multiply(weight, field.smooth(surface.normalCosine(from), a, b))
      }
      const paint =
        o.color === undefined
          ? undefined
          : Array.isArray(o.color)
            ? o.color
            : read(o.color, 'color', 'linear')
      const rough =
        typeof o.roughness === 'object' ? field.clamp(read(o.roughness, 'field', 'ratio')) : o.roughness
      return {
        value: surface.with(from, {
          color: paint === undefined ? undefined : color.mix(surface.color(from), paint, weight),
          roughness: rough === undefined ? undefined : field.mix(surface.roughness(from), rough, weight),
        }),
      }
    },
  ),
)
