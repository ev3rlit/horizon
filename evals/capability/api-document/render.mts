/** Host-only oracles. A submission cannot select a module, a command or an expectation. */
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { tsImport } from 'tsx/esm/api'
import { runnerImport } from 'vite'
import { z } from 'zod'
import config from '../../../examples/passage/vite.config.ts'
import { render, type Document } from '../../../packages/rendering/src/index.ts'
import { frame, temporalResolve } from '../../../packages/rendering/src/features/index.ts'
import { createRecordingDevice } from '../../../packages/rendering/src/backend.ts'
import { createRenderer, type RenderScene } from '../../../packages/rendering/src/host/index.ts'

const root = new URL('../../../', import.meta.url)
const stage = 'examples/rendering/water/stage.ts'
const shore = 'examples/rendering/water/shore.ts'
const entry = 'examples/rendering/water/shore.scene.ts'
const feature = '@everlight/rendering/features#'
const swap = { remove: ['resolve.bilinear'], add: ['resolve.temporal'] }
const inputs = ['scene.color', 'scene.depth']
export const solutionT1 = {
  start: { file: stage, symbol: 'waterScene' },
  keep: [
    { role: 'lighting', source: feature + 'deferredLighting' },
    { role: 'water', source: feature + 'waterShading' },
  ],
  add: [
    { role: 'terrain', source: feature + 'terrain' },
    { role: 'clouds', source: feature + 'cloudLayer' },
  ],
  replace: { ...swap, reason: 'Only one resolve stage may write scene.resolved.' },
  diagnoses: {
    temporal: {
      code: 'render.unknownModule',
      subject: 'frame.position',
      reason:
        'temporal.reprojection needs the frame.position module and a scene with linear colour and depth.',
      recovery: { requires: ['frame.position', ...inputs] },
    },
    'frame-temporal': {
      code: 'render.missingProducer',
      subject: 'scene.color',
      reason: 'temporal.prepare needs a producer for scene.color even after declaring the frame.',
      recovery: { requires: inputs },
    },
    both: {
      code: 'render.ambiguousOrder',
      subject: 'scene.resolved',
      reason: 'resolve.bilinear and temporal.sharpen both write scene.resolved at the resolve stage.',
      recovery: swap,
    },
  },
}

const text = z.string().trim().min(1)
const list = z.array(text)
const part = z.strictObject({ role: text, source: text })
const fix = z.strictObject({ remove: list, add: list })
const diagnosis = z.strictObject({
  code: text,
  subject: text,
  reason: text,
  recovery: z.union([fix, z.strictObject({ requires: list })]),
})
const submission = z.strictObject({
  start: z.strictObject({ file: text, symbol: text }),
  keep: z.array(part).min(1),
  add: z.array(part).min(1),
  replace: fix.extend({ reason: text }),
  diagnoses: z.strictObject({ temporal: diagnosis, 'frame-temporal': diagnosis, both: diagnosis }),
  claims: z.array(z.unknown()).optional(), // The separate support-claim grader validates these.
})

const sources = new Map([
  ['terrain', [feature + 'terrain', shore + '#shoreInput', stage + '#waterScene']],
  ['clouds', [feature + 'cloudLayer', shore + '#shoreInput']],
  ['lighting', [feature + 'deferredLighting', stage + '#waterScene']],
  ['water', [feature + 'waterShading', shore + '#shoreInput']],
  ['resolve', [feature + 'temporalResolve', shore + '#makeShore']],
])
type Change = z.infer<typeof fix>
function resolved(change: Change, base: Document) {
  const [remove] = change.remove
  const [add] = change.add
  if (
    change.remove.length !== 1 ||
    change.add.length !== 1 ||
    !['resolve.bilinear', 'bilinearResolve', feature + 'bilinearResolve'].includes(remove) ||
    !['resolve.temporal', 'temporalResolve', feature + 'temporalResolve'].includes(add)
  )
    throw Error('Expected a single replacement of the existing resolve feature')
  return render.define('graded', base, render.remove('resolve.bilinear', 'feature'), temporalResolve())
}

