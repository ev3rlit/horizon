import { buffer, input, module, pass, read, slot, u32, wgsl, write } from '../../ir/build'
import { feature, implementation } from '../../ir/compose'
import { fail } from '../../ir/fault'
import { choose, spaceProjection, type SpaceOptions, type SpaceDraw } from '../space/hierarchy'
import type { Vec3 } from '../../scene/types'
import type { FarDirectory } from './hierarchy'
import type { Choice, Eye, Page, Draw } from './types'

export type Frontier = Readonly<{
  center: Vec3
  radius: number
  errorM: number
  errorPx: number
  force: boolean
  parent: Draw
  children: readonly Draw[]
  missing: readonly Page[]
}>

/** Follow committed CPU branches to any depth. Each GPU decision owns one disjoint
 * parent and its visible leaf siblings, never a speculative or culled subtree. */
export function frontier(
  d: FarDirectory,
  eye: Eye,
  options: SpaceOptions,
  cut: ReturnType<typeof choose>,
  page: (id: string) => Page,
  first: number,
): Frontier[] {
  if (
    !d.gpuFrontier ||
    eye.camera.projection === 'orthographic' ||
    (eye.kind !== 'main' && eye.kind !== 'aux')
  )
    return []
  const selected = new Set(cut.draws.map((item) => item.node.id))
  const rows: Frontier[] = []
  let serial = first
  function convert({ node, candidate, error, status }: SpaceDraw): Draw {
    const id = serial++
    return {
      owner: d.owner,
      node: node.id,
      form: candidate.form,
      error,
      status,
      pages: candidate.pages.map(page),
      ref: { batch: Math.floor(id / 65535), slot: id % 65535, generation: d.source.revision },
    }
  }
  const pending = [...d.roots].reverse()
  const project = spaceProjection(eye)
  while (pending.length) {
    const root = pending.pop()!
    const history = cut.history.get(root.id)
    if (!history || !root.children?.length) continue
    const expanded = history.form === 'children'
    if (!expanded && options.refine?.(root) === false) continue
    // A retained parent can still need leaf feedback after an incomplete CPU cut.
    // Check only its immediate bounds. Never probe a hidden child's descendants.
    const children = root.children.filter((c) =>
      expanded ? cut.history.has(c.id) : project(c).visible && !options.occluded?.(c),
    )
    if (!children.length) continue
    if (children.some((c) => c.children?.length)) {
      if (expanded)
        for (let i = children.length - 1; i >= 0; i--)
          if (children[i].children?.length) pending.push(children[i])
      continue
    }
    if (root.candidates.length !== 1 || (expanded && options.refine?.(root) === false)) continue
    if (!selected.has(root.id) && !children.some((c) => selected.has(c.id))) continue
    const parent = root.candidates[0]
    if (
      parent.pages.some((id) => !options.resident!(id)) ||
      parent.ordered === false ||
      options.allowed?.(root, parent) === false ||
      parent.form !== 'proxy' ||
      d.policy.proxy === false ||
      d.policy.protect === 'individual' ||
      (d.policy.protect === 'silhouette' && !parent.silhouette)
    )
      continue
    if (parent.minDepth !== undefined || parent.maxDepth !== undefined) continue
    // Reject ambiguous alternatives, even if one of them is a triangle page.
    if (
      children.some((c) => {
        const allowed = c.candidates.filter((candidate) => options.allowed?.(c, candidate) !== false)
        if (allowed.length !== 1) return true
        const [candidate] = allowed
        return (
          !['original', 'trianglePage'].includes(candidate.form) ||
          candidate.ordered === false ||
          candidate.minDepth !== undefined ||
          candidate.maxDepth !== undefined
        )
      })
    )
      continue
    const a = choose([{ ...root, children: [] }], eye, d.policy, options).draws[0]
    if (!a) continue
    const fine = choose(children, eye, d.policy, { ...options, resident: () => true }).draws
    if (!fine.length || fine.some((c) => c.status === 'overLimit')) continue
    const missing = [
      ...new Set(fine.flatMap((c) => c.candidate.pages).filter((id) => !options.resident!(id))),
    ]
    if (missing.length && !selected.has(root.id)) continue
    const hold = expanded && a.status !== 'overLimit'
    rows.push({
      center: root.center,
      radius: root.radius,
      errorM: parent.errorM,
      errorPx: d.policy.errorPx,
      force:
        hold || parent.areaDelta > d.policy.maxCoverDelta || parent.lightDelta > d.policy.maxLightDelta,
      parent: convert(a),
      children: missing.length ? [] : fine.map(convert),
      missing: missing.map(page),
    })
  }
  return rows
}

