import * as T from 'three/webgpu'
import {
  Fn,
  If,
  Loop,
  Return,
  atomicAdd,
  atomicMax,
  atomicStore,
  context,
  distance,
  dot,
  float,
  instanceIndex,
  localId,
  max,
  min,
  select,
  storage,
  transformNormal,
  uint,
  uintBitsToFloat,
  uniform,
  unpackUnorm2x16,
  uvec4,
  varying,
  vec3,
  vec4,
  vertexIndex,
  wgslFn,
  workgroupArray,
  workgroupBarrier,
  workgroupId,
} from 'three/tsl'
import { maxPageClusters } from './archive'
import { absent, clusterBounds, type Layout, type Occluded } from './packed'
import { PackedStream } from './stream'
import { PageSlots } from './slots'
import type { ReadRange } from './residency'

export type Placement = { variant: number; matrix: T.Matrix4; diameter: number }
const corners = 64 * 3
const groupSize = 128

// Inclusive Hillis-Steele scan in a workgroup. Read one half and write the
// other so no lane overwrites a value its neighbour is still reading.
function pagePrefix(count: T.Node<'uint'>) {
  // r187's WorkgroupInfoNode declaration omits its element accessor.
  const local = workgroupArray('uint', groupSize * 2) as unknown as {
    element(index: T.Node<'uint'>): T.Node<'uint'>
  }
  const lane = localId.x
  const sum = uint(0).toVar()
  sum.assign(count)
  local.element(lane).assign(sum)
  for (let step = 1; step < groupSize; step *= 2) {
    // TSL evaluates If bodies later. Capture this stage's banks by value.
    const base = (Math.log2(step) % 2) * groupSize
    workgroupBarrier()
    If(lane.greaterThanEqual(uint(step)), () => {
      sum.addAssign(local.element(lane.add(uint(base)).sub(uint(step))))
    })
    if (step * 2 < groupSize) local.element(lane.add(uint(groupSize - base))).assign(sum)
  }
  return sum
}
const bitValue = new Float32Array(1)
const bitPattern = new Uint32Array(bitValue.buffer)
function floatBits(x: number) {
  bitValue[0] = x
  return bitPattern[0]
}

// Each rank is one dispatch. A group reads all prerequisite decisions
// from earlier dispatches, never from another workgroup in the same pass.
export function traversalPlan(layout: Layout) {
  const { variants, pages, parents, ranks } = layout
  const levels = ranks.reduce((n, r) => Math.max(n, r + 1), 0)
  const stride = Math.max(...variants.map((v) => v.length))
  const clusterLimit = Math.max(
    ...variants.map((v) =>
      pages.slice(v.first, v.first + v.length).reduce((n, p) => n + p.children.length, 0),
    ),
  )
  const values = Array<number>(pages.length * 5).fill(0)
  const bounds = new Float32Array(pages.length * 4)
  const layers = variants.map(() => Array.from({ length: levels }, (): number[] => []))
  for (const [model, v] of variants.entries())
    for (let i = v.first; i < v.first + v.length; i++) {
      const p = pages[i]
      layers[model][ranks[i]].push(i)
      values[i * 5] = values.length
      values[i * 5 + 1] = parents[i].length
      values[i * 5 + 2] = p.children.length
      values[i * 5 + 3] = p.start
      values[i * 5 + 4] = floatBits(p.error)
      values.push(...parents[i], ...p.children)
      bounds.set(p.sphere, i * 4)
    }
  const steps = Array.from({ length: levels }, (_, level) => {
    const offset = values.length
    const width = Math.max(...layers.map((l) => l[level].length))
    for (const l of layers) for (let j = 0; j < width; j++) values.push(l[level][j] ?? absent)
    return { offset, width }
  })
  return { record: Uint32Array.from(values), bounds, stride, clusterLimit, steps }
}
const decodeNormal = wgslFn<[T.Node<'uint'>]>(`
fn decodeOctahedron(word: u32) -> vec3f {
  let p=unpack2x16unorm(word)*2.-1.;
  var n=vec3f(p,1.-abs(p.x)-abs(p.y));
  let t=max(0.,-n.z);
  n.x += select(t,-t,n.x>=0.);
  n.y += select(t,-t,n.y>=0.);
  return normalize(n);
}`)
function gpuStorage(array: Uint32Array | Float32Array, width = 1) {
  return new T.StorageBufferAttribute(array, width)
}

