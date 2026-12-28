import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse, stringify } from 'yaml'
import {
  evaluateModelCandidate,
  inspectModelArguments,
  modelSourceSchema,
  openModelDocument,
  openModelMaterializer,
  proposeModelEdit,
  workshopV4,
  type EvaluatedModel,
  type ModelDocument,
  type ModelAssets,
  type ModelSource,
  type ModelRequest,
} from '../../../packages/engine/src/modeling'
import { issue, err, ok, EngineFault } from '../../../packages/engine/src/result'
import { revolve } from '../engine-shapes'
import { wingSource, value } from './fender'
import { base, edited, checked, type State } from './parts'

const json = (x: unknown) => JSON.stringify(x, null, 2) + '\n'
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const sizes = {
  standard: { radius: 326, rim: 203.2 },
  wide: { radius: 326, rim: 215.9 },
  oversize: { radius: 400, rim: 215.9 },
}
const version = (name: string) => 'rally07/' + name + '/1'
const wheel = (s: State) => (s.wideRim ? 'wide' : 'standard')

// Inspection profiles keep the tyre envelope and the replaceable bead radius in the same asset.
// The full scene resolves the same fitment to the decorative tread, brake and spoke assembly.
export function profiles(): ModelAssets {
  const shapes = Object.fromEntries(
    Object.entries(sizes).map(([name, { radius, rim }]) => {
      const r = radius / 1000,
        b = rim / 1000
      const solid = revolve(
        name,
        [
          [0, -0.081],
          [b, -0.081],
          [r - 0.04, -0.102],
          [r, -0.06],
          [r, 0.06],
          [r - 0.04, 0.102],
          [b, 0.083],
          [0, 0.083],
        ],
        16,
      )
      return [
        name,
        {
          space: 'local' as const,
          unit: 'm' as const,
          usage: 'solid' as const,
          version: version(name),
          solid,
        },
      ]
    }),
  )
  return { shapes }
}
export function projectSource(s: State) {
  checked(s)
  const doc = wingSource(1, s.flare)
  doc.program.compose.push(
    {
      use: 'part.attribute@1',
      options: { id: 'finish', input: 'left', name: 'role', value: s.red ? 'red' : 'teal' },
    },
    { use: 'shape.box@1', options: { id: 'mirrorMount', width: 0.024, height: 0.019, depth: 0.05 } },
    {
      use: 'part.place@1',
      options: {
        id: 'rightMirror',
        input: 'mirrorMount',
        position: [(968 + s.mirror) / 1000, 0.911, 0.539],
      },
    },
    { use: 'part.asset@1', options: { id: 'wheel', asset: wheel(s), version: version(wheel(s)) } },
  )
  doc.outputs = ['finish', 'right', 'rightMirror']
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      const id = (side < 0 ? 'left' : 'right') + (end < 0 ? 'Rear' : 'Front')
      doc.program.compose.push({
        use: 'part.place@1',
        options: {
          id,
          input: 'wheel',
          position: [0.77 * side, 0.326, 1.21 * end],
          rotation: [0, 0, (-side * Math.PI) / 2],
        },
      })
      doc.outputs.push(id)
    }
  return modelSourceSchema.parse(JSON.parse(json(doc)))
}

function controls(model: EvaluatedModel, pose: State) {
  const part = (id: string) => model.parts.find((p) => p.id === id)!
  const flare = model.plan.source.program.compose.find((c) => c.options.id === 'flare')!.options.delta
  if (!Array.isArray(flare) || typeof flare[0] !== 'number') throw Error('Invalid flare')
  const x = part('rightMirror').matrix[9] * 1000 - 968
  const s = checked({
    ...pose,
    mirror: x,
    flare: flare[0] === 0 ? 0 : -1000 * flare[0],
    red: part('left').role === 'red',
    wideRim: part('leftFront').deformation?.asset?.asset === 'wide',
  })
  // Only controls with an explicit scene binding can be committed. Never drop an
  // unrecognized edit and reconstruct a seemingly valid car on reopen.
  if (!isDeepStrictEqual(model.plan.source, projectSource(s)))
    throw new EngineFault(issue('rally.binding'))
  return s
}
function validateCandidate(model: EvaluatedModel) {
  const tire = model.parts.find((p) => p.id === 'leftFront')!,
    wing = model.parts.find((p) => p.id === 'left')!
  const radius = Math.max(...tire.solid.vertices.map((p) => Math.hypot(p[0], p[2])))
  const crown = wing.solid.vertices.find(
    (p) => Math.abs(p[2] - 1.21) < 1e-8 && Math.abs(p[1] - 0.71) < 1e-8,
  )
  if (!crown || crown[1] - tire.matrix[10] - radius < 0.005)
    return err(
      issue('rally.interference', { path: ['wheel', 'asset'], context: { part: 'leftFront', radius } }),
    )
  controls(model, base)
  return ok(undefined)
}

