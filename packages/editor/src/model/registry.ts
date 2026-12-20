import { changeWorkspace, type Pair, type Workspace, type Tool, type Layout } from './workspace'
import { reject } from './edit'

function spec(title: string, base: Tool['kind'], size: Pair, ...commands: string[]) {
  return { title, base, size, commands: ['dock', 'duplicate', 'close', ...commands] }
}
// A presentation augments a CLI tool, never its layout schema. All tool names
// and commands are data; only the browser registry knows the TSX implementation.
export const catalog = {
  viewport: spec('월드 뷰포트', 'viewport', [860, 560], 'select', 'camera', 'seek', 'play', 'translate'),
  inspector: spec('인스펙터', 'inspector', [360, 360], 'target', 'field', 'translate', 'remove'),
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
  ui: spec('게임 UI', 'inspector', [445, 580], 'present', 'inspect'),
  profiler: spec('실행 정보', 'inspector', [420, 480], 'inspect'),
} as const
export type Kind = keyof typeof catalog
export type Presentation = { id: string; kind: Kind; version: 1 }
export function registered(name: string, path: (string | number)[] = ['kind']): Kind {
  if (!Object.hasOwn(catalog, name))
    reject('package.extension', path, '등록되지 않은 도구입니다. ' + name)
  return name as Kind
}
export function newId(ws: Workspace, kind: string) {
  let i = 1
  while (ws.objects.some((t) => t.id === kind + '-' + i)) i++
  return kind + '-' + i
}
export function createTool(ws: Workspace, kind: Kind, position?: Pair, as?: string) {
  const entry = catalog[kind]
  const id = as ?? newId(ws, kind)
  const primary = ws.objects.find((t) => t.kind === 'viewport')
  const scope = primary?.selectionScope ?? 'scene'
  const tool: Tool =
    entry.base === 'viewport'
      ? { id, kind: 'viewport', document: 'world', selectionScope: kind === 'play' ? id : scope }
      : {
          id,
          kind: 'inspector',
          document: 'world',
          target: primary ? { kind: 'selection', scope } : { kind: 'feature', id: 'unselected' },
        }
  const root = ws.layout
  let workspace: Workspace
  if ('kind' in root && root.kind === 'canvas') {
    const x = Math.max(...root.children.map((t) => t.position[0] + t.size[0])) + 24
    workspace = changeWorkspace(ws, [
      { kind: 'add', tool, position: position ?? [x, 0], size: entry.size },
    ])
  } else {
    const layout: Layout = {
      kind: 'split',
      axis: 'horizontal',
      ratio: 0.64,
      children: [root, { ref: id }],
    }
    workspace = changeWorkspace(ws, [{ kind: 'replace', layout, objects: [...ws.objects, tool] }])
  }
  return { id, workspace }
}
