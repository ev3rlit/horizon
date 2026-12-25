import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { declarationSource } from '../packages/engine/src/authoring'
import { compileSchemas, inspectSchemas, standardSchemas } from '../packages/engine/src/schemas'
import { z } from 'zod'
import {
  compileGame,
  game,
  asIssue,
  issue,
  errorSchema,
  restoreGame,
  verifyReplay,
  type GamePlan,
  standardAlgebra,
  type EffectChange,
  type EngineIssue,
  expandGame,
  EngineFault,
  replaySchema,
  timeline,
  type Decision,
  type Output,
  type Trace,
} from '../packages/engine/src/composition'
import { defineWorld } from '../packages/engine/src/world'
import { evaluate } from '../packages/engine/src/time'
import { geometryGraph, geometryOrder } from '../packages/engine/src/compile'
import { meridian } from '../works/meridian'
import { polarWalk } from '../works/polar-walk'
import { gamePlugins } from '../works/plugins'
import { featuresFor, gameFeatures } from '../works/library'
import { compileClock, duration, instant, seconds, span } from '../packages/engine/src/chrono'
import { querySchema, openCatalogs } from '../packages/engine/src/game-data'
import { compileDomain, compileMeter, compileMotion, motionSource } from '../packages/engine/src/domains'
import { solveIntent, evaluateIntent, editScenario } from '../packages/engine/src/intent'
import { compileNetwork, inspectRoom, projectRoom } from '../packages/engine/src/network'
import { compileBehavior } from '../packages/engine/src/ai'
import { readSave } from '../packages/engine/src/persistence'
import { compileStreaming } from '../packages/engine/src/streaming'
import { compileTrials, maxTrialWorkers, until } from '../packages/engine/src/trials'
import { nodeWorkers } from '../packages/engine/src/trials/node'
import { measureKindSchema, measureResult, quantity } from '../packages/engine/src/units'
import { compileSignals, type SignalPlan } from '../packages/engine/src/signals'
import {
  compileTrack,
  inspectTrack,
  compileClip,
  inspectClip,
  compileBlendTree,
  inspectBlendTree,
  compilePlayhead,
  compileSkeleton,
  inspectSkeleton,
  compileRig,
  inspectRig,
} from '../packages/engine/src/animation'
import {
  compileField,
  inspectField,
  compileSurface,
  inspectSurface,
  type Point,
} from '../packages/engine/src/field'
import {
  compileVfx,
  compileVfxSequence,
  inspectVfx,
  inspectVfxSequence,
  type Emission,
} from '../packages/engine/src/vfx'
import {
  compileAudioGraph,
  inspectAudioGraph,
  compileMusic,
  compileSoundtrack,
  inspectMusic,
  inspectSoundtrack,
} from '../packages/engine/src/audio'
import { compileController, inspectController, moveQuerySchema } from '../packages/engine/src/physics'
import { compileInspector, type InspectorPlan } from '../packages/engine/src/inspection'
import { compileScenario } from '../packages/engine/src/scenario'

type DocumentSource = ReturnType<typeof declarationSource>
const sources: Partial<Record<'main' | 'replay' | 'behavior' | 'pose' | 'controls', DocumentSource>> = {}
let reading: DocumentSource | undefined
let project: SignalPlan['sourcePath'] | undefined

async function read<T>(
  file: string,
  interpret: (input: unknown) => T,
  role?: keyof typeof sources,
): Promise<T> {
  const text = await readFile(file, 'utf8')
  const limit = Number(process.env.EVERLIGHT_MAX_INPUT_BYTES ?? 4 * 1024 * 1024)
  if (!Number.isSafeInteger(limit) || limit < 1 || Buffer.byteLength(text) > limit)
    throw new Error('입력 크기와 EVERLIGHT_MAX_INPUT_BYTES를 확인하세요.')
  if (!/\.(json|ya?ml)$/i.test(file)) throw Error('JSON 또는 YAML 파일을 지정하세요.')
  const source = declarationSource(text, /\.json$/i.test(file) ? 'json' : 'yaml', file)
  reading = source
  if (role) sources[role] = source
  const doc = source.read()
  if (!doc.ok) throw new EngineFault(doc.error)
  const value = interpret(doc.value)
  reading = undefined
  return value
}

function locations(error: EngineIssue) {
  const key = error.path[0]
  if (!reading && key === 'controls' && sources.controls)
    return sources.controls.diagnoseWith((path) => (path[0] === 'controls' ? path.slice(1) : path))(
      error,
    )
  if (!reading && key === 'pose' && sources.pose)
    return sources.pose.diagnoseWith((path) => (path[0] === 'pose' ? path.slice(1) : path))(error)
  const source =
    reading ??
    (key === 'inputs' ? sources.replay : key === 'root' ? sources.behavior : undefined) ??
    sources.main
  if (source && source === sources.main && project) return source.diagnoseWith(project)(error)
  return source?.diagnose(error)
}

// Source positions describe files on this machine. Keep the actual issue
// identical to the data returned to headless hosts and replay verification.
function publish(value: unknown) {
  if (!value || typeof value !== 'object') return value
  const failure =
    'ok' in value && value.ok === false && 'error' in value
      ? errorSchema.safeParse(value.error)
      : undefined
  const trace =
    'diagnostics' in value && Array.isArray(value.diagnostics) ? value.diagnostics : undefined
  if (!failure?.success && !trace?.length) return value
  return {
    ...value,
    ...(failure?.success && { locations: locations(failure.data) }),
    ...(trace?.length && { diagnosticLocations: trace.map(locations) }),
  }
}

