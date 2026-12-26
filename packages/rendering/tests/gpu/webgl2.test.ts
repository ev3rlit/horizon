import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Timer } from '../../src/device/webgl2/timer'
import { withGpuPage, type Page } from './harness'
import type { Scenes } from './webgl2.entry'

// One browser serves the whole file, because starting it takes longer than any scene.
let page: Page
let finish: () => void
let session: Promise<void>
before(async () => {
  await new Promise<void>((opened, failed) => {
    session = withGpuPage(
      fileURLToPath(new URL('./webgl2.entry.ts', import.meta.url)),
      (opening) => {
        page = opening
        opened()
        return new Promise<void>((resolve) => (finish = resolve))
      },
      { allow: /CONTEXT_LOST_WEBGL|context lost/i },
    )
    session.catch(failed)
  })
})
// Warnings of the browser about wrong GL calls fail the file here.
after(async () => {
  finish()
  await session
})

type Result<K extends keyof Scenes> = Awaited<ReturnType<Scenes[K]>>
const run = <K extends keyof Scenes>(name: K, argument?: unknown): Promise<Result<K>> =>
  page.evaluate(
    ([key, input]) =>
      (globalThis as unknown as { scenes: Record<string, (input: unknown) => unknown> }).scenes[
        key as string
      ]!(input),
    [name, argument] as const,
  ) as Promise<Result<K>>

const close = (actual: readonly number[], expected: readonly number[], tolerance = 1e-3) =>
  assert.ok(
    actual.length === expected.length &&
      actual.every((value, i) => Math.abs(value - expected[i]!) <= tolerance),
    `${actual.join()} is not close to ${expected.join()}`,
  )
/** A missing depth convention is tested by hiding the extension that provides it. */
const depthModes = [{}, { without: ['EXT_clip_control'] }]

test('capabilities state what each format can do and never promise compute', async () => {
  const { full, weak, bare } = await run('capabilities')
  assert.equal(full.backend, 'webgl2')
  assert.ok(!full.supports.includes('compute') && !full.supports.includes('indirect'))
  assert.equal(full.limits.storageTextures, 0)
  assert.ok(full.limits.textureSize >= 2048 && full.limits.uniformBytes >= 16384)
  assert.deepEqual(full.formats.rgba16float, { render: true, blend: true, filter: true, store: false })
  assert.deepEqual(full.formats.rgba32uint, { render: true, blend: false, filter: false, store: false })
  assert.equal(full.formats.depth32float!.filter, false)
  assert.deepEqual(weak.supports, [])
  assert.deepEqual(weak.formats.r32float, { render: false, blend: false, filter: false, store: false })
  assert.equal(bare.formats.rgba16float!.render, false)
  assert.equal(bare.formats.rgba16float!.filter, true)
})

test('row 0 is the top, and faces keep their winding', async () => {
  for (const mode of depthModes) {
    const { none, back, front, cut } = await run('orientation', mode)
    assert.deepEqual(none.slice(0, 4), [0.5, 0.5, 1, 1])
    assert.deepEqual(none.slice(4, 8), [1.5, 0.5, 1, 1])
    assert.deepEqual(none.slice(16, 20), [0.5, 1.5, 1, 1])
    assert.ok(none.slice(32).every((value) => value === 0))
    assert.deepEqual(back, none)
    assert.ok(front.every((value) => value === 0))
    assert.deepEqual(cut.slice(0, 8), [0, 0, 0, 0, 1.5, 0.5, 1, 1])
    assert.ok(cut.slice(8).every((value) => value === 0))
  }
})

test('the nearer surface has the larger depth and wins, with or without clip control', async () => {
  for (const mode of depthModes) {
    const { color, channels, depth, biased } = await run('depth', mode)
    assert.deepEqual(color, [0, 0, 1, 1])
    assert.equal(channels, 1)
    close(depth, [0.75], 1e-6)
    // The bias is counted in steps of a 24-bit mantissa, and 0.5 has steps of 2^-24.
    assert.ok(biased[0]! > 0.5 && biased[0]! < 0.7, String(biased[0]))
  }
})