let generation = 0
export function openEditor(source: ModelSource, assets: ModelAssets, fileRevision = 'new') {
  return value(
    openModelDocument(source, {
      scope: { id: 'Rally07', generation: ++generation },
      definitions: workshopV4,
      assets,
      fileRevision,
      validateCandidate,
    }),
  )
}
export function propose(
  doc: ModelDocument,
  call: string,
  field: string,
  next: ModelRequest['edit']['value'],
) {
  const { scope, model, file } = doc.read()
  const item = inspectModelArguments(model).find((a) => a.call === call && a.field === field)
  if (!item) throw Error('Unknown control ' + call + '.' + field)
  return proposeModelEdit(model.plan, scope, item, next, file?.revision)
}
export function fit(doc: ModelDocument, name: keyof typeof sizes) {
  return [propose(doc, 'wheel', 'asset', name), propose(doc, 'wheel', 'version', version(name))]
}

function regular(path: string) {
  if (!lstatSync(path).isFile()) throw Error('Invalid project file ' + path)
  return readFileSync(path, 'utf8')
}
const filenames = ['source.json', 'source.yaml', 'assets.json', 'bindings.json'] as const
function manifest(root: string, version: 1 | 2 = 1) {
  const m = JSON.parse(regular(join(root, 'manifest.json')))
  if (
    m.version !== version ||
    m.definition !== workshopV4.contentId ||
    typeof m.directory !== 'string' ||
    !/^rally-[A-Za-z0-9]{6}$/.test(m.directory) ||
    !lstatSync(join(root, m.directory)).isDirectory()
  )
    throw Error('Invalid project directory or definition')
  if (m.revision !== digest(json([m.directory, m.files]))) throw Error('Invalid project revision')
  return { revision: m.revision as string, directory: m.directory as string, files: m.files }
}

export function readBundle(root: string, version: 1 | 2) {
  const { directory, revision, files } = manifest(root, version)
  const folder = join(root, directory)
  const read = (name: (typeof filenames)[number]) => {
    const data = regular(join(folder, name))
    if (digest(data) !== files[name]) throw Error('Revision mismatch ' + name)
    return data
  }
  const source = modelSourceSchema.parse(JSON.parse(read('source.json')))
  if (!isDeepStrictEqual(source, parse(read('source.yaml')))) throw Error('Different YAML')
  return {
    source,
    revision,
    folder,
    assets: JSON.parse(read('assets.json')),
    bindings: JSON.parse(read('bindings.json')),
  }
}

export function readProject(root: string) {
  const { source, revision, folder, assets, bindings } = readBundle(root, 1)
  if (!isDeepStrictEqual(assets, JSON.parse(json(profiles())))) throw Error('Unapproved asset revision')
  const state = checked(bindings.state)
  if (Object.keys(state).some((k) => !Object.hasOwn(base, k))) throw Error('Invalid state')
  if (!isDeepStrictEqual(bindings, binding(state))) throw Error('Invalid bindings')
  const doc = openEditor(source, assets, revision)
  try {
    if (!isDeepStrictEqual(state, controls(doc.read().model, state)))
      throw Error('Different source controls')
    return { state, assets, source, revision, folder }
  } finally {
    doc.dispose()
  }
}

function binding(s: State) {
  return {
    version: 1,
    scene: 'rally07/1',
    rig: 'Axle/1',
    finish: { red: '#742D26', teal: '#10505A' },
    state: s,
  }
}