function elapsed(value: string) {
  return value.trim() && Number.isFinite(Number(value)) ? seconds(Number(value)) : duration(value)
}

// A final burst or fade at the last playable tick can continue beyond one day.
function presentationTime(value: string, domain: 'vfx' | 'music') {
  const number = Number(value)
  const time = value.trim() && Number.isFinite(number) ? number : span(value).Seconds()
  if (!Number.isSafeInteger(Math.round(time * 1e6)) || time < 0)
    throw new EngineFault(
      issue(domain + '.time', { kind: 'rejection', phase: 'validation', context: { option: 'at' } }),
    )
  return time
}

// Only registered features are executable. No dynamic import of user input.
async function inspect() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      at: { type: 'string' },
      driver: { type: 'string' },
      pose: { type: 'string' },
      point: { type: 'string' },
      emission: { type: 'string' },
      profile: { type: 'boolean' },
      inspector: { type: 'string' },
      input: { type: 'string' },
      clock: { type: 'string' },
      data: { type: 'string' },
      query: { type: 'string' },
      peer: { type: 'string' },
      behavior: { type: 'string' },
      seed: { type: 'string' },
      replay: { type: 'string' },
      workers: { type: 'string' },
      schema: { type: 'string' },
      schemas: { type: 'boolean' },
      ir: { type: 'boolean' },
      trace: { type: 'boolean' },
      catalog: { type: 'boolean' },
      plugins: { type: 'string' },
      packages: { type: 'boolean' },
      lock: { type: 'boolean' },
      search: { type: 'string' },
      solve: { type: 'boolean' },
      edit: { type: 'string' },
      operations: { type: 'boolean' },
      snapshot: { type: 'boolean' },
      verify: { type: 'boolean' },
      failures: { type: 'boolean' },
      rule: { type: 'string' },
    },
  })
  if (values.help)
    return {
      usage: [
        'everlight-inspect <game|world|meridian|polar-relay> [--at=<seconds|duration|RFC3339>] [--clock=<file>] [--replay=<file>] [--seed=<uint32>] [--trace] [--ir]',
        'everlight-inspect <bundle> [--query=<file>]',
        'everlight-inspect <signals> [--at=<duration>] [--replay=<file>] [--trace] [--ir|--verify|--snapshot]',
        'everlight-inspect <measure> [--ir]',
        'everlight-inspect <field|surface> [--point=<file>|--inspector=<file>|--ir]',
        'everlight-inspect <music> [--inspector=<file>|--ir]',
        'everlight-inspect <controller> [--input=<move>|--inspector=<file>|--ir]',
        'everlight-inspect <audioGraph> [--input=<controls>|--inspector=<file>|--ir]',
        'everlight-inspect <soundtrack> [--at=<duration>|--inspector=<file>|--ir]',
        'everlight-inspect <vfxSequence> [--at=<duration>|--inspector=<file>|--ir]',
        'everlight-inspect <vfx> [--profile [--at=<duration>]|--emission=<file> [--at=<duration>]|--inspector=<file>|--ir]',
        'everlight-inspect <inspector> [--input=<file>|--ir]',
        'everlight-inspect <skeleton> [--pose=<file>|--ir]',
        'everlight-inspect <track|clip> [--at=<duration>|--ir]',
        'everlight-inspect <blendTree> [--at=<duration> --driver=<number in declared unit>|--ir]',
        'everlight-inspect <rig> [--at=<duration> --driver=<number in declared unit> --trace|--ir]',
        'everlight-inspect <meter|motion|playhead> [--at=<duration>] [--replay=<file>] [--trace] [--ir|--verify|--snapshot]',
        'everlight-inspect <trials> [--at=<seconds|duration>] [--ir|--workers=<1..16>]',
        'everlight-inspect <streaming> [--ir|--at=<seconds|duration>]',
        'everlight-inspect <domain> --behavior=<file> [--at=<seconds>] [--replay=<file>] [--trace]',
        'everlight-inspect <network> --peer=<id> [--at=<seconds>] [--replay=<file>] [--seed=<uint32>]',
        'everlight-inspect <room> [--peer=<id>] [--at=<seconds>]',
        'everlight-inspect <scenario> [--data=<bundle>] [--at=<seconds|duration|RFC3339>] [--trace] [--ir]',
        'everlight-inspect <game|scenario|world> [--replay=<file>] [--at=<seconds>] --verify',
        'everlight-inspect <game|scenario|world|snapshot> [--at=<seconds>] --snapshot',
        'everlight-inspect --packages [--search=<terms>]',
        'everlight-inspect --plugins=<selection> --lock',
        'everlight-inspect <compose|scenario|intent> --plugins=<selection> [--at=<duration>] [--ir]',
        'everlight-inspect --catalog [--plugins=<selection>]',
        'everlight-inspect <game|scenario|world|network|domain|signals> --failures [--rule=<id>] [--plugins=<selection>] [--data=<bundle>]',
        'everlight-inspect --operations',
        'everlight-inspect --search=<terms>',
        'everlight-inspect <intent> [--data=<bundle>] [--solve] [--ir]',
        'everlight-inspect <scenario> --edit=<edit> [--data=<bundle>]',
        'everlight-inspect --schemas [--ir]',
        'everlight-inspect <schemaSet> [--ir|--schema=<id>|--inspector=<file>]',
        'everlight-inspect --schema=<' + standardSchemas.entries.map((s) => s.id).join('|') + '>',
      ],
      files: ['json', 'yaml', 'yml'],
      output: 'JSON',
      examples: ['everlight-inspect meridian --at=7s500ms', 'everlight-inspect polar-relay --ir'],
    }
  for (const option of ['input', 'inspector'] as const) {
    if (values[option] !== undefined && Object.keys(values).length > 1)
      throw new EngineFault(issue('inspector.option', { phase: 'validation', context: { option } }))
  }
  for (const option of ['emission', 'profile'] as const) {
    if (
      values[option] !== undefined &&
      Object.keys(values).some((key) => key !== option && key !== 'at')
    )
      throw new EngineFault(issue('vfx.option', { phase: 'validation', context: { option } }))
  }
  if (values.point !== undefined && Object.keys(values).some((key) => key !== 'point'))
    throw new EngineFault(issue('field.option', { phase: 'validation', context: { option: 'point' } }))
  if (values.pose !== undefined && Object.keys(values).some((key) => key !== 'pose'))
    throw new EngineFault(
      issue('animation.option', { phase: 'validation', context: { option: 'pose' } }),
    )
  if (
    values.driver !== undefined &&
    Object.keys(values).some((key) => !['at', 'driver', 'trace'].includes(key))
  )
    throw new EngineFault(
      issue('animation.option', { phase: 'validation', context: { option: 'driver' } }),
    )
  if (values.workers !== undefined) {
    const option = Object.keys(values).find((key) => key !== 'workers' && key !== 'at')
    if (option)
      throw new EngineFault(issue('trial.option', { phase: 'validation', context: { option } }))
    if (!/^[1-9]\d*$/.test(values.workers) || Number(values.workers) > maxTrialWorkers)
      throw new EngineFault(
        issue('trial.size', { phase: 'validation', kind: 'rejection', path: ['size'] }),
      )
  }
  if (values.rule !== undefined && !values.failures)
    throw Error('--rule은 --failures와 함께 지정하세요.')
  if (
    values.failures &&
    Object.keys(values).some((key) => !['failures', 'rule', 'plugins', 'data'].includes(key))
  )
    throw Error('오류 경로 분석에는 --rule, --plugins, --data만 함께 지정할 수 있습니다.')
  function report(plan: GamePlan) {
    const result = plan.failurePaths(values.rule)
    if (!result.ok) throw new EngineFault(result.error)
    return result.value
  }
  if (values.schemas || values.schema !== undefined) {
    const allowed = values.schemas ? ['schemas', 'ir'] : ['schema']
    const option = Object.keys(values).find((key) => !allowed.includes(key))
    if (option || positionals.length > (values.schemas ? 0 : 1))
      throw new EngineFault(
        issue('schemas.option', { phase: 'validation', context: { option: option ?? 'file' } }),
      )
    if (values.schemas) return values.ir ? standardSchemas.ir : inspectSchemas(standardSchemas)
    const catalog = positionals.length
      ? await read(positionals[0], (raw) => compileSchemas(raw), 'main')
      : standardSchemas
    const result = catalog.json(values.schema!)
    if (!result.ok) throw new EngineFault(result.error)
    return result.value
  }
  if (values.packages) {
    if (positionals.length || Object.keys(values).some((key) => !['packages', 'search'].includes(key)))
      throw Error('--packages에는 --search만 함께 지정할 수 있습니다.')
    return values.search === undefined ? gamePlugins.catalog() : gamePlugins.search(values.search)
  }
  if (
    values.lock &&
    (values.plugins === undefined ||
      positionals.length ||
      Object.keys(values).some((key) => !['plugins', 'lock'].includes(key)))
  )
    throw Error('--lock에는 --plugins로 선택 파일 하나를 지정하세요.')
  if (values.plugins !== undefined && values.operations)
    throw Error('--plugins는 게임 조합, 시나리오, 의도와 선택한 기능의 조회에 사용합니다.')
  const selected =
    values.plugins !== undefined ? await read(values.plugins, gamePlugins.link) : undefined
  if (values.lock) return selected!.lock
  const features = selected?.features ?? gameFeatures
  if (values.search !== undefined) return features.search(values.search)
  if (values.catalog) return features.catalog()
  if (values.operations) return standardAlgebra.catalog()
  if (positionals.length !== 1)
    throw Error('월드, 게임, 카탈로그 파일 하나 또는 meridian, polar-relay를 지정하세요.')
  const [path] = positionals
  const document =
    path === 'meridian'
      ? meridian('sand')
      : path === 'polar-relay'
        ? polarWalk
        : await read(path, (raw) => raw, 'main')
  if (
    values.profile &&
    !(document && typeof document === 'object' && 'kind' in document && document.kind === 'vfx')
  )
    throw new EngineFault(issue('vfx.option', { phase: 'validation', context: { option: 'profile' } }))
  function inspectRows({ ir, rows, steps, read }: InspectorPlan, input: unknown) {
    const result = read(input)
    if (!result.ok) throw new EngineFault(result.error)
    return { id: ir.id, rows, steps, values: result.value }
  }
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'controller') {
    const option = Object.keys(values).find((key) => !['input', 'ir', 'inspector'].includes(key))
    if (option)
      throw new EngineFault(issue('controller.option', { phase: 'validation', context: { option } }))
    const plan = compileController(document)
    if (values.ir) return plan.ir
    const controller = inspectController(plan)
    const info = { ok: true, kind: document.kind, controller }
    if (values.inspector !== undefined) {
      const inspection = await read(values.inspector, (raw) =>
        inspectRows(compileInspector(raw), controller),
      )
      return { ...info, inspection }
    }
    if (values.input === undefined) return info
    const movement = await read(values.input, (raw) => {
      const { from, to } = moveQuerySchema.parse(raw)
      const r = plan.move(from, to)
      if (!r.ok) throw new EngineFault(r.error)
      return r.value
    })
    return { ...info, movement }
  }
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'audioGraph') {
    const option = Object.keys(values).find((key) => !['input', 'ir', 'inspector'].includes(key))
    if (option)
      throw new EngineFault(issue('audio.option', { phase: 'validation', context: { option } }))
    const plan = compileAudioGraph(document)
    if (values.ir) return plan.ir
    const graph = inspectAudioGraph(plan)
    const info = { ok: true, kind: document.kind, graph }
    if (values.inspector !== undefined) {
      const inspection = await read(values.inspector, (raw) => inspectRows(compileInspector(raw), graph))
      return { ...info, inspection }
    }
    if (values.input === undefined) return info
    const frame = await read(values.input, (raw) => raw, 'controls')
    const sample = plan.sample(frame as Record<string, number>)
    if (!sample.ok) throw new EngineFault(sample.error)
    return { ...info, values: sample.value }
  }
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'schemaSet') {
    const option = Object.keys(values).find((key) => !['ir', 'inspector'].includes(key))
    if (option)
      throw new EngineFault(issue('schemas.option', { phase: 'validation', context: { option } }))
    const plan = compileSchemas(document)
    if (values.ir) return plan.ir
    const schemas = inspectSchemas(plan)
    const info = { ok: true, kind: 'schemaSet', schemas }
    if (values.inspector === undefined) return info
    const inspection = await read(values.inspector, (raw) => inspectRows(compileInspector(raw), schemas))
    return { ...info, inspection }
  }
  if (
    document &&
    typeof document === 'object' &&
    'kind' in document &&
    (document.kind === 'music' || document.kind === 'soundtrack')
  ) {
    const option = Object.keys(values).find((key) => !['at', 'ir', 'inspector'].includes(key))
    if (option || (values.at !== undefined && (document.kind === 'music' || values.ir)))
      throw new EngineFault(
        issue('music.option', { phase: 'validation', context: { option: option ?? 'at' } }),
      )
    const plan = document.kind === 'soundtrack' ? compileSoundtrack(document) : undefined
    const score = plan?.music ?? compileMusic(document)
    if (values.ir) return plan?.ir ?? score.ir
    const music = inspectMusic(score)
    const summary = plan ? inspectSoundtrack(plan) : undefined
    const info = { ok: true, kind: document.kind, music, ...(summary && { soundtrack: summary }) }
    if (values.inspector !== undefined) {
      const inspection = await read(values.inspector, (raw) =>
        inspectRows(compileInspector(raw), summary ?? music),
      )
      return { ...info, inspection }
    }
    if (!plan || values.at === undefined) return info
    const frame = plan.read(presentationTime(values.at, 'music'))
    if (!frame.ok) throw new EngineFault(frame.error)
    return { ...info, frame: frame.value }
  }
  if (
    document &&
    typeof document === 'object' &&
    'kind' in document &&
    document.kind === 'vfxSequence'
  ) {
    const option = Object.keys(values).find((key) => !['at', 'ir', 'inspector'].includes(key))
    if (option || (values.ir && values.at !== undefined))
      throw new EngineFault(
        issue('vfx.option', { phase: 'validation', context: { option: option ?? 'at' } }),
      )
    const plan = compileVfxSequence(document)
    if (values.ir) return plan.ir
    const info = {
      ok: true,
      kind: 'vfxSequence',
      sequence: inspectVfxSequence(plan),
      vfx: inspectVfx(plan.effect),
    }
    if (values.inspector !== undefined) {
      const inspection = await read(values.inspector, (raw) =>
        inspectRows(compileInspector(raw), info.sequence),
      )
      return { ...info, inspection }
    }
    if (values.at === undefined) return info
    const time = presentationTime(values.at, 'vfx')
    const result = plan.read(time)
    if (!result.ok) throw new EngineFault(result.error)
    return { ...info, time, frames: result.value }
  }
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'vfx') {
    const option = Object.keys(values).find(
      (key) => !['at', 'ir', 'emission', 'profile', 'inspector'].includes(key),
    )
    if (option || (values.at !== undefined && values.emission === undefined && !values.profile))
      throw new EngineFault(
        issue('vfx.option', { phase: 'validation', context: { option: option ?? 'at' } }),
      )
    const plan = compileVfx(document)
    if (values.ir) return plan.ir
    const info = { ok: true, kind: 'vfx', vfx: inspectVfx(plan) }
    if (values.inspector !== undefined) {
      const inspection = await read(values.inspector, (raw) =>
        inspectRows(compileInspector(raw), info.vfx),
      )
      return { ...info, inspection }
    }
    const time = values.at === undefined ? 0 : presentationTime(values.at, 'vfx')
    if (values.profile) {
      const profile = plan.sample(time)
      if (!profile.ok) throw new EngineFault(profile.error)
      return { ...info, profile: profile.value }
    }
    if (values.emission === undefined) return info
    const run = await read(values.emission, (raw) => {
      const start = plan.spawn(raw as Emission)
      if (!start.ok) throw new EngineFault(start.error)
      return start.value
    })
    const frame = run.read(time)
    if (!frame.ok) throw new EngineFault(frame.error)
    return { ...info, frame: frame.value }
  }
  if (values.emission !== undefined)
    throw new EngineFault(issue('vfx.option', { phase: 'validation', context: { option: 'emission' } }))
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'inspector') {
    const option = Object.keys(values).find((key) => key !== 'ir' && key !== 'input')
    if (option)
      throw new EngineFault(issue('inspector.option', { phase: 'validation', context: { option } }))
    const plan = compileInspector(document)
    if (values.ir) return plan.ir
    const inspection =
      values.input === undefined
        ? { id: plan.ir.id, rows: plan.rows, steps: plan.steps }
        : inspectRows(plan, await read(values.input, (raw) => raw))
    return { ok: true, kind: 'inspector', inspection }
  }
  if (values.input !== undefined)
    throw new EngineFault(
      issue('inspector.option', { phase: 'validation', context: { option: 'input' } }),
    )
  if (
    document &&
    typeof document === 'object' &&
    'kind' in document &&
    (document.kind === 'scalarField' || document.kind === 'surface')
  ) {
    const option = Object.keys(values).find(
      (key) => key !== 'ir' && key !== 'point' && key !== 'inspector',
    )
    if (option)
      throw new EngineFault(issue('field.option', { phase: 'validation', context: { option } }))
    const plan = document.kind === 'surface' ? compileSurface(document) : compileField(document)
    if (values.ir) return plan.ir
    const info =
      'radius' in plan
        ? { kind: 'surface', surface: inspectSurface(plan) }
        : { kind: 'scalarField', field: inspectField(plan) }
    if (values.inspector !== undefined) {
      const inspection = await read(values.inspector, (raw) =>
        inspectRows(compileInspector(raw), info.surface ?? info.field),
      )
      return { ok: true, ...info, inspection }
    }
    if (values.point === undefined) return { ok: true, ...info }
    const value = await read(values.point, (at) => {
      const answer = plan.read(at as Point)
      if (!answer.ok) throw new EngineFault(answer.error)
      return answer.value
    })
    return { ok: true, ...info, value }
  }
  if (values.inspector !== undefined)
    throw new EngineFault(
      issue('inspector.option', { phase: 'validation', context: { option: 'inspector' } }),
    )
  if (values.point !== undefined)
    throw new EngineFault(issue('field.option', { phase: 'validation', context: { option: 'point' } }))
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'skeleton') {
    const option = Object.keys(values).find((key) => key !== 'ir' && key !== 'pose')
    if (option)
      throw new EngineFault(issue('animation.option', { phase: 'validation', context: { option } }))
    const plan = compileSkeleton(document)
    if (values.ir) return plan.ir
    const skeleton = inspectSkeleton(plan)
    if (values.pose === undefined) return { ok: true, kind: 'skeleton', skeleton, rest: plan.rest }
    const input = await read(values.pose, (raw) => raw, 'pose')
    const pose = plan.read(input)
    if (!pose.ok) throw new EngineFault(pose.error)
    return { ok: true, kind: 'skeleton', skeleton, pose: pose.value }
  }
  if (values.pose !== undefined)
    throw new EngineFault(
      issue('animation.option', { phase: 'validation', context: { option: 'pose' } }),
    )
  if (
    document &&
    typeof document === 'object' &&
    'kind' in document &&
    (document.kind === 'blendTree' || document.kind === 'rig')
  ) {
    const allowed = document.kind === 'rig' ? ['at', 'driver', 'trace'] : ['at', 'driver']
    const option = Object.keys(values).find(
      (key) => key !== 'ir' && (values.ir || !allowed.includes(key)),
    )
    if (option)
      throw new EngineFault(issue('animation.option', { phase: 'validation', context: { option } }))
    const plan = document.kind === 'rig' ? compileRig(document) : compileBlendTree(document)
    if (values.ir) return plan.ir
    const time = values.at === undefined ? 0 : elapsed(values.at)
    const input = values.driver
    const axis = 'driver' in plan ? plan.driver : { unit: plan.ir.unit, stops: plan.stops }
    if (!axis && input !== undefined)
      throw new EngineFault(
        issue('animation.option', { phase: 'validation', context: { option: 'driver' } }),
      )
    const number = input === undefined ? (axis?.stops[0] ?? 0) : Number(input)
    if (
      !Number.isFinite(number) ||
      (input !== undefined && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(input))
    )
      throw new EngineFault(
        issue('animation.driver', { kind: 'rejection', phase: 'validation', path: ['driver'] }),
      )
    if ('driver' in plan) {
      const driver = axis ? quantity(axis.unit, number) : undefined
      const summary = { ok: true, kind: 'rig', rig: inspectRig(plan), time, driver }
      if (values.trace) {
        const trace = plan.trace(time, driver)
        if (!trace.ok) throw new EngineFault(trace.error)
        return {
          ...summary,
          pose: trace.value.pose,
          constraints: { steps: plan.constraints, results: trace.value.constraints },
          ...(trace.value.contacts && { contacts: trace.value.contacts }),
        }
      }
      const pose = plan.read(time, driver)
      if (!pose.ok) throw new EngineFault(pose.error)
      return { ...summary, pose: pose.value }
    }
    const driver = quantity(plan.ir.unit, number)
    const pose = plan.read(time, driver)
    if (!pose.ok) throw new EngineFault(pose.error)
    return {
      ok: true,
      kind: 'blendTree',
      blendTree: inspectBlendTree(plan),
      time,
      driver,
      pose: pose.value,
    }
  }
  if (values.driver !== undefined)
    throw new EngineFault(
      issue('animation.option', { phase: 'validation', context: { option: 'driver' } }),
    )
  if (
    document &&
    typeof document === 'object' &&
    'kind' in document &&
    (document.kind === 'track' || document.kind === 'clip')
  ) {
    const option = Object.keys(values).find((key) => key !== 'ir' && (key !== 'at' || values.ir))
    if (option)
      throw new EngineFault(issue('animation.option', { phase: 'validation', context: { option } }))
    const time = values.at === undefined ? 0 : elapsed(values.at)
    if (document.kind === 'clip') {
      const plan = compileClip(document)
      if (values.ir) return plan.ir
      const pose = plan.read(time)
      if (!pose.ok) throw new EngineFault(pose.error)
      return { ok: true, kind: 'clip', clip: inspectClip(plan), time, pose: pose.value }
    }
    const plan = compileTrack(document)
    if (values.ir) return plan.ir
    const v = plan.read(time)
    if (!v.ok) throw new EngineFault(v.error)
    return { ok: true, kind: 'track', track: inspectTrack(plan), time, value: v.value }
  }
  if (
    document &&
    typeof document === 'object' &&
    'kind' in document &&
    measureKindSchema.safeParse(document.kind).success
  ) {
    const option = Object.keys(values).find((key) => key !== 'ir')
    if (option) throw new EngineFault(issue('unit.option', { phase: 'validation', context: { option } }))
    const result = measureResult(document)
    if (!result.ok) throw new EngineFault(result.error)
    return values.ir ? document : { ok: true, kind: 'measure', value: result.value }
  }
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'trials') {
    const option = Object.keys(values).find((key) => key !== 'ir' && key !== 'workers' && key !== 'at')
    if (option)
      throw new EngineFault(issue('trial.option', { phase: 'validation', context: { option } }))
    const plan = compileTrials(values.at === undefined ? document : until(elapsed(values.at))(document))
    if (values.ir) return plan.ir
    const result =
      values.workers === undefined
        ? plan.run()
        : await plan.dispatch(nodeWorkers(Number(values.workers)))
    if (!result.ok) throw new EngineFault(result.error)
    const runs = result.value
    const failed = runs.findIndex((row) => !row.result.ok || !row.result.value.complete)
    if (failed !== -1) {
      process.exitCode = 1
      const first = runs[failed].result
      const error = first.ok ? issue('trial.stopped', { path: ['runs', failed] }) : first.error
      return { ok: false, kind: 'trials', runs, error }
    }
    return { ok: true, kind: 'trials', runs }
  }
  if (values.workers !== undefined)
    throw new EngineFault(issue('trial.option', { phase: 'validation', context: { option: 'workers' } }))
  if (document && typeof document === 'object' && 'kind' in document && document.kind === 'streaming') {
    const option = Object.keys(values).find((key) => key !== 'ir' && (key !== 'at' || values.ir))
    if (option)
      throw new EngineFault(issue('stream.option', { phase: 'validation', context: { option } }))
    const plan = compileStreaming(document)
    if (values.ir) return plan.ir
    const result = plan.inspect(values.at === undefined ? 0 : elapsed(values.at))
    if (!result.ok) throw new EngineFault(result.error)
    return { ok: true, kind: 'streaming', ...result.value }
  }
  const isDomain =
    document && typeof document === 'object' && 'kind' in document && document.kind === 'domain'
  if (values.behavior !== undefined && !isDomain) throw Error('--behavior에는 도메인 선언이 필요합니다.')
  const isNetwork =
    document && typeof document === 'object' && 'kind' in document && document.kind === 'network'
  const isRoom =
    document && typeof document === 'object' && 'kind' in document && document.kind === 'everlight.room'
  if (values.peer !== undefined && !isNetwork && !isRoom)
    throw Error('--peer에는 네트워크 선언이나 서버 저장 파일이 필요합니다.')
  const isScenario =
    document && typeof document === 'object' && 'kind' in document && document.kind === 'scenario'
  const isIntent =
    document && typeof document === 'object' && 'kind' in document && document.kind === 'intent'
  if (selected && !isIntent && !(document && typeof document === 'object' && 'compose' in document))
    throw Error('--plugins로 선택한 기능에는 compose가 있는 선언이 필요합니다.')
  if (
    values.failures &&
    (isIntent ||
      (document &&
        typeof document === 'object' &&
        ('format' in document ||
          ('kind' in document &&
            (document.kind === 'everlight.snapshot' || document.kind === 'everlight.save')))))
  )
    throw Error('오류 경로를 분석할 게임, 조합, 시나리오, 월드, 네트워크 또는 도메인을 지정하세요.')
  if (values.solve && !isIntent) throw Error('--solve에는 의도 선언이 필요합니다.')
  if (values.edit && !isScenario) throw Error('--edit에는 원본 시나리오가 필요합니다.')
  if (isIntent || values.edit) {
    if (
      values.query ||
      values.clock ||
      values.seed ||
      values.replay ||
      values.at ||
      values.trace ||
      values.verify ||
      values.snapshot
    )
      throw Error('시뮬레이션 조건은 원본 시나리오와 목표에 지정합니다.')
    const data = values.data ? await read(values.data, openCatalogs) : undefined
    const env = { data, features: selected?.features ?? (data ? featuresFor(data) : gameFeatures) }
    if (values.edit) {
      const edited = await read(values.edit, (edit) => editScenario(document, edit))
      if (!edited.ok) {
        process.exitCode = 1
        return edited
      }
      const compiled = compileScenario(edited.value, env)
      return values.ir ? compiled.ir : edited.value
    }
    if (values.ir && !values.solve) throw Error('의도 선언에서 --ir는 --solve와 함께 사용하세요.')
    if (values.solve) {
      const solution = solveIntent(document, env)
      if (!solution.ok) process.exitCode = 1
      return solution.ok && values.ir ? solution.value.ir : solution
    }
    const report = evaluateIntent(document, env)
    if (!report.ok || !report.value.passed) process.exitCode = 1
    return report
  }
  if (values.data && !isScenario) throw Error('--data는 시나리오에서만 사용할 수 있습니다.')
  if (document && typeof document === 'object' && 'format' in document) {
    const catalogs = openCatalogs(document)
    const query = values.query ? await read(values.query, querySchema.parse) : undefined
    return {
      ok: true,
      kind: 'catalog',
      schemaVersion: catalogs.schemaVersion,
      collections: Object.fromEntries(
        catalogs.collections.map((name) => [name, catalogs.collection(name).count]),
      ),
      query,
      rows: query && catalogs.query(query),
    }
  }
  if (values.query) throw Error('--query는 게임 데이터 카탈로그에서만 사용할 수 있습니다.')
  if (isScenario && [values.clock, values.replay, values.seed].some((v) => v !== undefined))
    throw Error('시나리오의 시계, 입력, 시드는 문서에서 지정합니다.')
  const data = values.data ? await read(values.data, openCatalogs) : undefined
  const scenario = isScenario
    ? compileScenario(document, {
        features: selected?.features ?? (data ? featuresFor(data) : gameFeatures),
        data,
        traceSource: sources.main?.trace,
      })
    : undefined
  const events =
    scenario?.ir.inputs ?? (values.replay ? await read(values.replay, replaySchema.parse, 'replay') : [])
  const clock = scenario?.clock ?? (values.clock ? await read(values.clock, compileClock) : undefined)
  function seek(value: string) {
    if (/^\d{4}-/.test(value)) {
      if (!clock) throw Error('달력 시각을 사용하려면 --clock을 지정하세요.')
      return clock.elapsedAt(instant(value))
    }
    return elapsed(value)
  }
  const at = values.at === undefined ? seconds(events.at(-1)?.at ?? 0) : seek(values.at)
  if (isRoom) {
    if (
      values.replay ||
      values.seed !== undefined ||
      values.ir ||
      values.trace ||
      values.snapshot ||
      values.failures ||
      values.verify
    )
      throw Error('서버 저장 파일에는 --at과 --peer로 검사 시각과 조회할 상대를 지정하세요.')
    const through = values.at === undefined ? undefined : at
    const report =
      values.peer === undefined
        ? inspectRoom(document, through)
        : projectRoom(document, values.peer, through)
    if (!report.ok) {
      process.exitCode = 1
      return report
    }
    if ('room' in report.value) return { ok: true, kind: 'room', ...report.value }
    return report
  }
  if (isNetwork) {
    if (values.failures) return report(compileNetwork(document).game)
    if (!values.peer || values.ir || values.trace || values.snapshot || values.verify)
      throw Error('네트워크 투영에는 --peer를 지정하세요.')
    const plan = compileNetwork(document)
    const run = plan.server('inspector', {
      inputs: events,
      seed: z.uint32().parse(Number(values.seed ?? 0)),
    })
    try {
      const step = run.advanceTo(at)
      const result = step.ok ? run.join(values.peer) : step
      if (!result.ok) process.exitCode = 1
      return result
    } finally {
      run.dispose()
    }
  }
  const outputs: Output[] = [],
    diagnostics: EngineIssue[] = [],
    effects: EffectChange[] = [],
    changes: Trace[] = [],
    decisions: Decision[] = []
  let omitted = 0
  function collect<T>(list: T[]) {
    return (item: T) => {
      if (list.length < 4096) list.push(item)
      else omitted++
    }
  }
  const observers = {
    onEffect: values.trace ? collect(effects) : undefined,
    onEmit: collect(outputs),
    onError: collect(diagnostics),
    onChange: values.trace ? collect(changes) : undefined,
    onDecision: values.trace ? collect(decisions) : undefined,
  }
  if ([values.verify, values.ir, values.snapshot].filter(Boolean).length > 1)
    throw Error('검증·스냅샷·IR 중 하나를 선택하세요.')
  if (isDomain) {
    if (values.failures) return report(compileDomain(document).game)
    if (!values.behavior || values.verify || values.snapshot)
      throw Error('도메인의 행동 선택에는 --behavior를 지정하세요.')
    const domain = compileDomain(document)
    const plan = await read(values.behavior, (doc) => compileBehavior(doc, domain), 'behavior')
    if (values.ir) return plan.ir
    const seed = z.uint32().parse(Number(values.seed ?? 0))
    const run = domain.game.prepare({ ...observers, inputs: events, seed })
    try {
      const advanced = run.tryAdvanceTo(at)
      const outcome = advanced.ok ? plan.connect(run).step() : advanced
      if (!outcome.ok) process.exitCode = 1
      return {
        ...outcome,
        kind: 'behavior',
        seed,
        reads: plan.reads,
        commands: plan.commands,
        state: run.inspect(),
        outputs,
        omitted,
        ...(values.trace && { changes, decisions, diagnostics, effects }),
      }
    } finally {
      run.dispose()
    }
  }
  function verify(source: unknown, seed: number, inputs: typeof events) {
    const result = verifyReplay(source, { seed, inputs, through: at })
    if (!result.ok) process.exitCode = 1
    return result
  }
  if (
    document &&
    typeof document === 'object' &&
    'kind' in document &&
    (document.kind === 'everlight.snapshot' || document.kind === 'everlight.save')
  ) {
    if (values.seed !== undefined || values.replay || values.verify)
      throw Error('저장된 실행에는 자체 입력과 시드가 있습니다.')
    const save = document.kind === 'everlight.save' ? readSave(document) : undefined
    const run = restoreGame(save?.snapshot ?? document, observers)
    try {
      if (values.ir) return run.ir
      const result = run.tryAdvanceTo(values.at === undefined ? run.time : at)
      if (!result.ok) process.exitCode = 1
      if (values.snapshot && result.ok) return run.snapshot()
      return {
        ok: result.ok,
        ...(!result.ok && { error: result.error }),
        kind: save ? 'save' : 'snapshot',
        ...(save && {
          id: save.id,
          slot: save.slot,
          revision: save.revision,
          gameVersion: save.gameVersion,
        }),
        state: run.inspect(),
        outputs,
        ...(values.trace ? { changes, decisions, diagnostics, effects } : {}),
        omitted,
      }
    } finally {
      run.dispose()
    }
  }
  if (document && typeof document === 'object' && 'terrain' in document) {
    if (values.seed) throw Error('월드의 시드는 월드 문서에서 지정합니다.')
    let world = defineWorld(document)
    if (values.replay) {
      if (!world.simulation) throw Error('입력 이벤트를 받을 시뮬레이션이 없습니다.')
      world = defineWorld({ ...world, simulation: { ...world.simulation, inputs: events } })
    }
    if (values.ir) return world
    const score = world.simulation
    if (values.verify || values.snapshot || values.failures) {
      if (!score) throw Error('월드에 시뮬레이션이 없습니다.')
      if (values.failures) return report(compileGame(score.game))
      if (values.verify) return verify(score.game, world.seed, score.inputs ?? [])
      const run = compileGame(score.game).prepare({ seed: world.seed, inputs: score.inputs })
      run.advanceTo(at)
      return run.snapshot()
    }
    const frame = evaluate(world, at)
    if (score && values.trace) {
      const run = compileGame(score.game).create({
        seed: world.seed,
        inputs: score.inputs,
        ...observers,
      })
      run.advanceTo(frame.t)
    }
    return {
      ok: true,
      kind: 'world',
      time: clock?.timeAt(seconds(frame.t)),
      name: world.name,
      seed: world.seed,
      geometry: { inputs: geometryGraph, order: geometryOrder },
      frame: { t: frame.t, pose: frame.pose, environment: frame.environment, render: frame.render },
      simulation: score && {
        enabled: score.enabled !== false,
        ...timeline(score, world.seed).inspect(frame.t),
      },
      ...(values.trace ? { changes, decisions, outputs, diagnostics, effects, omitted } : {}),
    }
  }
  const tag = document && typeof document === 'object' && 'kind' in document ? document.kind : undefined
  const wiring = tag === 'signals' ? compileSignals(document) : undefined
  const links = wiring?.links ?? scenario?.links
  const head = tag === 'playhead' ? compilePlayhead(document) : undefined
  const part =
    tag === 'meter' ? compileMeter(document) : tag === 'verticalBody' ? compileMotion(document) : head
  project = tag === 'verticalBody' ? motionSource : (head?.sourcePath ?? wiring?.sourcePath)
  const plan =
    wiring?.game ??
    (part && compileGame(game(part.entity))) ??
    scenario?.plan ??
    compileGame(
      document && typeof document === 'object' && 'compose' in document
        ? expandGame(features, document, sources.main?.trace)
        : document,
    )
  if (values.failures) return report(plan)
  if (values.ir) return scenario?.ir ?? plan.ir
  const seed =
    scenario?.ir.seed ??
    z
      .int()
      .min(0)
      .max(0xffffffff)
      .parse(Number(values.seed ?? (path === 'meridian' ? 13761 : 0)))
  if (values.verify) return verify(plan.ir, seed, events)
  const run = plan.prepare({ seed, inputs: events, ...observers })
  const outcome = run.tryAdvanceTo(at)
  if (!outcome.ok) process.exitCode = 1
  else if (values.snapshot) return run.snapshot()
  return {
    ok: outcome.ok,
    ...(!outcome.ok && { error: outcome.error, issues: [outcome.error] }),
    kind: part?.ir.kind ?? (wiring ? 'signals' : scenario ? 'scenario' : 'game'),
    ...(links && { links }),
    ...(scenario && { inputs: scenario.ir.inputs }),
    time: clock?.timeAt(seconds(run.time)),
    seed,
    graph: plan.graph,
    state: run.inspect(),
    outputs,
    ...(values.trace ? { changes, decisions, diagnostics, effects } : {}),
    omitted,
  }
}

try {
  console.log(JSON.stringify(publish(await inspect()), null, 2))
} catch (error) {
  const problem = asIssue(error, 'validation', 'input.invalid')
  const issues =
    problem.code === 'schema.invalid' && Array.isArray(problem.context.issues)
      ? problem.context.issues
      : [problem]
  console.log(JSON.stringify(publish({ ok: false, error: problem, issues }), null, 2))
  process.exitCode = 1
}