const identity = (d: Draw) => JSON.stringify([d.owner, d.node])
export function packFrontier(choice: Choice, camera: Vec3) {
  const rows = choice.frontier ?? []
  if (rows.length > 65535 * 64)
    fail('farBudget', ['frontier'], 'Split the frontier into smaller regions.')
  const nodes = new Float32Array(Math.max(1, rows.length) * 8)
  const codes = new Map<Draw, number>()
  const replaced = new Set<string>()
  for (const [k, row] of rows.entries()) {
    nodes.set(
      [
        ...row.center.map((x, i) => x - camera[i]),
        row.radius,
        row.errorM,
        row.errorPx,
        Number(row.force),
        Number(row.children.length > 0),
      ],
      k * 8,
    )
    codes.set(row.parent, (k + 1) * 2)
    replaced.add(identity(row.parent))
    for (const child of row.children) {
      codes.set(child, (k + 1) * 2 + 1)
      replaced.add(identity(child))
    }
  }
  if (!nodes.every(Number.isFinite))
    fail('farBudget', ['frontier'], 'Node exceeds the GPU coordinate domain.')
  const draws = rows.length
    ? [...choice.draws.filter((d) => !replaced.has(identity(d))), ...codes.keys()]
    : choice.draws
  return { rows, nodes, codes, draws }
}

export const selectionSlot = slot('visibility.branch', {
  description: 'Give exactly one level ownership of each resident subtree.',
  signature: 'fn far_in_cut(i: u32) -> bool',
  fallback: 'return true;',
})
export function selectionFeature() {
  return feature(
    'visibility.branch.cut',
    { category: 'visibility', description: 'Bounded resident HLOD frontier with asynchronous demand.' },
    implementation(
      'select',
      { needs: ['compute', 'indirect'] },
      buffer('far.branches', {
        struct: 'FarBranch',
        fields: { sphere: 'vec4f', threshold: 'vec4f' },
        count: input('far.branchCount'),
      }),
      buffer('far.links', { struct: 'FarLink', fields: { code: 'u32' }, count: input('far.capacity') }),
      buffer('far.decisions', {
        struct: 'FarDecision',
        fields: { value: 'u32' },
        count: input('far.decisionCount'),
      }),
      pass.host('far.publishBranches', {
        operation: 'far.publishBranches',
        writes: [write('far.branches'), write('far.links')],
      }),
      pass.compute('far.select', {
        reads: [read('far.branches', { as: 'branches' })],
        writes: [write('far.decisions', { as: 'decisions' })],
        workgroups: [input('far.branchGroups'), 1, 1],
        uniforms: { num: u32(input('far.branchCount')) },
        program: wgsl`
       @compute @workgroup_size(64)
       fn main(@builtin(global_invocation_id) id:vec3u) {
         let k=id.x;
         if(k>=u.num){return;}
         if(k==0u){decisions[0].value=view.frame+1u;}
         let node=branches[k];
         let c=(view.view*vec4f(node.sphere.xyz,1.0)).xyz;
         let r=node.sphere.w;
         let depth_min=-c.z-r;
         let t=node.threshold;
         var expand=t.z>0.5;
         if(t.x>0.0){
           if(depth_min-t.x<=view.near){expand=true;}
           else{
             let stretch=length(vec2f(1.0)+(abs(c.xy)+vec2f(r))/depth_min);
             let error_px=stretch*t.x/((depth_min-t.x)*view.pixelAngle);
             expand=expand||error_px*1.000001>=t.y;
           }
         }
         decisions[k+1u].value=select(0u,select(2u,1u,t.w>0.5),expand);
       }`,
      }),
      pass.readback('far.readDecisions', { from: 'far.decisions', to: 'far.decisions' }),
      module('visibility.branch.select', {
        description: 'Parent bit zero or child bit one. Code two requests refinement and keeps parent.',
        fills: 'visibility.branch',
        reads: [read('far.links', { as: 'links' }), read('far.decisions', { as: 'decisions' })],
        code: wgsl`fn far_in_cut(i:u32)->bool{
       let bit=links[i].code;
       if(bit==0u){return true;}
       return (decisions[bit>>1u].value & 1u)==(bit & 1u);
     }`,
      }),
    ),
    implementation('direct', {}),
  )
}

export function readFrontier(values: Uint32Array, epoch: number, missing: readonly (readonly Page[])[]) {
  if (values[0] !== epoch || values.length < missing.length + 1) return
  const pages: Page[] = []
  let expanded = 0
  for (let n = 0; n < missing.length; n++) {
    switch (values[n + 1]) {
      case 0:
        break
      case 1:
        expanded++
        break
      case 2:
        pages.push(...missing[n])
        break
      default:
        return
    }
  }
  return { expanded, pages }
}