export async function saveProject(
  root: string,
  state: State,
  expected?: string,
  beforeReplace?: () => void,
): Promise<string> {
  const assets = profiles(),
    source = projectSource(state)
  const doc = openEditor(source, assets, expected)
  try {
    return await publish(doc, root, state, assets, expected, beforeReplace)
  } finally {
    doc.dispose()
  }
}
async function publish(
  doc: ModelDocument,
  root: string,
  pose: State,
  assets: ModelAssets,
  expected?: string,
  beforeReplace?: () => void,
) {
  const state = controls(doc.read().model, pose)
  return publishBundle(doc, root, 1, assets, binding(state), expected, beforeReplace)
}

export async function publishBundle(
  doc: ModelDocument,
  root: string,
  version: 1 | 2,
  assets: unknown,
  bindings: unknown,
  expected?: string,
  beforeReplace?: () => void,
) {
  const { model, file } = doc.read()
  mkdirSync(root, { recursive: true })
  const lock = join(root, '.edit.lock'),
    fd = openSync(lock, 'wx')
  try {
    const target = join(root, 'manifest.json')
    const check = () => {
      const current = existsSync(target) ? manifest(root, version).revision : undefined
      if (current !== expected) throw new EngineFault(issue('rally.staleFile'))
    }
    check()
    return value(
      await doc.save(model.plan.revision, file!.revision, async (source, guard) => {
        const path = mkdtempSync(join(root, 'rally-')),
          directory = basename(path)
        const data = [json(source), stringify(source), json(assets), json(bindings)]
        const files = Object.fromEntries(
          filenames.map((name, i) => {
            writeFileSync(join(path, name), data[i], { flag: 'wx' })
            return [name, digest(data[i])]
          }),
        )
        const revision = digest(json([directory, files]))
        const pending = join(path, 'entry.json')
        writeFileSync(
          pending,
          json({ version, definition: workshopV4.contentId, directory, files, revision }),
          { flag: 'wx' },
        )
        beforeReplace?.()
        guard()
        check()
        renameSync(pending, target)
        return revision
      }),
    )
  } finally {
    closeSync(fd)
    unlinkSync(lock)
  }
}

// Replay full and incremental computation against the same approved source and input order.
export async function replayEdits(root: string) {
  const assets = profiles()
  const doc = openEditor(projectSource(base), assets)
  let candidate = value(evaluateModelCandidate(doc.read().model.plan, assets))
  const render = openModelMaterializer()
  value(render(candidate.model.parts, 0).result)
  const steps: { operation: string; revision: number; reused: string[]; created: string[] }[] = []
  function apply(operation: string, batch: ModelRequest[]) {
    const full = value(value(doc.stage(batch)).complete()).model
    const next = value(candidate.next(full.plan, assets))
    if (!isDeepStrictEqual(next.model.parts, full.parts)) throw Error('Partial mismatch ' + operation)
    candidate = next
    const display = render(next.model.parts, full.plan.revision)
    value(display.result)
    steps.push({
      operation,
      revision: full.plan.revision,
      reused: next.trace.filter((x) => x.action === 'reuse').map((x) => x.call),
      created: display.created,
    })
  }
  try {
    apply('mirror', [propose(doc, 'rightMirror', 'position', [0.973, 0.911, 0.539])])
    apply('flare', [propose(doc, 'flare', 'delta', [-0.012, 0, 0])])
    apply('finish', [propose(doc, 'finish', 'value', 'red')])
    const before = doc.read().model
    const pose = { ...base, steer: edited.steer, roll: edited.roll }
    checked(controls(before, pose))
    apply('rim', fit(doc, 'wide'))
    const undone = value(doc.undo(doc.read().model.plan.revision)).model
    if (!isDeepStrictEqual(before.parts, undone.parts)) throw Error('Undo changed geometry')
    candidate = value(evaluateModelCandidate(undone.plan, assets))
    apply('redo', fit(doc, 'wide'))
    const state = controls(doc.read().model, edited)
    const revision = await publish(doc, root, state, assets)
    const reopened = readProject(root)
    if (!isDeepStrictEqual(reopened.state, state)) throw Error('Reopened controls differ')
    return { state, revision, steps }
  } finally {
    doc.dispose()
  }
}
