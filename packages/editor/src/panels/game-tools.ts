import { hostTemplate } from './foundation'
import { type PanelDefinition } from './definition'
import type { Editor } from '../model/editor'
export const entityProperties: PanelDefinition['properties'] = [
  { id: 'target', type: 'text' },
  { id: 'scope', type: 'text', options: ['canvas', 'workspace', 'tool'] },
]
export const targetInput = { id: 'target', type: 'entity', clock: 'selection', required: true } as const
export const entityOutput = { id: 'selection', type: 'entity', clock: 'selection' } as const
export function gamePanel(
  id: string,
  title: string,
  size: [number, number],
  commands: string[],
  capabilities: PanelDefinition['capabilities'] = ['read', 'edit', 'select'],
) {
  return hostTemplate({
    id,
    title,
    version: 1,
    renderer: id,
    size,
    capabilities,
    commands: ['dock', 'duplicate', 'close', ...commands],
    targets: ['entity', 'selection'],
    properties: entityProperties,
    inputs: id === 'game-hierarchy' ? [] : [targetInput],
    outputs: id === 'game-hierarchy' ? [entityOutput] : [],
  })
}
export const authorTools = [
  gamePanel('rule-graph', '규칙 그래프', [430, 510], ['inspect'], ['read']),
  gamePanel(
    'execution-trace',
    '실행 추적',
    [460, 530],
    ['inspect', 'start', 'pause', 'resume', 'restart', 'latest', 'stop'],
    ['read', 'run'],
  ),
  hostTemplate({
    id: 'execution-metrics',
    title: '실행 지표',
    version: 1,
    renderer: 'execution-metrics',
    size: [360, 360],
    commands: ['dock', 'duplicate', 'close', 'inspect'],
  }),
  gamePanel(
    'runtime-inspector',
    '실행 인스펙터',
    [400, 550],
    ['start', 'restart', 'latest', 'stop', 'pause', 'resume'],
    ['read', 'run'],
  ),
  gamePanel('console', '콘솔', [380, 490], ['send', 'step'], ['read', 'run']),
  hostTemplate({
    id: 'problems',
    title: '문제',
    version: 1,
    renderer: 'problems',
    size: [360, 390],
    commands: ['dock', 'duplicate', 'close', 'reveal'],
  }),
  gamePanel('game-hierarchy', '게임 계층', [320, 490], ['create', 'copy', 'delete-entity', 'select']),
  gamePanel('entity-inspector', '엔티티 속성', [368, 550], ['component', 'delete-component']),
  gamePanel('component-editor', '컴포넌트 편집기', [390, 570], ['component', 'delete-component']),
  gamePanel('rule-editor', '규칙 편집기', [430, 650], ['rule', 'delete-rule']),
]
export function entityScope(
  editor: Editor,
  id: string,
  scope = editor.propertiesOf(id).scope ?? 'canvas',
) {
  return scope === 'workspace'
    ? 'workspace'
    : scope === 'tool'
      ? 'tool/' + id
      : 'canvas/' + editor.canvasOf(id)
}
export function entityTarget(
  editor: Editor,
  id: string,
  input = 'target',
  scope?: 'workspace' | 'tool' | 'canvas',
): string | undefined {
  const props = editor.propertiesOf(id)
  const edge = editor.notes.bindings?.find((w) => w.to.tool === id && w.to.port === input)
  if (edge) return entityTarget(editor, edge.from.tool)
  if (typeof props[input] === 'string' && props[input]) return String(props[input])
  return editor.entities.get(entityScope(editor, id, scope))
}
export function chooseEntity(editor: Editor, id: string, name: string) {
  if (editor.leaving || !editor.game.world.simulation?.game.entities.some((e) => e.id === name)) return
  editor.entities.set(entityScope(editor, id), name)
  editor.notify()
}