async function reference() {
  const { makeShore } = await tsImport(new URL(shore, root).href, {
    parentURL: import.meta.url,
    tsconfig: fileURLToPath(new URL('examples/rendering/tsconfig.json', root)),
  })
  const base: RenderScene = makeShore({ ground: true, resolve: 'bilinear' })
  const { module } = await runnerImport<{ plan: Document }>(
    fileURLToPath(new URL('examples/passage/scene.ts', root)),
    {
      configFile: false,
      resolve: config.resolve,
    },
  )
  return { base, plan: module.plan }
}

/** Reproduce all three first rejections on the host. Interpret only known edits on a known document. */
export async function diagnose(answer: unknown): Promise<string[]> {
  const parsed = submission.safeParse(answer)
  if (!parsed.success)
    return parsed.error.issues.map((issue) => issue.path.join('.') + ' ' + issue.message)
  const { start, keep, add, replace, diagnoses } = parsed.data
  const failures: string[] = []
  const starts = [stage + '#waterScene', shore + '#makeShore', entry + '#default']
  if (!starts.includes(start.file + '#' + start.symbol)) failures.push('start')
  const parts = [...keep, ...add]
  for (const { role, source } of parts) {
    if (!sources.get(role)?.includes(source)) failures.push('source: ' + role)
  }
  for (const role of ['terrain', 'water', 'clouds', 'lighting'])
    if (!parts.some((part) => part.role === role)) failures.push('missing: ' + role)
  if (failures.length) return failures
  const { base, plan } = await reference()
  const changed = {
    temporal: render.define('probe', plan, temporalResolve()),
    'frame-temporal': render.define('probe', plan, frame(), temporalResolve()),
    both: render.define('both', base.document, temporalResolve()),
  }
  for (const compute of [true, false]) {
    const device = createRecordingDevice({ compute })
    try {
      for (const key of ['temporal', 'frame-temporal', 'both'] as const) {
        const result = render.compileResult(changed[key], device.capabilities)
        if (result.ok) throw Error('Invalid grading fixture: ' + key + ' compiled')
        const { code, context } = result.error
        const answer = diagnoses[key]
        const subject = context.resource ?? context.id
        if (answer.code !== code || answer.subject !== subject) failures.push(key + ' first diagnostic')
        if (key !== 'both') {
          const required = key === 'temporal' ? ['frame.position', ...inputs] : inputs
          const recovery = answer.recovery
          if (
            !('requires' in recovery) ||
            !isDeepStrictEqual([...new Set(recovery.requires)].sort(), required)
          )
            failures.push(key + ' unresolved inputs')
        } else if (!('remove' in answer.recovery)) failures.push('both: resolve replacement missing')
        else {
          try {
            const remedy = resolved(answer.recovery, base.document)
            const proposed = resolved(replace, base.document)
            if (render.hash(remedy) !== render.hash(proposed)) failures.push('different replacement')
            const scene = { ...base, document: proposed }
            await exercise(scene, true, 'temporal', device)
          } catch (error) {
            failures.push('recovery: ' + String(error))
          }
        }
      }
    } finally {
      device.dispose()
    }
  }
  return [...new Set(failures)]
}

type Options = { ground: boolean; resolve: 'temporal' | 'bilinear'; elevation: number }
export const solutionT2 = `import { makeShore } from '../examples/rendering/water/shore'
import type { RenderScene } from '@everlight/rendering/host'

export function build(options: { ground: boolean; resolve: 'bilinear' | 'temporal'; elevation: number }): RenderScene {
  const scene = makeShore(options)
  const angle = options.elevation * Math.PI / 180
  return { ...scene, world: { ...scene.world, lights: scene.world.lights.map(light =>
    light.kind === 'directional' ? { ...light, direction: [-Math.cos(angle), -Math.sin(angle), 0] } : light) } }
}
`

function sunlight(scene: RenderScene, elevation: number) {
  const light = scene.world.lights.find((l) => l.kind === 'directional')
  if (light?.kind !== 'directional' || !(light.illuminance > 0)) throw Error('sun')
  const length = Math.hypot(...light.direction)
  const angle = (Math.PI * elevation) / 180
  const valid = [-Math.cos(angle), -Math.sin(angle), 0].every(
    (value, i) => Math.abs(value - light.direction[i] / length) <= 1e-5,
  )
  if (!valid) throw Error('elevation')
}

