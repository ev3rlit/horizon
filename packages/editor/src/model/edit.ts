import { gameEdit, applyGame } from '../panels/game'
import { z } from 'zod'
import { attempt, EngineFault, issue, type SourcePath } from '../../../../src/engine/result'
import { defineWorld, worldSchema, type World } from '../../../../src/engine/world'
import { setKey } from '../../../../src/engine/shot'
import { id as identifier, ruleSchema } from '../../../../src/engine/composition/schema'
import { limits } from '../../../../src/engine/limits'
import { applyParameter, parameterSchema } from './parameters'
import { anchorName } from './position'
import type { Tool } from './workspace'

export interface DocumentState {
  id: string
  revision: number
  world: World
}

export function resolveTarget(tool: Tool, selections: Readonly<Record<string, string>>) {
  if (tool.kind !== 'inspector') return
  const { target } = tool
  return target.kind === 'feature' ? target.id : selections[tool.document + '/' + target.scope]
}

export const fields = {
  height: ['높이', 'm', limits.length],
  width: ['폭', 'm', limits.length],
  yaw: ['회전', '°', limits.azimuth],
  radius: ['반지름', 'm', limits.length],
  tilt: ['기울기', '°', limits.azimuth],
  segments: ['분할 수', '개', limits.segments],
  pylon: ['주탑 높이', 'm', limits.length],
  spans: ['경간 수', '개', limits.spans],
} as const
export type Property = keyof typeof fields
const feature = worldSchema.shape.architecture.shape.features.element
const base = { document: z.string(), revision: z.int().nonnegative() }
const target = { ...base, id: feature.options[0].shape.id.unwrap() }
export const fieldSchema = z.strictObject({
  kind: z.literal('field'),
  ...target,
  property: z.enum(Object.keys(fields) as [Property, ...Property[]]),
  unit: z.string(),
  value: z.number(),
})
export type Field = z.infer<typeof fieldSchema>
export const worldCommand = z.discriminatedUnion('kind', [
  fieldSchema,
  parameterSchema,
  z.strictObject({ kind: z.literal('game'), ...base, change: gameEdit }),
  z.strictObject({
    kind: z.literal('keyframe'),
    ...base,
    at: z.number(),
    pose: worldSchema.shape.camera.element.omit({ at: true }),
  }),
  z.strictObject({ kind: z.literal('removeKey'), ...base, at: z.number() }),
  z.strictObject({
    kind: z.literal('simulation'),
    ...base,
    enabled: z.boolean(),
    intensity: z.number().min(0).max(2),
  }),
  z.strictObject({
    kind: z.literal('rule'),
    ...base,
    owner: identifier,
    rule: identifier,
    value: ruleSchema,
  }),
  z.strictObject({ kind: z.literal('replace'), ...base, world: z.unknown() }),
  z.strictObject({ kind: z.literal('append'), ...base, feature: feature }),
  z.strictObject({ kind: z.literal('copyFeature'), ...target, as: target.id }),
  z.strictObject({
    kind: z.literal('translate'),
    ...target,
    by: z.tuple([z.number(), z.number(), z.number()]),
    unit: z.string(),
  }),
  z.strictObject({ kind: z.literal('remove'), ...target }),
])
export type WorldCommand = z.infer<typeof worldCommand>

export function beginField({ id: document, revision }: DocumentState, id: string, property: Property) {
  return { kind: 'field' as const, document, revision, id, property, unit: fields[property][1] }
}

export function reject(code: string, path: SourcePath, message: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path, message }))
}

