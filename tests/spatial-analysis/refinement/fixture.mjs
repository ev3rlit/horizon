// Analytic 1 m reference. No chart from the study, no image and no material generator in the target.
export function sample() {
  const n = 128
  const pixels = Array.from({ length: n * n }, (_, i) => {
    const x = i % n,
      y = Math.floor(i / n)
    const crest = Number((x + 2) % 16 < 4)
    const texture =
      Math.sin(2 * Math.PI * (x / 5 + y / 6)) + 0.45 * Math.cos(2 * Math.PI * (y / 13 - x / 11))
    return {
      height: (crest - 0.5) * 0.01 + 0.00038 * texture,
      color: 0.13 + 0.14 * crest + 0.025 * texture,
      rough: 0.71 - 0.3 * crest - 0.035 * texture,
    }
  })
  const normal = pixels.flatMap((_, i) => {
    const x = i % n,
      y = Math.floor(i / n)
    const h = (a, b) =>
      pixels[Math.max(0, Math.min(n - 1, a)) + n * Math.max(0, Math.min(n - 1, b))].height
    const u = (-n * (h(x + 1, y) - h(x - 1, y))) / 2
    const v = (n * (h(x, y + 1) - h(x, y - 1))) / 2
    const w = Math.hypot(u, v, 1)
    return [u / w, v / w, 1 / w]
  })
  return {
    commit: 'independent-analytic-window',
    boundary: 'valid',
    datum: 'neutral',
    normalY: 'up',
    colorEncoding: 'linear',
    samples: {
      width: n,
      height: n,
      extentM: [1, 1],
      heightM: pixels.map((x) => x.height),
      roughness: pixels.map((x) => x.rough),
      color: pixels.flatMap(({ color: y }) => [y, y * 0.75, y * 0.6]),
      normal,
    },
  }
}
const ref = (ref, port = 'value') => ({ ref, port })
export const hypothesis = {
  op: 'hypothesis',
  hypothesis: '한 축의 등간격 돌기 위에 미세한 기복이 있다.',
  alternative: '두 방향의 선이 격자를 만든다.',
  falsifier: '반대 축까지 긴 경계가 반복되는지 확인한다.',
}
export const sketch = {
  op: 'sketch',
  prediction: '가로 16칸 주기를 맞추고 다음 관측에서 작은 기복을 확인한다.',
  shape: {
    compose: [{ use: 'stripes@1', options: { as: 'ridge', sizeM: 0.125, share: 0.25, angle: 0 } }],
    relief: ref('ridge', 'mask'),
  },
}
export const layer = {
  compose: [
    { use: 'noise@1', options: { as: 'grain', sizeM: 0.038, octaves: 2, gain: 0.55, basis: 'simplex' } },
    {
      use: 'remap@1',
      options: { as: 'speck', from: ref('grain'), source: [-0.75, 0.75], target: [0, 1] },
    },
  ],
  displace: { amount: ref('speck'), amplitudeM: 0.0014 },
}
export const coat = {
  compose: [
    {
      use: 'blend@1',
      options: {
        as: 'paint',
        base: ref('ridge', 'mask'),
        top: ref('speck'),
        opacity: 0.22,
        mode: 'alpha',
      },
    },
    {
      use: 'remap@1',
      options: { as: 'rough', from: ref('paint'), source: [0, 1], target: [0.745, 0.36] },
    },
    {
      use: 'pigment@1',
      options: {
        as: 'pigment',
        dark: [0.09, 0.0675, 0.054],
        light: [0.27, 0.2025, 0.162],
        mask: ref('paint'),
      },
    },
  ],
  roughness: ref('rough'),
  color: ref('pigment'),
  depthM: 0.01,
}
export const refine = (lock) => ({
  op: 'refine',
  lock,
  layers: [structuredClone(layer)],
  coat,
  prediction: '같은 무늬를 높이·안료·거칠기에 공유해 밝은 돌기에서 거칠기가 낮아진다.',
})
export function finer(lock) {
  const edit = refine(lock)
  edit.layers[0].compose[0].options.sizeM = 0.015625
  edit.layers[0].displace.amplitudeM = 0.00088
  edit.prediction = '더 작은 요철로 미세 높이 변화를 남기고 큰 블록의 평균 높이 변화를 줄인다.'
  return edit
}
// A neutral displacement amount is 0.5. Outside the crests this second layer contributes exactly zero.
export function conditioned(lock, fit) {
  const edit = finer(lock)
  edit.layers[0].displace.amplitudeM = 0.00079
  edit.layers.push(
    {
      compose: [
        { use: 'number@1', options: { as: 'neutral', value: 0.5 } },
        {
          use: 'blend@1',
          options: {
            as: 'crests',
            base: ref('neutral'),
            top: ref('speck'),
            opacity: ref('ridge', 'mask'),
            mode: 'alpha',
          },
        },
      ],
      displace: { amount: ref('crests'), amplitudeM: 0.0004 },
    },
    { compose: [], calibrate: { fit } },
  )
  edit.prediction = '돌기에서만 요철을 더해 기울기와 거칠기의 음의 상관을 회복한다.'
  return edit
}
const limit = (from, unit, max) => ({ id: from, from, unit, max, required: true })
export const policy = {
  schema: 'spatial-evaluation',
  version: 1,
  checks: [
    limit('drift.geometry.pitch0', 'm', 0),
    limit('drift.geometry.lines0', 'normalized', 0.05),
    limit('drift.scale.height.macro', 'm', 0.0001),
    limit('error.step', 'm', 0.0015),
    limit('error.scale.height.micro', 'm', 0.0002),
    limit('error.roughnessSD', 'normalized', 0.04),
    limit('error.heightRoughness', 'normalized', 0.1),
    limit('error.pbr.luminanceRoughness', 'normalized', 0.1),
    limit('error.pbr.roughnessContrast', 'normalized', 0.1),
  ],
}
export const jointPolicy = {
  ...policy,
  checks: [...policy.checks, limit('error.pbr.tiltRoughness', 'normalized', 0.1)],
}
