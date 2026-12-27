import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { temporalResolve } from '@everlight/rendering/features'
import { createRenderer } from '@everlight/rendering/host'
import { runOperation } from '../../../packages/rendering/tools/render'
import calm from './calm.scene'
import shore from './shore.scene'
import { makeShore } from './shore'

const added = ['water.reactive', 'temporal.prepare', 'temporal.accumulate', 'temporal.sharpen']
const required = [
  'terrain.draw',
  'cloud.trace',
  'lighting.direct',
  'water.shade',
  'cloud.composite',
  ...added,
  'present.show',
]
const links: Record<string, string[]> = {
  'scene.depth': ['terrain.draw'],
  'scene.color': ['water.shade', 'cloud.composite'],
  'scene.reactive': ['water.reactive'],
}

/** Record the compile outcome independently from the host's frame submissions. */
export async function observe(variant: string, profile: string, scope: string, example: string) {
  const sea = example === 'rendering/water/calm'
  const temporal = !sea && variant === 'default'
  if (
    !(sea
      ? variant === 'default'
      : example === 'rendering/water/shore' && ['default', 'base', 'open', 'both'].includes(variant)) ||
    !['wgsl-compute', 'glsl-raster'].includes(profile) ||
    !(scope === 'plan' || (temporal && scope === 'recording'))
  )
    throw Error('Unknown water check')

  const facts: { kind: string; id: string; value: unknown }[] = []
  const note = (kind: string, id: string, value: unknown) => facts.push({ kind, id, value })
  let difference: string | null = null
  function check(ok: boolean, message: string) {
    if (!ok) difference ??= message
  }
  const ground = !sea && variant !== 'open'
  const recording = scope === 'recording'
  const compare = !recording && (temporal || variant === 'both')
  const baseInput = { ground: true, resolve: 'bilinear' } as const
  const size = [640, 360] as const
  const frames = [
    [0, 0, true],
    [1 / 60, 1 / 60, false],
  ] as const
  const device = createRecordingDevice({ compute: profile === 'wgsl-compute' })
  const compute = device.capabilities.supports.includes('compute')
  const execution = {
    checkId: recording ? 'two-frames' : 'composition',
    profile: {
      backend: 'recording',
      language: device.language,
      compute,
      size,
      capabilities: compute ? 'recordingCapabilities' : 'drawingCapabilities',
    },
    input: sea
      ? {}
      : {
          ground,
          resolve: temporal ? 'temporal' : variant === 'both' ? 'both' : 'bilinear',
          ...(compare && { compare: 'base' }),
          ...(recording && { frames }),
        },
    baseline: compare ? baseInput : undefined,
  }
  const finish = (outcome: string, ...expected: unknown[]) => ({
    execution: { ...execution, expected: [outcome, ...expected] },
    observed: { outcome, facts },
    difference,
  })
  try {
    if (recording) {
      const renderer = createRenderer({ device, modules: shore.modules })
      try {
        const view = await renderer.view({ ...shore, id: 'shore', size })
        for (const [index, [time, delta, cut]] of frames.entries()) {
          view.render({ time, delta, cut })
          check(view.inspect().execution.submitted === index + 1, 'Expected one submission per frame')
        }
        const report = view.inspect()
        note('recording', 'submitted', report.execution.submitted)
        const ran = report.passes.filter((p) => p.state === 'ran').map((p) => p.pass)
        note('recording', 'ran', ran)
        const commands = device.commands.filter((c) => c.kind === 'submit')
        check(commands.length === frames.length, 'Device did not receive both frames')
        for (const id of required) check(ran.includes(id), 'Missing on second frame: ' + id)
        return finish('submitted', commands.length, required.length)
      } finally {
        renderer.dispose()
      }
    }

    const scene = sea ? calm : temporal ? shore : makeShore({ ...baseInput, ground })
    const document =
      variant === 'both' ? render.define('both', scene.document, temporalResolve()) : scene.document
    const result = render.compileResult(document, device.capabilities)
    if (!result.ok) {
      const { code, context, phase } = result.error
      note('diagnostic', code, result.error)
      check(
        variant === 'both' &&
          phase === 'compile' &&
          code === 'render.ambiguousOrder' &&
          context.resource === 'scene.resolved' &&
          context.stage === 'resolve' &&
          isDeepStrictEqual(context.passes, ['resolve.bilinear', 'temporal.sharpen']),
        'Unexpected rejection: ' + result.error.message,
      )
      return finish(
        'rejected',
        code,
        context.resource,
        context.stage,
        ...(Array.isArray(context.passes) ? context.passes : []),
      )
    }
    check(variant !== 'both', 'Two simultaneous resolves compiled')
    const plan = result.value
    const passes = plan.passes.map((p) => p.pass.id)
    note('plan', 'passes', passes)
    const { resources } = render.inspect(plan)
    for (const { id, producers, consumers } of resources) {
      if (Object.hasOwn(links, id) || id === 'scene.resolved')
        note('resource', id, { producers, consumers })
    }
    check(passes.includes('terrain.draw') === ground, 'Unexpected terrain selection')
    check(passes.includes('water.shade'), 'Missing water.shade')
    check(passes.includes('resolve.bilinear') === !temporal, 'Unexpected bilinear selection')
    check(passes.includes('bloom.apply'), 'Missing later bloom pass')
    if (sea) {
      const depth = resources.find((r) => r.id === 'scene.depth')
      const writers = {
        'wgsl-compute': ['geometry.drawEarly', 'geometry.drawLate'],
        'glsl-raster': ['geometry.draw'],
      }
      check(
        isDeepStrictEqual(depth?.producers, writers[compute ? 'wgsl-compute' : 'glsl-raster']),
        'Unexpected depth producers on open water',
      )
      return finish('compiled', '!terrain.draw', 'water.shade', writers)
    }
    if (temporal) {
      const feature = render.describeFeature(temporalResolve())
      check(
        isDeepStrictEqual(feature.requires, ['scene.color', 'scene.depth']) &&
          feature.slots.uses.includes('frame.position'),
        'Temporal feature contract changed',
      )
      const base = makeShore(baseInput)
      const diff = render.diff(render.compile(base.document, device.capabilities), plan).passes
      note('plan', 'diff', diff)
      check(
        isDeepStrictEqual(diff.added, added) && isDeepStrictEqual(diff.removed, ['resolve.bilinear']),
        'Unexpected pass replacement',
      )
      check(
        diff.changed.some((p) => p.id === 'water.shade' && p.fields.includes('programs')),
        'Water program was not updated',
      )
      for (const id of required) {
        const pass = plan.passes.find((p) => p.pass.id === id)
        check(
          !!pass && (pass.method === 'present' || pass.programs.length > 0),
          'Missing program: ' + id,
        )
      }
      for (const [id, from] of Object.entries(links)) {
        const resource = resources.find((r) => r.id === id)
        check(
          !!resource &&
            from.every((pass) => resource.producers.includes(pass)) &&
            resource.consumers.includes('temporal.prepare'),
          'Broken resource link: ' + id,
        )
      }
      // The offline tool has one default profile. Do not attribute it to the raster device.
      if (profile === 'wgsl-compute') {
        const explanation = await runOperation('explain', {
          scene: fileURLToPath(new URL('./shore.scene.ts', import.meta.url)),
          backend: 'offline',
          frames: 2,
          size,
          id: 'scene.depth',
        })
        const text = JSON.stringify(explanation)
        check(
          explanation.ok && text.includes('terrain.draw') && text.includes('temporal.prepare'),
          'Offline depth explanation differs from the compiled plan',
        )
      }
    }
    return temporal
      ? finish('compiled', '!resolve.bilinear', 'water.shade', ...added)
      : finish('compiled', ground ? 'terrain.draw' : '!terrain.draw', 'water.shade', 'resolve.bilinear')
  } finally {
    device.dispose()
  }
}
