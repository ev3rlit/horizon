import { reject } from '../model/edit'
import { validateProperties, type PanelDefinition, type Values } from './definition'

// Raw input can be incomplete. Keep it off the workspace, including while
// docking, and merge only the keys the author actually edited.
export type SettingDraft = {
  original: Values
  inputs: Record<string, string | boolean>
}

export function resolveSettings(def: PanelDefinition, values: Values, draft: SettingDraft) {
  const next = { ...values }
  for (const [name, raw] of Object.entries(draft.inputs)) {
    const path = [def.id, 'properties', name]
    if (values[name] !== draft.original[name])
      reject(
        'settings.conflict',
        path,
        '편집 중 속성이 변경됐습니다. 취소 후 새 값에서 다시 시작하세요.',
      )
    const prop = def.properties.find((p) => p.id === name)
    if (!prop || def.inputs.some((p) => p.id === name) || name === 'scope')
      reject('settings.invalid', path, '패널의 편집 가능한 속성을 선택하세요.')
    if (prop.type === 'number') {
      if (typeof raw !== 'string' || !raw.trim() || !Number.isFinite(Number(raw)))
        reject('settings.number', path, '유효한 숫자를 입력하세요.')
      const value = Number(raw)
      if ((prop.min !== undefined && value < prop.min) || (prop.max !== undefined && value > prop.max))
        reject(
          'settings.range',
          path,
          '입력 범위를 확인하세요. ' + (prop.min ?? '−∞') + ' ~ ' + (prop.max ?? '∞'),
        )
      next[name] = value
    } else next[name] = raw
  }
  return validateProperties(def, next, [def.id])
}