export function gpuPages(
  renderer: T.WebGPURenderer,
  layout: Layout,
  read: ReadRange,
  capacity: number,
  budget: number,
  concurrency: number,
  material: T.NodeMaterial,
  debug: boolean,
  invalidate: () => void,
  clip?: T.Vector4[],
) {
  const { bounds, record, stride, steps, clusterLimit } = traversalPlan(layout)
  const n = layout.pages.length
  const limit = Math.min(budget, n - layout.roots.length)
  // A single immobile scan has thousands of differently sized pages.
  // The small instanced crags retain their constant-stride cache.
  const pool = capacity === 1 && layout.variants.length === 1 ? new PageSlots(layout, limit) : undefined
  const heap = gpuStorage(
    new Uint32Array(pool?.words ?? (limit + layout.roots.length) * layout.slotWords),
  )
  // Tight bounds are in object space. Multiple placements of the same
  // scan can share them, but only an immobile scan can exclude a page
  // globally against terrain.
  if (clip && layout.variants.length !== 1)
    throw Error('Cluster visibility requires a single scan variant')
  const tight = clip ? gpuStorage(new Float32Array(clusterLimit * 4), 4) : undefined
  const clusters = tight ? storage(tight, 'vec4', clusterLimit).toReadOnly() : undefined
  let hidden: Occluded | undefined
  function recordBounds(id: number, words: Uint32Array) {
    if (!tight) return
    const page = layout.pages[id]
    clusterBounds(page, words, tight.array as Float32Array, hidden)
    tight.addUpdateRange(4 * page.start, 4 * page.children.length)
    tight.needsUpdate = true
  }
  const stream = new PackedStream(
    layout,
    read,
    limit,
    concurrency,
    (at, words, id) => {
      recordBounds(id, words)
      heap.array.set(words, at)
      heap.addUpdateRange(at, words.length)
      heap.needsUpdate = true
    },
    invalidate,
    pool
      ? {
          slots: pool,
          move(from, to, size) {
            heap.array.copyWithin(to, from, from + size)
            heap.addUpdateRange(to, size)
            heap.needsUpdate = true
          },
        }
      : undefined,
  )
  const table = gpuStorage(record),
    spheres = gpuStorage(bounds, 4)
  const matrices = gpuStorage(new Float32Array(capacity * 16), 16)
  const objects = gpuStorage(new Uint32Array(capacity * 4), 4)
  const slots = gpuStorage(stream.addresses)
  const state = gpuStorage(new Uint32Array(capacity * stride))
  // One word per (instance,page): 16-bit visible mask, 16-bit offset
  // within the group. Block totals become global bases in the second pass.
  if (maxPageClusters > 16 || groupSize * maxPageClusters > 65535)
    throw Error('DAG prefix packing overflow')
  const pageSlots = capacity * stride
  const spans = gpuStorage(new Uint32Array(pageSlots + Math.ceil(pageSlots / groupSize)))
  const ranges = storage(spans, 'uint', spans.array.length)
  const usedSlots = uniform(0, 'uint')
  const feedback = gpuStorage(new Uint32Array(n + 2))
  const args = new T.IndirectStorageBufferAttribute(new Uint32Array([corners, 0, 0, 0]), 1)
  const results = gpuStorage(new Uint32Array(capacity * clusterLimit * 4), 4)
  const meta = storage(table, 'uint', record.length).toReadOnly()
  const sphere = storage(spheres, 'vec4', n).toReadOnly()
  const world = storage(matrices, 'mat4', capacity).toReadOnly()
  const instances = storage(objects, 'uvec4', capacity).toReadOnly()
  const addresses = storage(slots, 'uint', n).toReadOnly()
  const marks = storage(state, 'uint', capacity * stride)
  const demand = storage(feedback, 'uint', n + 2).toAtomic()
  const indirect = storage(args, 'uint', 4).toAtomic()
  const visible = storage(results, 'uvec4', capacity * clusterLimit)
  const lens = uniform(new T.Vector4())
  const parallel = uniform(0)
  const planes = clip?.map((plane) => uniform(plane))
  // Test both the main and reflection frusta in the same rebased space.
  function inView(center: T.Node<'vec3'>, radius: T.Node<'float'>) {
    const point = vec4(center, 1)
    const inside = (start: number) => {
      let keep = dot(planes![start], point).greaterThanEqual(radius.negate())
      for (let k = 1; k < 6; k++)
        keep = keep.and(dot(planes![start + k], point).greaterThanEqual(radius.negate()))
      return keep
    }
    const primary = inside(0)
    return planes!.length === 12 ? primary.or(inside(6)) : primary
  }
  const width = uniform(1, 'uint'),
    offset = uniform(0, 'uint')
  const words = storage(heap, 'uint', stream.maxWords).toReadOnly()
  const reset = Fn(() => {
    atomicStore(demand.element(instanceIndex), uint(0))
    If(instanceIndex.equal(0), () => {
      atomicStore(indirect.element(0), uint(0))
      atomicStore(indirect.element(1), uint(0))
    })
  })()
    .compute(n + 2)
    .setName('Everlight DAG reset')
  const selectLevel = Fn(() => {
    const obj = instanceIndex.div(width).toVar()
    const info = instances.element(obj).toVar()
    const page = meta.element(offset.add(info.x.mul(width)).add(instanceIndex.mod(width))).toVar()
    If(page.equal(uint(absent)), () => {
      Return()
    })
    const slot = obj.mul(stride).add(page.sub(info.y)).toVar()
    const h = page.mul(5).toVar()
    const deps = meta.element(h.add(1)).toVar()
    const active = uint(1).toVar()
    If(deps.greaterThan(0), () => {
      const b = sphere.element(page).toVar()
      const c = world.element(obj).mul(vec4(b.xyz, 1)).xyz
      const d = uintBitsToFloat(info.w) as unknown as T.Node<'float'>
      const near = select(parallel.equal(1), float(1), max(0.001, distance(c, lens.xyz).sub(b.w.mul(d))))
      const error = uintBitsToFloat(meta.element(h.add(4))) as unknown as T.Node<'float'>
      const ratio = select(lens.w.equal(0), float(1e5), error.mul(d).mul(lens.w).div(near)).toVar()
      let refine = ratio.greaterThan(1)
      if (planes) {
        // The offline builder encloses the entire child subtree in each
        // page sphere. Outside both views retain the parent, never a hole.
        // Inflate for normalized u16 packing and rebased float precision.
        const radius = b.w
          .add(2 / 65535)
          .mul(d)
          .add(0.003)
        refine = refine.and(inView(c, radius))
      }
      If(refine, () => {
        atomicMax(demand.element(page), uint(min(1000000000, ratio.mul(4096))))
        If(addresses.element(page).equal(uint(absent)), () => {
          active.assign(uint(0))
        })
        Loop({ start: 0, end: deps, type: 'uint' }, ({ i }) => {
          const parent = meta.element(meta.element(h).add(i))
          const parentState = marks.element(obj.mul(stride).add(parent.sub(info.y)))
          active.assign(active.bitAnd(parentState))
        })
      }).Else(() => {
        active.assign(uint(0))
      })
    })
    marks.element(slot).assign(active)
  })()
    .compute(1)
    .setName('Everlight DAG traversal')
  // Compact in (instance, directory page, local cluster) order. Atomic
  // reservations scramble coplanar primitives between identical submissions.
  // Dispatch entire workgroups so padding lanes also reach every barrier.
  const classify = Fn(() => {
    const mask = uint(0).toVar()
    const size = uint(0).toVar()
    If(instanceIndex.lessThan(usedSlots), () => {
      const obj = instanceIndex.div(uint(stride)).toVar()
      const local = instanceIndex.mod(uint(stride)).toVar()
      const info = instances.element(obj).toVar()
      If(local.lessThan(info.z).and(marks.element(instanceIndex).notEqual(0)), () => {
        const h = info.y.add(local).mul(5).toVar()
        const links = meta
          .element(h)
          .add(meta.element(h.add(1)))
          .toVar()
        const count = meta.element(h.add(2)).toVar()
        Loop({ start: 0, end: count, type: 'uint' }, ({ i }) => {
          const child = meta.element(links.add(i)).toVar()
          const draw = uint(1).toVar()
          If(child.notEqual(uint(absent)), () => {
            draw.assign(uint(1).sub(marks.element(obj.mul(stride).add(child.sub(info.y)))))
          })
          if (clusters) {
            // Cull only after choosing a complete DAG cut. A hidden
            // cluster must never break dependencies on its neighbours.
            If(draw.notEqual(0), () => {
              const b = clusters.element(meta.element(h.add(3)).add(i)).toVar()
              const c = world.element(obj).mul(vec4(b.xyz, 1)).xyz
              const d = uintBitsToFloat(info.w) as unknown as T.Node<'float'>
              const r = b.w
                .add(2 / 65535)
                .mul(d)
                .add(0.003)
              draw.assign(select(b.w.greaterThanEqual(0).and(inView(c, r)), uint(1), uint(0)))
            })
          }
          mask.assign(mask.bitOr(draw.shiftLeft(i)))
          size.addAssign(draw)
        })
      })
    })
    const end = pagePrefix(size)
    If(instanceIndex.lessThan(usedSlots), () => {
      ranges.element(instanceIndex).assign(end.sub(size).shiftLeft(16).bitOr(mask))
    })
    If(localId.x.equal(uint(groupSize - 1)), () => {
      ranges.element(workgroupId.x.add(uint(pageSlots))).assign(end)
    })
  })()
    .computeKernel([groupSize])
    .setName('Everlight DAG masks')
  // One count per 128 pages. The largest survey model has 31 counts.
  const bases = Fn(() => {
    const total = uint(0).toVar()
    const blocks = usedSlots.add(groupSize - 1).div(uint(groupSize))
    Loop({ start: 0, end: blocks, type: 'uint' }, ({ i }) => {
      const address = i.add(uint(pageSlots))
      const count = ranges.element(address).toVar()
      ranges.element(address).assign(total)
      total.addAssign(count)
    })
    atomicStore(indirect.element(1), total)
    atomicStore(demand.element(n), total)
  })()
    .compute(1, [1])
    .setName('Everlight DAG offsets')
  const emit = Fn(() => {
    const range = ranges.element(instanceIndex).toVar()
    const mask = range.bitAnd(65535).toVar()
    If(mask.equal(0), () => {
      Return()
    })
    const obj = instanceIndex.div(uint(stride)).toVar()
    const page = instances
      .element(obj)
      .y.add(instanceIndex.mod(uint(stride)))
      .toVar()
    const h = page.mul(5).toVar()
    const address = addresses.element(page).toVar()
    const count = meta.element(h.add(2)).toVar()
    const block = instanceIndex.div(uint(groupSize)).add(uint(pageSlots))
    const at = ranges.element(block).add(range.shiftRight(16)).toVar()
    const total = uint(0).toVar()
    const largest = uint(0).toVar()
    Loop({ start: 0, end: count, type: 'uint' }, ({ i }) => {
      If(mask.shiftRight(i).bitAnd(1).notEqual(0), () => {
        visible.element(at).assign(uvec4(address, i, obj, meta.element(h.add(3)).add(i)))
        at.addAssign(uint(1))
        const faces = words.element(address.add(1).add(i)).bitAnd(255).toVar()
        total.addAssign(faces)
        If(faces.greaterThan(largest), () => {
          largest.assign(faces)
        })
      })
    })
    atomicAdd(demand.element(n + 1), total)
    atomicMax(indirect.element(0), largest.mul(3))
  })()
    .compute(1)
    .setName('Everlight DAG emit')
  const draw = storage(results, 'uvec4', capacity * clusterLimit)
    .toReadOnly()
    .element(instanceIndex)
  const source = draw.x
  const descriptor = words.element(source.add(1).add(draw.y))
  const triangle = vertexIndex.div(uint(3))
  const valid = triangle.lessThan(descriptor.bitAnd(255))
  const packed = words.element(
    source.add(descriptor.shiftRight(8)).add(select(valid, triangle, uint(0))),
  )
  const shift = vertexIndex.mod(uint(3)).mul(10)
  const index = select(valid, packed.shiftRight(shift).bitAnd(1023), uint(0))
  const address = source.add(words.element(source)).add(index.mul(4))
  const xy = unpackUnorm2x16(words.element(address)) as unknown as T.Node<'vec2'>
  const z = float(words.element(address.add(1)).bitAnd(65535)).div(65535)
  const position = vec3(xy, z).sub(0.5)
  const normal = decodeNormal(words.element(address.add(2))) as T.Node<'vec3'>
  const uv = unpackUnorm2x16(words.element(address.add(3))) as unknown as T.Node<'vec2'>
  const matrix = world.element(draw.z)
  const attrs: Record<string, T.Node> = {
    position: varying(matrix.mul(vec4(position, 1)).xyz),
    normal: varying(transformNormal(normal, matrix)),
    uv: varying(uv),
  }
  material.contextNode = context({ getAttribute: (key: string) => attrs[key] ?? null })
  if (debug) {
    const color = varying(
      vec3(
        float(draw.w.mul(47).mod(89)).div(89),
        float(draw.w.mul(83).mod(97)).div(97),
        float(draw.w.mul(53).mod(73)).div(73),
      ),
    )
    material.fragmentNode = vec4(color.add(0.15), 1)
  }
  const geometry = new T.BufferGeometry()
  const dummy = new T.BufferAttribute(new Float32Array(corners * 3), 3)
  geometry.setAttribute('position', dummy)
  geometry.setAttribute('normal', dummy)
  geometry.setAttribute('uv', new T.BufferAttribute(new Float32Array(corners * 2), 2))
  geometry.setIndirect(args)
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  mesh.raycast = () => {}
  mesh.name = 'Everlight streamed clusters'
  let version = -1,
    closed = false
  const used = [heap, table, spheres, matrices, objects, slots, state, spans, feedback, args, results]
  if (tight) used.push(tight)
  const stats = {
    drawn: 0,
    triangles: 0,
    readbacks: 0,
    heap: heap.array.byteLength,
    allocated: used.reduce((s, a) => s + a.array.byteLength, 0),
  }
  function submit(rows: Placement[], eye: T.Vector3, origin: T.Vector3, focalOverError: number, orthographic = false) {
    if (rows.length > capacity || closed) throw Error('Invalid DAG instance count')
    const m = matrices.array,
      o = objects.array
    for (const [i, row] of rows.entries()) {
      const { variant, matrix, diameter } = row
      const v = layout.variants[variant]
      matrix.toArray(m, i * 16)
      m[i * 16 + 12] = matrix.elements[12] - origin.x
      m[i * 16 + 13] = matrix.elements[13] - origin.y
      m[i * 16 + 14] = matrix.elements[14] - origin.z
      o[i * 4] = variant
      o[i * 4 + 1] = v.first
      o[i * 4 + 2] = v.length
      o[i * 4 + 3] = floatBits(diameter)
    }
    if (rows.length) {
      matrices.addUpdateRange(0, rows.length * 16)
      objects.addUpdateRange(0, rows.length * 4)
      matrices.needsUpdate = objects.needsUpdate = true
    }
    if (version !== stream.revision) {
      slots.needsUpdate = true
      version = stream.revision
    }
    parallel.value = Number(orthographic)
    lens.value.set(eye.x - origin.x, eye.y - origin.y, eye.z - origin.z, focalOverError)
    renderer.compute(reset)
    if (rows.length) {
      for (const step of steps) {
        width.value = step.width
        offset.value = step.offset
        selectLevel.count = step.width * rows.length
        renderer.compute(selectLevel)
      }
      usedSlots.value = stride * rows.length
      renderer.compute(classify, [Math.ceil(usedSlots.value / groupSize), 1, 1])
      renderer.compute(bases)
      emit.count = usedSlots.value
      renderer.compute(emit)
    }
    mesh.visible = !!rows.length
  }
  async function readDemand() {
    const scores = new Uint32Array(await renderer.getArrayBufferAsync(feedback))
    if (!closed) {
      stats.drawn = scores[n]
      stats.triangles = scores[n + 1]
      stats.readbacks++
    }
    return scores
  }
  return {
    mesh,
    stream,
    submit,
    readDemand,
    stats,
    capacity,
    exclude(test: Occluded) {
      if (!tight || capacity !== 1) throw Error('Static cluster visibility is disabled')
      const pages: number[] = []
      for (let i = 0; i < n; i++)
        if (layout.parents[i].length && test(...layout.pages[i].sphere)) pages.push(i)
      stream.exclude(pages)
      hidden = test
      // The initial upload precedes the terrain fit. Its addresses are pinned.
      for (const id of layout.roots)
        recordBounds(id, (heap.array as Uint32Array).subarray(stream.addresses[id]))
      return pages.length
    },
    // The shadow and picking proxy uses only permanently pinned pages.
    // This is the already validated upload source, never a GPU readback.
    roots() {
      return layout.roots.map((id) => {
        const at = stream.addresses[id]
        return (heap.array as Uint32Array).subarray(at, at + layout.pages[id].size / 4)
      })
    },
    async inspect() {
      const indirect = new Uint32Array(await renderer.getArrayBufferAsync(args))
      if (!indirect[1]) return { indirect, visible: new Uint32Array(0) }
      const visible = new Uint32Array(await renderer.getArrayBufferAsync(results))
      return { indirect, visible: visible.slice(0, indirect[1] * 4) }
    },
    dispose() {
      closed = true
      stream.dispose()
      reset.dispose()
      selectLevel.dispose()
      classify.dispose()
      bases.dispose()
      emit.dispose()
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      for (const attribute of used) attribute.dispose()
    },
  }
}