test('passes render into mips, layers, slices and faces and sample one mip at a time', async () => {
  const { chain, shapes } = await run('subresources')
  const expected = (layers: readonly number[]) =>
    layers.flatMap((count, mip) => Array.from({ length: count }, (_, layer) => [mip, layer / 5, 1, 1]))
  const layers = { '2d': [1, 1], '2d-array': [3, 3], '3d': [4, 2], cube: [6, 6] }
  for (const [shape, counts] of Object.entries(layers)) {
    const wanted = expected(counts)
    shapes[shape]!.forEach((pixel, i) => close(pixel, wanted[i]!))
    assert.equal(shapes[shape]!.length, wanted.length)
  }
  // Every step halves its source and adds the size it saw: 0/2+4, then 4/2+2.
  assert.deepEqual(chain![0], [4, 4, 2, 2])
})

test('one draw sees several mips of a texture, whatever its shape', async () => {
  const { result, left } = await run('mipViews')
  // Bound are mip 1, the whole texture at its last mip, mip 0 and mip 2.
  const colors = [2, 3, 1, 3, 12, 13, 11, 13]
  const depths = [2, 3, 1, 3, 6, 7, 5, 7].map((value) => value / 8)
  assert.deepEqual(result, {
    '2d': colors,
    '2d-array': colors,
    '3d': colors,
    cube: colors,
    depth: depths,
  })
  assert.equal(left, 0)
})

test('discarding one layer keeps the others', async () => {
  assert.deepEqual(await run('layers'), [
    [1, 1, 1],
    [1, 1, 1],
  ])
})

test('shaders and copies see buffers exactly as the host wrote them', async () => {
  const { toIndex, toArguments, ...same } = await run('buffers')
  assert.deepEqual(same, {
    shader: true,
    read: true,
    storage: true,
    vertex: true,
    both: true,
    partial: true,
  })
  assert.equal(toIndex?.code, 'render.bufferCopy')
  assert.equal(toArguments?.code, 'render.bufferCopy')
})

test('one draw compares a depth texture and reads it raw', async () => {
  const pixels = await run('shadow')
  // Left of the edge the map holds 0.4: 0.3 is not >= 0.4, 0.5 is.
  close(pixels.slice(0, 4), [0, 1, 0.4, 0.4])
  close(pixels.slice(12, 16), [1, 1, 0, 0])
})

test('a pass may sample the depth it tests against, and always sees its latest content', async () => {
  const { pixels, left } = await run('readOnlyDepth')
  // Two additive layers, hidden once the stored depth is nearer than they are.
  assert.deepEqual(pixels, [0.5, 0.75, 0])
  assert.equal(left.textures, 0)
  assert.equal(left.framebuffers, 0)
})

test('blend modes follow their arithmetic and may differ between targets', async () => {
  const { mixed, refused, modes } = await run('blending')
  close(modes.add!, [0.75, 0.75, 0.875, 1])
  close(modes.over!, [0.375, 0.375, 0.4375, 0.75])
  close(modes.premultiplied!, [0.625, 0.5, 0.5, 0.75])
  close(modes.multiply!, [0.125, 0.125, 0.09375, 0.25])
  close(modes.min!, [0.25, 0.25, 0.125, 0.5])
  close(modes.max!, [0.5, 0.5, 0.75, 0.5])
  close(mixed[0]!, [0.75, 0.75, 0.875, 1])
  close(mixed[1]!, [0.5, 0.25, 0.125, 0.5])
  assert.equal(refused?.code, 'render.blend')
})

test('indirect records become direct draws that know their number', async () => {
  for (const mode of [{}, { without: ['WEBGL_multi_draw'] }]) {
    const { direct, numbered, plain, based } = await run('geometry', mode)
    const quad = (column: number, record: number) => `${10 + column},${0x80000000 + column},${record},1`
    const grid = (rows: Record<number, number>, record = (row: number) => row) =>
      Array.from({ length: 16 }, (_, i) => {
        const [x, y] = [i % 4, i >> 2]
        return x < (rows[y] ?? 0) ? quad(x, record(y)) : '0,0,0,0'
      })
    assert.deepEqual(direct, grid({ 0: 3 }))
    // Record 1 draws two instances, record 2 none, and record 3 half of four quads.
    assert.deepEqual(numbered.slice(0, 8), grid({ 1: 2 }).slice(0, 8))
    assert.deepEqual(numbered.slice(8, 12), grid({}).slice(8, 12))
    assert.deepEqual(plain.slice(0, 2), [quad(0, 0), quad(1, 0)])
    assert.equal(based?.code, 'render.drawBase')
    assert.deepEqual(based?.path, ['quads', 'draw', 1])
  }
})

