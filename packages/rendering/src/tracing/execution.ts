/** Inspection of one tracing submission. Host operations include the dedicated
 * GPU driver and readback. Compiling this graph does not submit any device work. */
import { render } from '../render'
import type { Backend } from './types'
import type { Policy } from './policy'
import { reconstruction } from './denoise'
import { tileEdge } from './checkpoint'

export type TraceLayout = {
  api: Backend
  geometryWords: number
  sceneWords: number
  textureWidth: number
}

export function executionGraph(policy: Policy, layout: TraceLayout) {
  const { api, geometryWords, sceneWords, textureWidth } = layout
  const compute = api === 'webgpu'
  const storage = (name: string, count: number) => {
    const lifetime = render.lifetime.persistent()
    const width = Math.min(count, textureWidth)
    return compute
      ? render.buffer('trace.' + name, {
          struct: 'Trace' + name,
          fields: { value: 'vec4f' },
          count,
          lifetime,
        })
      : render.texture('trace.' + name, {
          format: 'rgba32float',
          size: render.extent.fixed(width, Math.ceil(count / width)),
          lifetime,
        })
  }
  const inputs = ['trace.geometry', 'trace.scene']
  const backend = compute ? 'compute' : 'fragment'
  const transport = render.feature(
    'trace.transport',
    {
      category: 'output',
      description:
        'Resident two-level BVH and ordered ray batches. Each submission returns four float4 words per tile pixel.',
    },
    storage('geometry', geometryWords),
    storage('scene', sceneWords),
    render.pass.host('trace.upload', {
      operation: 'trace.' + api + '.bind',
      writes: inputs.map((id) => render.write(id)),
    }),
    ...['guides', 'samples'].flatMap((name) => {
      const id = 'trace.' + name
      return [
        render.buffer(id, {
          struct: 'Trace' + name,
          fields: { a: 'vec4f', b: 'vec4f', c: 'vec4f', d: 'vec4f' },
          count: tileEdge * tileEdge,
        }),
        render.pass.host('trace.read.' + name, {
          operation: 'trace.' + backend + '.' + name,
          reads: inputs.map((r) => render.read(r)),
          writes: [render.write(id)],
        }),
      ]
    }),
  )
  const images = policy.iterations ? reconstruction(policy.iterations).features[0] : undefined
  const begin = images?.implementations[0].passes?.find((p) => p.id === 'trace.begin')
  const resolve = render.pass.host('trace.begin', {
    operation: policy.frames ? 'trace.film.temporal' : 'trace.film.linear',
    effect: true,
    reads: [render.read('trace.guides'), render.read('trace.samples')],
    writes: begin?.writes ?? [],
    description: [
      policy.spp + ' spp',
      policy.maxBounces + ' bounces',
      'seed ' + policy.seed,
      policy.stable ? 'stable primary' : 'counter primary',
      (policy.frames ?? 0) + ' history frames',
      policy.steps.join(' → '),
    ].join(', '),
  })
  const processing = images
    ? render.extend(images, render.override(resolve))
    : render.feature(
        'trace.linear',
        { category: 'output', description: 'Linear readback without spatial reconstruction' },
        resolve,
      )
  return render.define('trace.execution', render.compose(transport, processing))
}

/** Logical layers and dependencies of the full-sensor consumer. A driver can fuse
 * a group of roles into one dispatch. Previous resources belong to one view. */
export function screenGraph(policy: Policy, api: Backend, [width, height]: readonly [number, number]) {
  const size = render.extent.fixed(width, height)
  const layer = (name: string, history = false) =>
    render.texture('trace.' + name, {
      format: 'rgba32float',
      size,
      lifetime: history ? render.lifetime.history(1) : render.lifetime.persistent(),
    })
  const stage = (id: string, reads: string[], writes: string[], previous: string[] = []) =>
    render.pass.host('trace.' + id, {
      operation: 'trace.' + api + '.' + id,
      reads: [
        ...reads.map((r) => render.read('trace.' + r)),
        ...previous.map((r) => render.read('trace.' + r, { as: 'prev' + r, previous: 1 })),
      ],
      writes: writes.map((r) => render.write('trace.' + r)),
      ...(!writes.length ? { effect: true as const } : {}),
    })
  const visibility = policy.hybrid ? ['visibility'] : []
  const reuse = [...(policy.reuseDirect ? ['di'] : []), ...(policy.reuseIndirect ? ['gi'] : [])]
  const transport = render.feature(
    'trace.nativeTransport',
    {
      category: 'output',
      description: 'Full sensor, one path per pixel, ' + policy.maxBounces + ' bounces',
    },
    layer('light'),
    layer('guides', !!policy.frames),
    ...reuse.map((r) => layer(r, true)),
    ...(visibility.length ? [layer('visibility'), stage('raster', [], visibility)] : []),
    stage('surface', [], ['guides']),
    stage('transport', visibility, ['light', ...reuse], reuse),
  )
  const levels = Array.from({ length: policy.iterations ?? 0 }, (_, i) => 'level' + i)
  const resolve = render.feature(
    'trace.nativeResolve',
    { category: 'output', description: 'One-to-one linear reconstruction and presentation' },
    layer('linear', !!policy.frames),
    stage(
      policy.nativeResolve ? 'stabilize' : policy.frames ? 'temporal' : 'linear',
      ['light', 'guides'],
      ['linear'],
      policy.frames ? ['linear', 'guides'] : [],
    ),
    ...levels.flatMap((level, i) => [
      layer(level),
      stage('spatial' + i, [levels[i - 1] ?? 'linear', 'guides'], [level]),
    ]),
    stage('display', [levels.at(-1) ?? 'linear', 'light'], []),
  )
  return render.define('trace.screen', render.compose(transport, resolve))
}
