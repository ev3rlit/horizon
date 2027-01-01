import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { openAuthoring } from '../../../scripts/composable-learning/author.mjs'

export const observation = {
  regions: [
    { id: 'edge', where: [{ input: 'h', field: 'gradient', unit: 'm/m', min: 0.15 }] },
    { id: 'face', where: [{ input: 'h', field: 'gradient', unit: 'm/m', max: 0.15 }] },
  ],
  lights: ['diffuse', 'directional', 'studio'],
}
const limit = (from, max, unit = 'normalized') => ({ id: from, from, unit, max, required: true })
export const policy = {
  schema: 'spatial-evaluation',
  version: 1,
  checks: [
    limit('drift.geometry.pitch0', 0, 'm'),
    limit('drift.geometry.pitch1', 0, 'm'),
    limit('drift.scale.height.macro', 0.0006, 'm'),
    limit('error.region.edge.roughness', 0.06),
    limit('error.region.face.tilt', 0.055, 'rad'),
    limit('error.render.diffuse.edgeX', 0.04),
    limit('change.render.directional.mean', 0),
  ],
}

// Independent unit square with rectangular seams, rounded shoulders and sinusoidal grain.
// Dynamic normals are computed analytically. The engine never receives these samples as generation inputs.
export function target() {
  const n = 128
  const samples = {
    width: n,
    height: n,
    extentM: [1, 1],
    heightM: [],
    normal: [],
    color: [],
    roughness: [],
    metallic: [],
  }
  const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))
  const rate = (x, w) => (x <= 0 || x >= w ? 0 : (6 * x * (1 - x / w)) / (w * w))
  const nearest = (x, w) => x - w * Math.round(x / w)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n,
        y = 1 - (j + 0.5) / n
      const u = nearest(x, 0.15625),
        v = nearest(y, 0.125)
      const horizontal = Math.abs(u) < Math.abs(v)
      const d = horizontal ? u : v,
        r = Math.abs(d)
      const mask = 1 - smooth((r - 0.004) / 0.012)
      const h = (smooth(r / 0.024) - 0.5) * 0.01 - 0.001 * mask
      const slope = Math.sign(d) * (0.01 * rate(r, 0.024) + 0.001 * rate(r - 0.004, 0.012))
      const dx = (horizontal ? slope : 0) + 0.09 * (1 - mask) * Math.cos(2 * Math.PI * (21 * x + 9 * y))
      const dy = (horizontal ? 0 : slope) + 0.07 * (1 - mask) * Math.sin(2 * Math.PI * (13 * x - 27 * y))
      const norm = Math.hypot(1, dx, dy)
      samples.normal.push(-dx / norm, -dy / norm, 1 / norm)
      samples.heightM.push(h)
      samples.color.push(0.32 - 0.22 * mask, 0.24 - 0.16 * mask, 0.16 - 0.1 * mask)
      samples.roughness.push(0.51 + 0.24 * mask + 0.06 * smooth(Math.hypot(dx, dy) / 0.5))
      samples.metallic.push(0)
    }
  return {
    commit: 'analytic-tile',
    datum: 'neutral',
    boundary: 'valid',
    normalY: 'up',
    colorEncoding: 'linear',
    samples,
  }
}
const ref = (ref, port = 'value') => ({ ref, port })
export const sketch = {
  op: 'sketch',
  prediction: '두 축에서 각각 15.625 cm와 12.5 cm 주기가 관측된다.',
  shape: {
    compose: [
      {
        use: 'tilePattern@1',
        options: { as: 'grid', widthM: 0.15625, heightM: 0.125, gapM: 0.024, plane: 'xy' },
      },
    ],
    relief: ref('grid', 'tile'),
  },
}
export const coat = { compose: [], color: [0.32, 0.24, 0.16], roughness: 0.51, depthM: 0.01 }
export const seam = {
  compose: [
    { use: 'edgeBand@1', options: { as: 'joint', from: ref('grid', 'edge'), rangeM: [0.004, 0.016] } },
    {
      use: 'combine@1',
      options: { as: 'sink', left: ref('joint', 'outside'), op: 'multiply', right: 0.5 },
    },
  ],
  displace: { amount: ref('sink'), amplitudeM: 0.001 },
}
export const grain = {
  compose: [{ use: 'noise@1', options: { as: 'pores', sizeM: 0.043, octaves: 2, basis: 'gradient' } }],
  fineSlope: { mask: ref('joint', 'outside'), relief: ref('pores'), depthM: 0.0023 },
}
export const coating = [
  { compose: [], respond: { mask: ref('joint'), color: [0.1, 0.08, 0.06], roughness: 0.79 } },
  {
    compose: [{ use: 'number@1', options: { as: 'wear', value: 0.2 } }],
    respond: { mask: ref('wear'), tiltDeg: [0, 27], roughness: 0.9 },
  },
]

export async function trial() {
  const host = await openAuthoring(target(), { seed: 17, policy, observation })
  const library = await host.send({
    op: 'hypothesis',
    hypothesis: '격자 줄눈과 평탄한 내부의 표면 반응이 다르다.',
    alternative: '높이만으로 색과 거칠기를 설명할 수 있다.',
    falsifier: '사광 및 경사별 관측이 함께 개선되는지 검사한다.',
  })
  assert.ok(library.conditions['fineSlope@1'])
  const base = await host.send(sketch)
  assert.equal(base.structure.status, 'pass', JSON.stringify(base.structure))
  const lock = base.declaration.bundle.digest
  const edit = async (layers, prediction) => host.send({ op: 'refine', prediction, lock, coat, layers })
  const plain = await edit([], '색과 거칠기의 기준을 맞춘다.')
  const border = await edit([seam], '줄눈만 1 mm 더 파서 경계 높이를 맞춘다.')
  const fine = await edit([seam, grain], '경계 바깥에만 미세 법선을 더해 높이는 유지한다.')
  const shaded = await edit(
    [seam, grain, ...coating],
    '줄눈 색과 경사에 따른 거칠기 변화로 경계와 사광 오차가 줄어든다.',
  )
  return { base, plain, border, fine, shaded }
}
export function report(run) {
  const stages = Object.fromEntries(
    Object.entries(run).map(([name, r]) => [
      name,
      {
        digest: r.declaration.bundle.digest,
        structure: r.structure.status,
        review: r.review?.status ?? null,
        unmet: r.review?.protection.checks.filter((c) => c.status !== 'pass').map((c) => c.id) ?? [],
      },
    ]),
  )
  const metrics = run.shaded.measured.rows
    .filter((r) =>
      /^(region\.(edge|face)\.(roughness|tilt|tiltRoughness|share|directionalSD|height|luminance)|render\.\w+\.(edgeX|edgeY|mean|micro)|scale\.height\.macro|pbr\.normalTV|geometry\.pitch[01])$/.test(
        r.id,
      ),
    )
    .map(({ id, unit, reference }) => ({
      id,
      unit,
      reference,
      ...Object.fromEntries(
        Object.entries(run).map(([k, r]) => [k, r.measured.rows.find((row) => row.id === id).candidate]),
      ),
    }))
  return { observation, policy, stages, metrics }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = await trial()
  console.log(
    JSON.stringify(process.argv.includes('--ir') ? run.shaded.declaration : report(run), null, 2),
  )
}