test('every format takes uploads and reads back as a shader would see it', async () => {
  const read = await run('formats')
  close(read.r8unorm!, [0.2, 0, 0, 1])
  close(read.rg8unorm!, [0.2, 1, 0, 1])
  close(read.rgba8unorm!, [0.2, 1, 0, 0.4])
  close(read['rgba8unorm-srgb']!, [0.5029, 1, 0, 0.4])
  close(read.rgb10a2unorm!, [1 / 3, 1, 0, 1 / 3])
  assert.deepEqual(read.r16float, [2, 0, 0, 1])
  assert.deepEqual(read.rg16float, [2, -1, 0, 1])
  assert.deepEqual(read.rgba16float, [2, -1, 0.5, 1])
  assert.deepEqual(read.r32float, [1e10, 0, 0, 1])
  assert.deepEqual(read.rg32float, [1e10, -3, 0, 1])
  assert.deepEqual(read.rgba32float, [1e10, -3, 0.5, 2])
  assert.deepEqual(read.r32uint, [4e9, 0, 0, 1])
  assert.deepEqual(read.rg32uint, [4e9, 1, 0, 1])
  assert.deepEqual(read.rgba32uint, [4e9, 1, 2, 3])
  assert.deepEqual(read.rgba8uint, [200, 1, 2, 3])
})

test('copies move the bytes of layers, mips and depth and never convert colours', async () => {
  const { first, second, third, back, ramp, all, decoded, depths } = await run('copies')
  const part = (layer: number) => ramp!.map((value, i) => (i % 16 < 12 && i < 32 ? value + layer : 0))
  assert.deepEqual(first, part(1))
  assert.deepEqual(second, part(2))
  assert.ok(third!.every((value) => value === 0))
  assert.deepEqual(back, all)
  const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  close(
    decoded,
    all.map((byte, i) => (i % 4 === 3 ? byte / 255 : linear(byte / 255))),
    1e-6,
  )
  assert.deepEqual(depths, [0.25, 0.75])
})

test('present shows row 0 at the top of the canvas, at any size', async () => {
  const rows = [
    [255, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 255, 255],
    [255, 255, 255, 255],
  ]
  for (const size of [4, 256]) {
    const shown = await run('present', size)
    // The browser may convert the canvas to the colours of the screen and back.
    rows.forEach((row, i) => close(shown[i]!, row, 4))
  }
})

test('host writes keep their place among passes and batches keep their own uniforms', async () => {
  assert.deepEqual(await run('order'), [1000, 2000])
})

test('faults name the module, the binding or the call at fault', async () => {
  const faults = await run('faults')
  assert.equal(faults.broken?.code, 'render.program')
  // Line 6 of the shader is line 106 of the module it came from.
  assert.deepEqual(faults.broken?.path, ['test.module', 106])
  assert.equal(faults.unlinked?.code, 'render.program')
  assert.deepEqual(faults.loose?.path, ['hand', 'gain'])
  const codes = Object.fromEntries(Object.entries(faults).map(([key, fault]) => [key, fault?.code]))
  assert.deepEqual(codes, {
    broken: 'render.program',
    unlinked: 'render.program',
    loose: 'render.programBindings',
    compute: 'render.capability',
    feedback: 'render.feedback',
    present: 'render.surface',
    dropped: 'render.frameDropped',
    closed: 'render.encoderClosed',
    released: 'render.released',
    store: 'render.formatUsage',
  })
})

test('frame times come from the GPU and grow with the load', async (t) => {
  const { before, light, heavy, last } = await run('timing')
  assert.equal(before, null)
  t.diagnostic(`light ${light} ms, heavy ${heavy} ms, passes ${JSON.stringify(last!.passes)}`)
  assert.ok(light && heavy && heavy > light * 3)
  assert.deepEqual(
    last!.passes.map((pass) => pass.label),
    ['first', 'second'],
  )
  // Passes have times only on GPUs where they do not overlap.
  const [first, second] = last!.passes
  if (second!.milliseconds !== null) {
    assert.ok(second!.begin >= first!.end)
    close([second!.end], [last!.gpu!])
  }
})

