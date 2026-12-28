import { attempt, EngineFault, type Result } from '../../engine'
import { compilePlanResult } from '../../compile/plan'
import { same } from '../../ir/data'
import { parseDocument } from '../../ir/document'
import { fail } from '../../ir/fault'
import { validateSourceContracts } from '../../ir/semantics'
import type { Capabilities, Document, Plan, PlannedPass } from '../../ir/types'
import { suppliesDepth } from '../../shader/link'
import { frameTextures, gbufferWrites } from './resources'
import { validateCasterLayers } from '../shadow/layers'
import { terrainSettings } from '../terrain/window'

const expected = frameTextures({ depth: 0, resolved: 0 })
const channels = gbufferWrites().map((w) => w.resource)

/** Validate the selected graph of a complete deferred frame. Intermediate documents need not be complete. */
export function validateFramePlan(plan: Plan): void {
  validateCasterLayers(plan)
  terrainSettings(plan.document)
  const resources = new Map(plan.resources.map((r) => [r.resource.id, r]))
  for (const standard of expected) {
    const id = standard.id
    const selected = resources.get(id)
    if (!selected && id === 'scene.reactive') continue
    const found = selected?.resource
    if (
      !found ||
      found.kind !== 'texture' ||
      found.format !== standard.format ||
      !same(found.size, standard.size)
    )
      fail('frameTexture', ['resources', id], 'The frame requires its declared format and extent.', {
        feature: selected?.feature ?? 'frame',
        id,
        format: standard.format,
        size: standard.size,
      })
  }
  const reject = (row: PlannedPass, message: string): never =>
    fail('frameSurface', ['passes', row.pass.id], message, { feature: row.feature, pass: row.pass.id })
  const prepasses = new Set<string>()
  const unmatched = new Map<string, PlannedPass>()
  let writers = 0
  for (const row of plan.passes) {
    const { pass, writes } = row
    const depth = pass.type === 'raster' && pass.depth?.resource === 'scene.depth' ? pass.depth : null
    const surface = writes.filter(
      ({ write }) => write.stage === 'opaque' && channels.includes(write.resource),
    )
    if (depth && depth.write !== false) {
      if (
        row.depth?.clear !== 0 ||
        (depth.compare && depth.compare !== 'greater-equal' && depth.compare !== 'greater')
      )
        reject(row, 'Opaque depth must start at zero and keep the nearest hit.')
      if (!surface.length) {
        prepasses.add(row.feature)
        unmatched.set(row.feature, row)
      }
    }
    if (!surface.length) continue
    if (!depth || (depth.write === false && (depth.compare !== 'equal' || !prepasses.has(row.feature))))
      reject(row, 'Each surface must write scene.depth or test against its depth prepass.')
    if (depth?.write === false) unmatched.delete(row.feature)
    if (
      writes.length !== channels.length ||
      surface.length !== channels.length ||
      writes.some(({ write }, i) => write.resource !== channels[i] || write.blend)
    )
      reject(row, 'Opaque outputs must be albedo, normal, material and motion, in that order.')
    if (
      row.reads.some(({ read }) => read.resource === 'scene.depth' || channels.includes(read.resource))
    )
      reject(row, 'An opaque surface may not sample its own attachments.')
    writers++
  }
  if (!writers || !resources.get('scene.color')?.writers.length)
    fail(
      'frameSurface',
      ['scene.color'],
      'A deferred frame needs both opaque surfaces and linear lighting.',
    )
  for (const row of unmatched.values())
    reject(row, 'A depth prepass needs a later equal-depth opaque draw in the same feature.')
  for (const row of plan.passes)
    if (row.depth?.to?.resource === 'scene.depth' && !suppliesDepth(row, plan))
      reject(
        row,
        'A fullscreen surface using the generated vertex must return @builtin(frag_depth) as f32.',
      )
  const stage = (resource: string, name: string) => {
    const matching = plan.passes.filter((row) =>
      row.writes.some((w) => w.write.resource === resource && w.write.stage === name),
    )
    if (matching.length !== 1)
      fail(
        'frameStage',
        ['resources', resource, name],
        'A complete frame needs exactly one writer of this stage.',
        {
          resource,
          name,
          passes: matching.map((m) => m.pass.id),
          feature: matching[0]?.feature ?? 'frame',
        },
      )
    return matching[0]
  }
  const resolve = stage('scene.resolved', 'resolve')
  const tone = stage('display.color', 'toneMapping')
  const display = plan.passes.filter((row) => row.pass.type === 'present')
  if (
    display.length !== 1 ||
    display[0].pass.type !== 'present' ||
    display[0].pass.from !== 'display.color'
  )
    fail('frameStage', ['display.color'], 'Present the encoded display exactly once.')
  // Follow data dependencies rather than relying on incidental ordering in the pass list.
  const byVersion = new Map<string, Map<number, PlannedPass>>()
  for (const row of plan.passes)
    for (const { to } of row.writes) {
      const versions = byVersion.get(to.resource) ?? new Map<number, PlannedPass>()
      versions.set(to.version, row)
      byVersion.set(to.resource, versions)
    }
  const consumes = (end: PlannedPass, resource: string) => {
    const required = new Set<PlannedPass>([end])
    for (let i = plan.passes.indexOf(end); i >= 0; i--) {
      const item = plan.passes[i]
      if (!required.has(item)) continue
      for (const { from } of item.reads) {
        if (!from || from.version <= 0) continue
        if (from.resource === resource) return true
        const writer = byVersion.get(from.resource)?.get(from.version)
        if (writer) required.add(writer)
      }
    }
    return false
  }
  if (!consumes(resolve, 'scene.color') || !consumes(tone, 'scene.resolved'))
    fail('frameStage', ['scene.resolved'], 'Resolve scene radiance before mapping it to the display.')
}

/** Parse and validate all declarations, then check the device plan for one complete deferred frame. */
export function checkFrame(
  document: Document,
  capabilities: Capabilities,
  execution?: import('../../ir/types').ExecutionPolicy,
): Result<Plan> {
  return attempt(
    () => {
      const parsed = parseDocument(document)
      validateSourceContracts(parsed)
      const plan = compilePlanResult(parsed, capabilities, execution)
      if (!plan.ok) throw new EngineFault(plan.error)
      validateFramePlan(plan.value)
      return plan.value
    },
    'compile',
    'render.frame',
  )
}
