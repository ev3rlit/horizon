import type { Document, Plan } from '../ir/types'
import { fail } from '../ir/fault'
import { farId, farOptions, type Role } from './declarations'
import type { FarPlan, Form } from './types'

export function hasFar(d: Document) {
  return d.features.some((f) => f.category === 'far' || f.id.startsWith('far.'))
}

/** Relink after source expansion (including hand-edited serialized documents). The
 * reverse group index is not a dependency edge. */
export function linkFar(plan: Plan): FarPlan {
  const document = plan.document
  const rows = document.features
    .flatMap((f, i) =>
      f.category === 'far' || f.id.startsWith('far.')
        ? [{ id: f.id, role: f.id.split('.')[1] as Role, featureIndex: i, dependencies: [] as number[] }]
        : [],
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const indices = new Map(rows.map((r, i) => [r.id, i]))
  const temporal = document.features.some((f) => f.id === 'resolve.temporal')
  const slots = new Set<string>()
  const sources = new Map<string, FarPlan['requiredSources'][number]>()
  const uses: FarPlan['uses'][number][] = []
  const frame = document.features.find((f) => f.id === 'far.frame')
  if (!frame) fail('farFrame', ['features'], 'Require far.frame.', { feature: rows[0].id })
  const settings = farOptions(frame, 'frame')
  const participates = (p: { feature: string }) =>
    p.feature === 'far.frame' || p.feature === 'visibility.branch.cut'
  const passes = plan.passes.filter(participates).map((p) => p.pass.id)
  const resources = plan.resources.filter(participates).map((p) => p.resource.id)
  const core = (id: string) => plan.passes.find((p) => p.feature === 'far.frame' && p.pass.id === id)
  const surface = core('far.surface')
  const owner = core('far.identify')
  if (
    core('far.upload')?.method !== 'host' ||
    surface?.method !== 'raster' ||
    // The planner removes replay altogether when neither capture nor history uses it.
    ((settings.history === 'local' || owner !== undefined) &&
      (owner?.method !== 'raster' || !owner.writes.some((w) => w.write.resource === 'far.owner'))) ||
    !['albedo', 'normal', 'material', 'motion'].every((channel) =>
      surface.writes.some((w) => w.write.resource === 'gbuffer.' + channel),
    )
  )
    fail(
      'farFrame',
      ['features', 'far.frame'],
      'A far frame needs upload, all surface outputs and owner replay.',
    )
  if (settings.history === 'local') {
    const taps = plan.passes.find((p) => p.pass.id === 'temporal.accumulate')?.reads ?? []
    if (
      ![0, 1].every((index) =>
        taps.some(
          ({ read, from }) => from && read.resource === 'far.owner' && (read.previous ?? 0) === index,
        ),
      )
    )
      fail(
        'farBinding',
        ['features', 'far.frame', 'parameters', 'history'],
        'Local history needs current and previous ownership. Use withFarScene or farTemporalResolve.',
        { feature: 'far.frame' },
      )
  }
  for (const [owner, row] of rows.entries()) {
    const f = document.features[row.featureIndex]
    const value = farOptions(f, row.role)
    const reject = (key: string, reason: string): never =>
      fail('farBinding', ['features', row.featureIndex, 'parameters', key], reason, { feature: f.id })
    function ref(kind: Role, token: string, key = kind as string) {
      const n = indices.get(farId(kind, token)) ?? reject(key, 'Missing ' + kind + ' ' + token)
      row.dependencies.push(n)
      return document.features[rows[n].featureIndex]
    }
    function source(key: string, kind: FarPlan['requiredSources'][number]['kind']) {
      const previous = sources.get(key)
      if (previous && (previous.kind !== kind || kind !== 'samples'))
        reject('source', 'Ambiguous ownership of ' + key)
      sources.set(key, { key, kind })
    }
    function draw(form: Form) {
      const route = form === 'voxel' && passes.includes('far.traceBricks') ? 'tiles' : 'hardware'
      uses.push({ owner, form, consumer: 'main', route, passes, resources })
    }
    if ('samples' in value) ref('sampling', value.samples, 'samples')
    if ('appearance' in value) ref('appearance', value.appearance)
    if ('material' in value && !document.materials.some((m) => m.id === value.material))
      reject('material', 'Unknown material ' + value.material)
    if ('history' in value && value.history === 'local' && !temporal)
      reject('history', 'Local history requires temporal reconstruction.')
    if ('sequence' in value) {
      if (value.temporal === 'stbn' && (!temporal || settings.history !== 'local'))
        reject('temporal', 'STBN requires local history.')
      if (value.spatial === 'blue') source(value.sequence, 'samples')
    }
    if ('coverage' in value) {
      ref('coverage', value.coverage)
      source(value.source, 'placements')
      draw('original')
      draw('trianglePage')
      if (value.proxy && value.protect !== 'individual') draw('proxy')
    }
    if ('group' in value) {
      const group = farOptions(ref('group', value.group), 'group')
      const slot = row.role + '.' + value.group
      if (slots.has(slot) || group.protect === 'individual')
        reject('group', 'Duplicate or forbidden representation.')
      slots.add(slot)
      draw('brick' in value ? 'voxel' : 'impostor')
    }
    if ('stepM' in value) {
      if (!Number.isSafeInteger(settings.cellM / value.stepM))
        reject('stepM', 'The cell must align to the ground grid.')
      source(value.source, 'ground')
      draw('ring')
    }
  }
  return {
    version: 1,
    roles: rows,
    uses,
    requiredSources: [...sources.values()],
    rejected: plan.selected.flatMap((s) =>
      s.feature === 'far.frame'
        ? s.rejected.map((r) => ({ id: r.implementation, reason: r.missing.join(',') }))
        : [],
    ),
  }
}
