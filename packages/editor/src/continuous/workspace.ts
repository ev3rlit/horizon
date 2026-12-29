import { z } from 'zod'
import { defineWorkspace, workspaceSchema } from '../model/workspace'
import type { SurfaceAnchor } from './surfaces'
import type { SpatialInk } from './spatialInk'

const slots = ['play', 'level', 'model', 'attributes'] as const
export type Slot = (typeof slots)[number]
const tool = z.enum(slots)
const arrow = z.tuple([tool, tool])
const schema = z.strictObject({
  layout: workspaceSchema,
  follows: z.array(arrow).max(12),
  pin: z.strictObject({ event: z.literal('e1'), revision: z.int().nonnegative() }),
})
export type Desk = z.infer<typeof schema>
export type Link = Desk['follows'][number]

/** A workspace stores tool references, never an open document or the authority to edit it. */
export function desk(follow = true, revision = 100): Desk {
  const layout = defineWorkspace({
    version: 1,
    id: 'passage',
    documents: { a: 'facility/main', b: 'facility/branch' },
    objects: slots.map((id) =>
      id === 'attributes'
        ? { id, kind: 'inspector', document: 'a', target: { kind: 'feature', id: 'east' } }
        : { id, kind: 'viewport', document: id === 'play' ? 'a' : 'b', selectionScope: id },
    ),
    layout: {
      kind: 'canvas',
      children: slots.map((id, i) => ({
        position: [(i % 2) * 660, Math.floor(i / 2) * 380],
        size: [640, 360],
        content: { ref: id },
      })),
    },
  })
  return { layout, follows: follow ? [['level', 'model']] : [], pin: { event: 'e1', revision } }
}

export function restoreDesk(input: unknown, available: readonly Slot[] = slots) {
  const spec = schema.parse(input)
  const ws = defineWorkspace(spec.layout)
  const template = desk()
  if (
    ws.id !== template.layout.id ||
    JSON.stringify(ws.documents) !== JSON.stringify(template.layout.documents) ||
    ws.objects.length !== slots.length ||
    ws.objects.some(
      (t) => JSON.stringify(template.layout.objects.find((o) => o.id === t.id)) !== JSON.stringify(t),
    )
  )
    throw Error('workspace.tool')
  const links = new Map<Slot, Slot>()
  for (const [from, to] of spec.follows) {
    if (to === 'attributes' || links.has(to)) throw Error('workspace.input')
    let upstream: Slot | undefined = from
    while (upstream) {
      if (upstream === to) throw Error('workspace.cycle')
      upstream = links.get(upstream)
    }
    links.set(to, from)
  }
  const missing = slots.filter((k) => !available.includes(k))
  const unresolved = spec.follows.filter((link) => link.some((k) => missing.includes(k)))
  return { spec, missing, unresolved }
}

/** Collapse shared stores before propagating once along each downstream edge. */
export function selectTools(spec: Desk, source: Slot, event: string, shared: readonly Slot[] = []) {
  const selected = new Map<Slot, string>()
  const visit = (slot: Slot) => {
    if (selected.has(slot) || slot === 'attributes') return
    selected.set(slot, event)
    if (shared.includes(slot)) shared.forEach(visit)
    for (const [from, to] of spec.follows) if (from === slot) visit(to)
  }
  visit(source)
  return selected
}

export type Camera = {
  yaw: number
  time: number
  tool: 'model' | 'placement' | 'play'
  selection: string
}
export function pointOnScreen(
  [x, y]: readonly number[],
  [w, h]: readonly number[],
  [width, height]: readonly number[],
) {
  const unit = Math.min(width / w, height / h)
  return [(width - w * unit) / 2 + x * w * unit, (height - h * unit) / 2 + y * h * unit]
}
export function localAnchor(
  [x, y, z]: readonly number[],
  angle: number,
  [dx, dy, dz]: readonly number[],
) {
  return [
    dx + x * Math.cos(angle) + z * Math.sin(angle),
    dy + y,
    dz + z * Math.cos(angle) - x * Math.sin(angle),
  ]
}

export type ScreenPoint = readonly [number, number]
export type Frame = Readonly<{
  host: string
  branch: string
  owner: number
  revision: number
  view: string
  device: number
  serial: number
  frame: number
  tick: number
  material: string
  size: ScreenPoint
  projection: readonly number[]
  camera: readonly number[]
  pose?: Readonly<import('./tour').Pose>
  passage?: Readonly<{ wing: 'east' | 'west'; yaw: number }>
}>
/** One display receipt per physical surface. Equality of serial numbers is insufficient. */
export function presentation(host: string, branch: string, view: string, owner: number) {
  let device = 1,
    serial = 0,
    current: Frame | undefined
  const invalidate = () => {
    ++device
    current = undefined
  }
  return {
    stage() {
      const ticket = { host, branch, view, owner, device, serial: ++serial }
      return (data: Omit<Frame, keyof typeof ticket>) => {
        if (ticket.device !== device || ticket.serial !== serial || current?.serial === ticket.serial)
          return
        return (current = Object.freeze({ ...data, ...ticket }))
      }
    },
    accepts: (frame: Frame, revision: number) => current === frame && frame.revision === revision,
    invalidate,
    get current() {
      return current
    },
  }
}
export type Target = Readonly<{
  birth: string
  wing: 'east' | 'west'
  part: string
  surface: string
  instance: string
  triangle: number
  asset: string
  call: string
  arg: string
  sourceArg: string
  local: readonly number[]
}>
export type Hit = { distance: number; target?: Target }
export function closest(hits: readonly Hit[]) {
  const z = Math.min(...hits.map((h) => h.distance))
  const group = hits.filter((h) => Math.abs(h.distance - z) <= 1e-5)
  if (group.some((h) => !h.target)) return []
  return [
    ...new Map(
      group.map(({ target: t }) => [JSON.stringify([t!.birth, t!.instance, t!.surface]), t!]),
    ).values(),
  ]
}
export type TimeSpan = { clock: string; start: number; end: number }
export type Feedback = Readonly<{
  id: string
  intent: string
  author: string
  frame: Frame
  target?: Target
  anchor?: SurfaceAnchor
  ink?: SpatialInk
  line?: readonly ScreenPoint[]
  span?: TimeSpan
  /** Explicitly saved personal feedback stays available until deletion. */
  expires: number | null
}>
export function available(note: Feedback, now: number) {
  return note.expires === null || now < note.expires
}
export function during(span: TimeSpan | undefined, clock: string, tick: number) {
  return !span || (span.clock === clock && tick >= span.start && tick < span.end)
}
export function projectNote(
  note: Feedback,
  user: string,
  births: readonly string[],
  now: number,
  candidates?: readonly string[],
) {
  const { target, id, author } = note
  if (user !== author) return
  const retained = available(note, now)
  if (note.ink) return { id, status: 'space', ink: retained ? note.ink : undefined }
  if (note.anchor) return { id, status: 'surface', anchor: retained ? note.anchor : undefined }
  if (!target) return { id, status: 'screen', line: retained ? note.line : undefined }
  const status = !births.includes(target.birth)
    ? 'deleted'
    : candidates === undefined || candidates.length === 1
      ? 'linked'
      : candidates.length
        ? 'ambiguous'
        : 'placement'
  return {
    id,
    status,
    choices: status === 'ambiguous' ? candidates : undefined,
    field: status === 'linked' ? target.arg : undefined,
    original: retained ? note.frame : undefined,
  }
}