/** Plays a GPU that needs `lengths` nanoseconds per pass and reports them in its own way. */
function playTimer(lengths: readonly number[], report: (pass: number) => number, whole: number) {
  type Query = { passes: number[]; whole: boolean }
  let active: Query | null = null
  let disjoint = false
  const gl = {
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    createQuery: () => ({}),
    beginQuery: (_: number, query: Query) => {
      active = Object.assign(query, { passes: [] as number[], whole: false })
    },
    endQuery: () => {
      active!.whole = active!.passes.length > 1
      active = null
    },
    getParameter: () => disjoint,
    getQueryParameter: (query: Query, name: number) =>
      name === 1 || (query.whole ? whole : report(query.passes[0]!)),
  }
  const query = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2, QUERY_COUNTER_BITS_EXT: 3 }
  const timer = new Timer(gl as unknown as WebGL2RenderingContext, query)
  const frame = async (number: number) => {
    timer.begin(number)
    lengths.forEach((_, pass) => timer.pass(`p${pass}`, () => active!.passes.push(pass)))
    timer.end()
    await new Promise((resolve) => setTimeout(resolve, 5))
    return timer.result(true)
  }
  return { frame, disturb: (value: boolean) => (disjoint = value) }
}

test('passes keep their times where they follow each other and lose them where they overlap', async () => {
  const lengths = [1e6, 2e6, 1e6]
  const row = playTimer(lengths, (pass) => lengths[pass]!, 4e6)
  // As measured on Apple GPUs: every interval starts with the frame.
  const tiled = playTimer(lengths, (pass) => [1e6, 3e6, 4e6][pass]!, 4e6)
  let [last, overlapping] = [await row.frame(0), await tiled.frame(0)]
  for (let i = 1; i < 8; i++) {
    last = await row.frame(i)
    overlapping = await tiled.frame(i)
    assert.ok(Math.abs(overlapping!.gpu! - 4) < 1e-9)
  }
  assert.deepEqual(last, {
    frame: 7,
    gpu: 4,
    passes: [
      { label: 'p0', milliseconds: 1, begin: 0, end: 1 },
      { label: 'p1', milliseconds: 2, begin: 1, end: 3 },
      { label: 'p2', milliseconds: 1, begin: 3, end: 4 },
    ],
  })
  assert.ok(overlapping!.passes.every((pass) => pass.milliseconds === null))
})

test('times that a disjoint clock or the wall clock contradict are thrown away', async () => {
  const impossible = playTimer([1, 1], () => 1, 60e9)
  assert.equal(await impossible.frame(0), null)
  const clock = playTimer([1e6], () => 1e6, 1e6)
  assert.equal((await clock.frame(0))!.frame, 0)
  clock.disturb(true)
  assert.equal((await clock.frame(1))!.frame, 0)
  clock.disturb(false)
  assert.equal((await clock.frame(2))!.frame, 2)
})

test('a device without a timer reports passes without a time', async () => {
  assert.deepEqual(await run('untimed'), {
    frame: 3,
    gpu: null,
    passes: [{ label: 'a', milliseconds: null, begin: 0, end: 0 }],
  })
})

test('a lost device says so, and its canvas can carry a new one', async () => {
  const { reported, pending, after, begin, color, closed } = await run('loss')
  assert.ok(reported)
  assert.equal(pending?.code, 'render.deviceLost')
  assert.equal(after?.code, 'render.deviceLost')
  assert.equal(begin?.code, 'render.deviceLost')
  assert.deepEqual(color, [1, 2, 3, 4])
  assert.equal(closed, 'disposed')
  assert.equal(await run('unavailable'), 'render.unavailable')
})

test('released resources take everything made for them with them', async () => {
  assert.deepEqual(await run('leaks'), {
    textures: 0,
    buffers: 0,
    programs: 0,
    framebuffers: 0,
    vertexArrays: 0,
  })
})
