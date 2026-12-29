import type { PlanFacts } from '../compile/facts'
import type { ResourceSize } from '../compile/types'
import type { Buffer, Id, Texture } from '../ir/types'
import { elementLayout } from '../shader/layout'
import { textureUsage, type ReadyPlan } from './program'
import type { SharedKeys } from './shared'
import type { StorageShape } from './storage'

/** One allocation of a plan and the resources that take turns in it. */
export type Room = Readonly<{
  key: string
  ids: readonly Id[]
  shared: boolean
  sceneVertices: boolean
  budget?: Buffer['budget']
  shape(size: ResourceSize): StorageShape
}>

/** Decides which resources of a plan get which storage. `retain` keeps them all apart. */
export function planRooms(
  { plan }: ReadyPlan,
  facts: PlanFacts,
  shared: SharedKeys,
  view: string,
  retain: boolean,
): readonly Room[] {
  const groups = new Map<string, Id[]>()
  for (const { resource, slot } of plan.resources) {
    const own = slot === null || retain ? resource.id : `slot:${slot}`
    const key = shared.resources.get(resource.id) ?? `view:${view}:${own}`
    groups.set(key, [...(groups.get(key) ?? []), resource.id])
  }
  return [...groups].map(([key, ids]) => {
    const all = ids.map((id) => facts.resources.get(id)!)
    const [{ resource, storage }] = all
    const label = ids.length > 1 ? key.slice(key.indexOf('slot:')) : ids[0]
    return {
      key,
      ids,
      shared: shared.resources.has(ids[0]),
      sceneVertices:
        ids.length === 1 &&
        ids[0] === 'scene.vertices' &&
        storage.copies === 1 &&
        resource.lifetime.kind === 'external' &&
        resource.lifetime.scope === 'world' &&
        all[0].writers.length === 1 &&
        all[0].writers.every((i) => {
          const writer = plan.passes[i].pass
          return writer.type === 'host' && writer.operation === 'scene.upload'
        }),
      budget: all.find((item) => item.resource.budget)?.resource.budget,
      shape:
        resource.kind === 'texture'
          ? textureShape(
              resource,
              label,
              storage.copies,
              all.map((item) => textureUsage(plan, item.resource as Texture)),
            )
          : bufferShape(
              resource,
              label,
              storage.copies,
              all.map((item) => (item.resource as Buffer).usage ?? []),
            ),
    }
  })
}

const textureShape =
  (texture: Texture, label: string, copies: number, usage: readonly ReturnType<typeof textureUsage>[]) =>
  (size: ResourceSize): StorageShape => {
    if (size.kind !== 'texture') throw new TypeError('A texture needs a texture size')
    const { width, height, depth, mips } = size
    return {
      kind: 'texture',
      copies,
      description: {
        label,
        format: texture.format,
        shape: texture.shape ?? '2d',
        width,
        height,
        depth,
        mips,
        store: usage.some((item) => item.store),
        render: usage.some((item) => item.render),
      },
    }
  }
function bufferShape(
  buffer: Buffer,
  label: string,
  copies: number,
  usages: readonly NonNullable<Buffer['usage']>[],
) {
  const { size: stride } = elementLayout(buffer.fields)
  const usage = [...new Set(usages.flat())].sort()
  return (size: ResourceSize): StorageShape => {
    if (size.kind !== 'buffer') throw new TypeError('A buffer needs a count')
    return {
      kind: 'buffer',
      copies,
      description: { label, bytes: size.count * stride, words: stride / 4, usage },
    }
  }
}
