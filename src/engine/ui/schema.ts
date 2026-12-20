import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, errorCode, issue } from '../result.js'
import { signalSchema, type Signal } from '../signals/schema.js'
import { quantitySchema, type Quantity } from '../units/index.js'
import { channel, type Channel } from '../composition/frame.js'
import { id, referenceSchema, type Ref } from '../composition/schema.js'

const binding = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('frame'), path: channel }),
  referenceSchema.required({ entity: true }).extend({ kind: z.literal('state') }),
])
export type ValueBinding = z.infer<typeof binding>
export const frameValue = (path: Channel): ValueBinding => ({ kind: 'frame', path })
export function stateValue(target: Ref): ValueBinding {
  if (!target.entity)
    throw new EngineFault(issue('ui.entity', { phase: 'validation', path: ['entity'] }))
  return { ...target, kind: 'state', entity: target.entity }
}
const tone = z.enum(['primary', 'secondary', 'accent', 'warning'])
const label = z.string().trim().min(1).max(120)
const spacing = z.number().min(0).max(64)
const base = { id: id.optional() }
const panel = z.strictObject({
  kind: z.literal('panel'),
  id,
  space: z.literal('screen').optional(),
  anchor: z.enum(['top-right', 'top-left', 'bottom-left', 'bottom-right']).optional(),
  width: z.number().min(120).max(720).optional(),
  gap: spacing.optional(),
  padding: spacing.optional(),
})
const stack = z.strictObject({
  kind: z.literal('stack'),
  ...base,
  direction: z.enum(['vertical', 'horizontal']).optional(),
  gap: spacing.optional(),
  padding: spacing.optional(),
})
const button = z.strictObject({
  kind: z.literal('button'),
  id,
  label,
  command: errorCode.optional(),
  disabled: z.boolean().optional(),
  expanded: z.boolean().optional(),
  tone: tone.optional(),
})
const text = z.strictObject({
  kind: z.literal('text'),
  ...base,
  value: z.union([z.string().max(512), binding]),
  format: z.enum(['percent', 'number']).optional(),
  announce: z.enum(['polite', 'assertive']).optional(),
  align: z.enum(['start', 'end', 'center']).optional(),
  tone: tone.optional(),
  weight: z.enum(['regular', 'bold']).optional(),
})
export type Rotation = Quantity<'deg' | 'rad'> | Signal<'deg' | 'rad'>
const rotation = z.discriminatedUnion('kind', [
  quantitySchema.extend({ unit: z.enum(['deg', 'rad']) }),
  signalSchema,
])
const icon = z.strictObject({
  kind: z.literal('icon'),
  ...base,
  rotation: rotation.optional(),
  motion: z.enum(['essential', 'decorative']).optional(),
  path: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 ,.\n-]+$/),
  tone: tone.optional(),
})
const progress = z.strictObject({
  kind: z.literal('progress'),
  id,
  label,
  value: z.union([binding, z.number()]),
  max: z.number().positive().optional(),
  tone: tone.optional(),
})
export const widgetSchema = z.discriminatedUnion('kind', [panel, stack, button, text, icon, progress])
export type Widget = z.infer<typeof widgetSchema>
export type Group = Extract<Widget, { kind: 'panel' | 'stack' | 'button' }>
export type UINode = (Group & { children: UINode[] }) | Exclude<Widget, Group>
export type UI = UINode[]
const children: z.ZodType<UINode[]> = z.lazy(() => z.array(child).max(256))
const child: z.ZodType<UINode> = z.discriminatedUnion('kind', [
  stack.extend({ children }),
  button.extend({ children }),
  text,
  icon,
  progress,
])
export const uiSchema = z
  .array(panel.extend({ children }))
  .max(32)
  .superRefine((panels, ctx) => {
    const ids = new Set<string>()
    let count = 0
    function check(node: UINode, path: (string | number)[], interactive: boolean) {
      if (++count > 4096) {
        if (count === 4097)
          ctx.addIssue({ code: 'custom', path, message: '한 화면에 노드가 너무 많습니다.' })
        return
      }
      if (node.id) {
        if (ids.has(node.id))
          ctx.addIssue({ code: 'custom', path: [...path, 'id'], message: '중복된 UI 식별자입니다.' })
        ids.add(node.id)
      }
      if (interactive && node.kind === 'button')
        ctx.addIssue({ code: 'custom', path, message: '버튼을 중첩할 수 없습니다.' })
      if ('children' in node)
        node.children.forEach((item, i) =>
          check(item, [...path, 'children', i], interactive || node.kind === 'button'),
        )
    }
    panels.forEach((node, i) => check(node, [i], false))
  })
export function readUI(source: unknown): UI {
  checkTree(source)
  return freeze(uiSchema.parse(source))
}
export const readUIResult = (source: unknown) =>
  attempt(() => readUI(source), 'validation', 'ui.invalid')