export function planWorld(base: DocumentState, changes: readonly WorldCommand[]) {
  return attempt(
    () => {
      const edits = z.array(worldCommand).min(1).max(256).parse(changes)
      let world = structuredClone(base.world)
      for (const edit of edits) {
        const path =
          'id' in edit
            ? ['architecture', 'features', edit.id, ...(edit.kind === 'field' ? [edit.property] : [])]
            : edit.kind === 'game'
              ? ['simulation', 'game', 'entities']
              : edit.kind === 'parameter'
                ? edit.path.split('.')
                : edit.kind === 'append'
                  ? ['architecture', 'features']
                  : edit.kind === 'rule'
                    ? ['simulation', 'game', 'entities', edit.owner, 'rules', edit.rule]
                    : edit.kind === 'simulation'
                      ? ['simulation']
                      : 'at' in edit
                        ? ['camera', edit.at]
                        : ['world']
        const items = world.architecture.features
        if (edit.document !== base.id)
          reject('document.mismatch', path, '편집을 시작한 문서가 다릅니다.')
        const index = 'id' in edit ? items.findIndex((f) => f.id === edit.id) : -1
        if ('id' in edit && index < 0)
          reject('feature.missing', path, '대상이 사라졌습니다. 삭제를 취소하거나 초안을 버리세요.')
        if (edit.kind === 'translate') path.push(anchorName(items[index]))
        if (edit.revision !== base.revision)
          reject('revision.conflict', path, '문서가 변경되었습니다. 현재 값과 초안을 비교하세요.')
        if (edit.kind === 'game') {
          applyGame(world, edit.change)
          continue
        }
        if (edit.kind === 'keyframe' || edit.kind === 'removeKey') {
          const track = world.camera
          if (edit.kind === 'keyframe') {
            if (edit.at < 0 || edit.at > track.at(-1)!.at)
              reject('camera.range', path, '카메라 경로의 시간 범위를 벗어났습니다.')
            setKey(track, edit.at, edit.pose)
          } else {
            const key = track.findIndex((k) => k.at === edit.at)
            if (key < 0) reject('camera.missing', path, '키를 찾을 수 없습니다.')
            if (key === 0 || key === track.length - 1)
              reject('camera.endpoint', path, '시작 키와 종료 키는 지울 수 없습니다.')
            track.splice(key, 1)
          }
          continue
        }
        if (edit.kind === 'simulation' || edit.kind === 'rule') {
          const sim = world.simulation
          if (!sim) reject('simulation.missing', path, '이 월드에는 시뮬레이션이 없습니다.')
          if (edit.kind === 'simulation') {
            sim.enabled = edit.enabled
            sim.intensity = edit.intensity
          } else {
            const owner = sim.game.entities.find((t) => t.id === edit.owner)
            const index = owner?.rules.findIndex((r) => r.id === edit.rule) ?? -1
            if (!owner || index < 0) reject('rule.missing', path, '수정할 규칙이 사라졌습니다.')
            if (edit.value.id !== edit.rule) reject('rule.identity', path, '규칙 ID를 유지하세요.')
            owner.rules[index] = edit.value
          }
          continue
        }
        if (edit.kind === 'replace') {
          world = structuredClone(defineWorld(edit.world))
          continue
        }
        if (edit.kind === 'parameter') {
          applyParameter(world, edit)
          continue
        }
        if (edit.kind === 'append') {
          if (!edit.feature.id) reject('feature.id', path, '새 구조물에는 ID가 필요합니다.')
          items.push(edit.feature)
          continue
        }
        if (edit.kind === 'copyFeature') {
          if (items.some((f) => f.id === edit.as))
            reject('feature.duplicate', [...path, 'id'], '이미 사용한 구조물 ID입니다.')
          items.push({ ...structuredClone(items[index]), id: edit.as })
          continue
        }
        if (edit.kind === 'translate') {
          if (edit.unit !== 'm') reject('unit.mismatch', path, '위치 이동은 m 단위를 사용합니다.')
          const item = items[index]
          const points =
            item.kind === 'spire' ? [item.base] : item.kind === 'halo' ? [item.center] : item.path
          const vector = feature.options[0].shape.path.element
          for (const [i, point] of points.entries()) {
            for (const axis of [0, 1, 2] as const) point[axis] += edit.by[axis]
            const valid = vector.safeParse(point)
            if (!valid.success) {
              const axis = Number(valid.error.issues[0].path[0])
              reject(
                'position.range',
                [...path, ...(item.kind === 'viaduct' ? [i] : []), axis],
                'XYZ'[axis] + ' 좌표가 월드에서 허용한 m 단위 범위를 벗어났습니다.',
              )
            }
          }
          continue
        }
        if (edit.kind === 'remove') {
          items.splice(index, 1)
          continue
        }
        const item = items[index]
        if (!Object.hasOwn(item, edit.property))
          reject('field.missing', path, '지원하지 않는 속성입니다.')
        const [, unit, range] = fields[edit.property]
        if (edit.unit !== unit) reject('unit.mismatch', path, unit + ' 단위가 필요합니다.')
        if (
          edit.value < range.min ||
          edit.value > range.max ||
          (range.whole && !Number.isInteger(edit.value))
        )
          reject(
            'field.range',
            path,
            range.min + ' ~ ' + range.max + ' ' + unit + (range.whole ? ' 정수' : '') + '를 입력하세요.',
          )
        Object.assign(item, { [edit.property]: edit.value })
      }
      return { ...base, revision: base.revision + 1, world: defineWorld(world) }
    },
    'validation',
    'world.invalid',
  )
}
