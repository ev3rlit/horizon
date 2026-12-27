/** Data for the standard canvas tools. Executable renderers stay in the editor host. */
import type { Tool, Pair } from '../model/workspace'
import { hostTemplate } from './foundation'
import { structureInspector } from './inspector'
import type { PanelDefinition } from './definition'
function spec(title: string, base: Tool['kind'], size: Pair, ...commands: string[]) {
  return { title, base, size, commands: ['dock', 'duplicate', 'close', ...commands] }
}
// A presentation augments a CLI tool, never its layout schema. All tool names
// and commands are data; only the browser registry knows the TSX implementation.
const worldTools = {
  viewport: spec('월드 뷰포트', 'viewport', [860, 560], 'select', 'camera', 'seek', 'play', 'translate'),
  inspector: structureInspector,
  hierarchy: spec(
    '계층',
    'inspector',
    [340, 460],
    'select',
    'focus',
    'copyFeature',
    'translate',
    'append',
    'remove',
  ),
  assets: spec('에셋 · 재질', 'inspector', [380, 480], 'parameter'),
  declaration: spec('선언 편집기', 'inspector', [570, 590], 'replace', 'validate', 'inspect'),
  signals: spec('신호 연결', 'inspector', [540, 600], 'validate', 'connect'),
  play: spec('독립 플레이', 'viewport', [760, 520], 'seek', 'play', 'send', 'reset'),
  terrain: spec('지형 · 조명', 'inspector', [385, 530], 'parameter'),
  shader: spec('표면 셰이더', 'inspector', [400, 550], 'parameter'),
  timeline: spec('카메라 타임라인', 'inspector', [450, 550], 'seek', 'keyframe'),
  rules: spec('행동 규칙', 'inspector', [435, 510], 'toggle', 'replace'),
  ui: spec('UI', 'inspector', [445, 580], 'present', 'inspect'),
  profiler: spec('실행 정보', 'inspector', [420, 480], 'inspect'),
} as const
export const worldTemplates = Object.fromEntries(
  Object.entries(worldTools).map(([id, spec]) => {
    if (spec === structureInspector) return [id, spec]
    const picks = ['viewport', 'hierarchy'].includes(id)
    const edits = spec.commands.some((c) =>
      ['field', 'replace', 'translate', 'parameter', 'keyframe', 'connect'].includes(c),
    )
    const follows = id === 'hierarchy'
    return [
      id,
      hostTemplate({
        id,
        version: 1,
        renderer: id,
        ...spec,
        targets: follows ? ['feature', 'selection'] : ['world'],
        capabilities: [
          'read',
          ...(picks ? ['select' as const] : []),
          ...(edits ? ['edit' as const] : []),
          ...(spec.commands.includes('play') ? ['run' as const] : []),
        ],
        inputs: follows ? [{ id: 'target', type: 'feature', clock: 'selection' }] : [],
        outputs: picks ? [{ id: 'selection', type: 'feature', clock: 'selection' }] : [],
      }),
    ]
  }),
) as Record<string, PanelDefinition>