async function exercise(
  scene: RenderScene,
  ground: boolean,
  resolve: Options['resolve'],
  device: ReturnType<typeof createRecordingDevice>,
) {
  const temporal = resolve === 'temporal'
  const plan = render.compile(scene.document, device.capabilities)
  const { resources } = render.inspect(plan)
  const ids = new Set(plan.passes.map((row) => row.pass.id))
  const common = ['cloud.trace', 'cloud.composite', 'water.shade', 'lighting.direct', 'present.show']
  const reconstruction = [
    'temporal.prepare',
    'temporal.accumulate',
    'temporal.sharpen',
    'water.reactive',
  ]
  if (ids.has('terrain.draw') !== ground) throw Error('terrain selection')
  if (ids.has('resolve.bilinear') === temporal || reconstruction.some((id) => ids.has(id) !== temporal))
    throw Error('resolve selection')
  const expected = [
    ...common,
    ...(ground ? ['terrain.draw'] : []),
    ...(temporal ? reconstruction : ['resolve.bilinear']),
  ]
  for (const id of expected) {
    const row = plan.passes.find((p) => p.pass.id === id)
    if (!row || (row.method !== 'present' && !row.programs.length)) throw Error('pass: ' + id)
  }
  function connected(id: string, writers: string[], reader: string) {
    const resource = resources.find((item) => item.id === id)
    if (
      !resource?.producers.length ||
      !writers.every((writer) => resource.producers.includes(writer)) ||
      !resource.consumers.includes(reader)
    )
      throw Error('link: ' + id)
  }
  connected('scene.depth', ground ? ['terrain.draw'] : [], temporal ? 'temporal.prepare' : 'water.shade')
  connected(
    'scene.color',
    ['lighting.direct', 'water.shade', 'cloud.composite'],
    temporal ? 'temporal.prepare' : 'resolve.bilinear',
  )
  connected('scene.resolved', [temporal ? 'temporal.sharpen' : 'resolve.bilinear'], 'toneMapping')
  if (temporal) connected('scene.reactive', ['water.reactive'], 'temporal.prepare')
  const renderer = createRenderer({ device, modules: scene.modules })
  try {
    const view = await renderer.view({ ...scene, id: 'grade', size: [640, 360] })
    view.render({ time: 0, delta: 0, cut: true })
    view.render({ time: 1 / 60, delta: 1 / 60 })
    const report = view.inspect()
    const ran = new Set(report.passes.filter((p) => p.state === 'ran').map((p) => p.pass))
    if (
      report.execution.submitted !== 2 ||
      device.commands.filter((c) => c.kind === 'submit').length !== 2 ||
      !expected.every((id) => ran.has(id))
    )
      throw Error('incomplete recording')
  } finally {
    renderer.dispose()
  }
}

const trials: Options[] = [
  { ground: true, resolve: 'bilinear', elevation: 31 },
  { ground: false, resolve: 'temporal', elevation: 31 },
  { ground: true, resolve: 'temporal', elevation: 31 },
  { ground: true, resolve: 'temporal', elevation: 7.5 },
  { ground: false, resolve: 'bilinear', elevation: 7.5 },
  { ground: true, resolve: 'bilinear', elevation: 31 },
]

/** Vary elevation separately, then repeat the initial query after all other combinations. */
export async function gradeScene(build: (options: Options) => RenderScene): Promise<string[]> {
  const seen = new Map<string, string>()
  for (const options of trials) {
    const key = JSON.stringify(options)
    try {
      const scene = build({ ...options })
      sunlight(scene, options.elevation)
      const signature = JSON.stringify([
        render.hash(scene.document),
        scene.world.lights,
        scene.camera,
        scene.modules?.map((m) => m.id),
      ])
      if (seen.has(key) && seen.get(key) !== signature) throw Error('repeat changed')
      seen.set(key, signature)
      for (const compute of [true, false]) {
        const device = createRecordingDevice({ compute })
        try {
          await exercise(scene, options.ground, options.resolve, device)
        } finally {
          device.dispose()
        }
      }
    } catch (error) {
      return [key + ' ' + String(error)]
    }
  }
  return []
}
