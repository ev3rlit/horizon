import { declarationSource } from '../../../../src/engine/authoring'
import {
  component as componentSchema,
  operationOptions,
  ruleSchema,
  type Component,
  type Rule,
} from '../../../../src/engine/composition/schema'
import * as dsl from '../../../../src/engine/composition/dsl'
import { isNumeric, type FieldDescription } from '../../../../src/engine/composition/model'
import { EngineFault, attempt, issue } from '../../../../src/engine/result'
import type { DocumentState } from '../model/edit'
import { formFromRule, ruleFromForm, gameCommand, numeric, type GameEdit, type RuleForm } from './game'

type ComponentForm = {
  kind: 'component'
  owner: string
  name: string
  replace?: string
  original?: Component
  mode: 'initial' | 'derive' | 'source'
  initial: string
  min: string
  max: string
  field: string
  operator: 'add' | 'multiply' | 'divide' | 'min' | 'max'
  operand: string
  source: string
  range?: { min?: number; max?: number }
}
type RuleDraft = { kind: 'rule'; owner: string; replace?: string; source?: string; form: RuleForm }
export type GameForm =
  | ComponentForm
  | {
      kind: 'initial'
      owner: string
      field: FieldDescription
      initial: string
      template?: string
      range?: { min?: number; max?: number }
    }
  | RuleDraft
  | { kind: 'entity'; copy?: string; name: string }
  | { kind: 'delete'; edit: GameEdit; label: string }
export type FormDraft = { id: string; revision: number; form: GameForm }
export function componentForm(owner: string, original?: Component): ComponentForm {
  const common = original?.kind === 'component' ? original : undefined
  return {
    kind: 'component',
    owner,
    name: original?.id ?? '',
    ...(original && { original, replace: original.id }),
    mode: original?.kind === 'derive' ? 'source' : 'initial',
    initial: String(common?.initial ?? 0),
    min: String(common?.bounds?.min ?? ''),
    max: String(common?.bounds?.max ?? ''),
    field: '',
    operator: 'add',
    operand: '1',
    source: original ? JSON.stringify(original, null, 2) : '',
  }
}
export function ruleDraft(owner: string, field: string, original?: Rule): RuleDraft {
  const visual = original && formFromRule(original)
  const form: RuleForm = visual ?? {
    id: original?.id ?? '',
    event: '',
    field,
    operation: 'subtract',
    amount: '1',
    condition: 'always',
    threshold: '0',
  }
  return {
    kind: 'rule',
    owner,
    form,
    ...(original && {
      replace: original.id,
      ...(!visual && { source: JSON.stringify(original, null, 2) }),
    }),
  }
}
function parse(text: string) {
  const value = declarationSource(text, 'json').read()
  if (!value.ok) throw new EngineFault(value.error)
  return value.value
}
export function componentValue(form: ComponentForm) {
  if (form.range && form.mode === 'initial') {
    const n = numeric(form.initial, ['initial'])
    if (n < (form.range.min ?? -Infinity) || n > (form.range.max ?? Infinity))
      throw new EngineFault(
        issue('control.range', {
          phase: 'validation',
          path: ['initial'],
          message:
            '입력 범위를 확인하세요. ' + (form.range.min ?? '−∞') + ' ~ ' + (form.range.max ?? '∞'),
        }),
      )
  }
  if (form.mode === 'source') return componentSchema.parse(parse(form.source))
  const value =
    form.mode === 'initial'
      ? dsl.component(
          form.name,
          numeric(form.initial, ['initial']),
          form.min || form.max
            ? dsl.bounds(numeric(form.min, ['bounds', 'min']), numeric(form.max, ['bounds', 'max']))
            : undefined,
        )
      : dsl.derive(
          form.name,
          {
            add: dsl.add,
            multiply: dsl.multiply,
            divide: dsl.divide,
            min: dsl.minimum,
            max: dsl.maximum,
          }[form.operator](dsl.ref(form.field), numeric(form.operand, ['value', 'right'])),
        )
  return componentSchema.parse({ ...value, ...(form.original?.port && { port: form.original.port }) })
}
export function ruleValue(form: RuleDraft) {
  return form.source !== undefined ? ruleSchema.parse(parse(form.source)) : ruleFromForm(form.form)
}
export function formEdit(form: GameForm): GameEdit {
  switch (form.kind) {
    case 'initial': {
      const {
        field: { ref, schema },
        owner,
        initial,
        range,
        template,
      } = form
      const value = isNumeric(schema)
        ? numeric(initial, ['initial'])
        : schema.type === 'boolean' || schema.type === 'map' || schema.type === 'array'
          ? operationOptions.parse(parse(initial))
          : initial
      if (
        typeof value === 'number' &&
        (value < (range?.min ?? -Infinity) || value > (range?.max ?? Infinity))
      )
        throw new EngineFault(
          issue('control.range', {
            phase: 'validation',
            path: ['initial'],
            message: '입력 범위를 확인하세요.',
          }),
        )
      return {
        kind: 'initial',
        target: dsl.ref(owner, ref.component, ...(ref.path ?? [])),
        value,
        ...(template && { template }),
      }
    }
    case 'entity':
      return form.copy
        ? { kind: 'copy', owner: form.copy, name: form.name }
        : { kind: 'create', name: form.name }
    case 'delete':
      return form.edit
    case 'component':
      return {
        kind: 'component',
        owner: form.owner,
        value: componentValue(form),
        ...(form.replace && { replace: form.replace }),
      }
    case 'rule':
      return {
        kind: 'rule',
        owner: form.owner,
        value: ruleValue(form),
        ...(form.replace && { replace: form.replace }),
      }
  }
}
export const resolveForm = (draft: FormDraft) =>
  attempt(() => gameCommand(draft, formEdit(draft.form)), 'validation', 'game.form')
export const draftFor = (
  { id, revision }: Pick<DocumentState, 'id' | 'revision'>,
  form: GameForm,
): FormDraft => ({ id, revision, form })
