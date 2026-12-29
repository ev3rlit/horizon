import assert from 'node:assert/strict'
import type { PanelDefinition } from '@everlight/editor/project'

// Independent expectations for the editable panels and host-rendered tools.
export const foundationIds = [
  'viewport',
  'inspector',
  'hierarchy',
  'assets',
  'declaration',
  'signals',
  'play',
  'terrain',
  'shader',
  'timeline',
  'rules',
  'ui',
  'profiler',
  'atmosphere',
  'rule-graph',
  'execution-trace',
  'execution-metrics',
  'runtime-inspector',
  'console',
  'problems',
  'game-hierarchy',
  'entity-inspector',
  'component-editor',
  'rule-editor',
  'reactive-context',
  'plan-review',
]

const materialIds = [
  'material-assets',
  'material-library',
  'material-docs',
  'material-resources',
  'material-inspector',
  'material-stack',
  'material-tree',
  'material-dependencies',
  'material-extract',
  'material-declaration',
  'material-preview',
  'material-stage',
  'material-walk',
  'material-channels',
  'material-node',
  'material-tiling',
  'material-uv',
  'material-height',
  'material-pixel',
  'material-compare',
  'material-light',
  'material-shape',
  'material-distance',
  'material-time',
  'material-paint',
  'material-slots',
  'material-mapping',
  'material-variant',
  'material-game',
  'material-profile',
  'material-plan',
  'material-cache',
  'material-issues',
  'material-history',
  'material-bake',
  'material-export',
  'material-reference',
  'material-quality',
  'material-search',
  'material-assistant',
  'material-review',
]

const run = ['run']
const decision = ['decision']
const trainingPorts: Record<string, [string[], string[]]> = {
  'rl-session': [[], run],
  'rl-environments': [run, decision],
  'rl-environment': [decision, []],
  'rl-returns': [run, []],
  'rl-metrics': [run, []],
  'rl-checkpoints': [run, []],
  'rl-source': [[], run],
  'rl-control': [run, []],
  'rl-decisions': [run, decision],
  'rl-hand': [decision, []],
  'rl-replay': [decision, []],
  'rl-mask': [decision, []],
  'rl-observation': [decision, []],
  'rl-seats': [decision, []],
  'rl-fork': [decision, []],
  'rl-rewards': [['run', 'decision'], []],
  'rl-trainer': [['run', 'decision'], []],
  'rl-compare': [run, []],
  'rl-evaluation': [run, []],
  'rl-checks': [run, []],
}

function reference(id: string) {
  return { id, type: 'reference', contract: `training-${id}-v1`, clock: 'selection' }
}

export function verifyInventory(panels: Readonly<Record<string, PanelDefinition>>) {
  const ids = [...foundationIds, ...Object.keys(trainingPorts), ...materialIds]
  assert.equal(foundationIds.length, 26)
  assert.equal(Object.keys(trainingPorts).length, 20)
  assert.equal(materialIds.length, 41)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(Object.keys(panels).sort(), ids.sort())
  for (const id of ids) {
    const p = panels[id]
    assert.equal(p.id, id)
    if (Object.hasOwn(trainingPorts, id)) {
      const [inputs, outputs] = trainingPorts[id]
      assert.equal(p.renderer, 'training', id)
      assert.equal(p.adapter, undefined, id)
      assert.equal(p.presentation, undefined, id)
      assert.deepEqual(p.parts, [], id)
      assert.deepEqual(p.commands, ['dock', 'duplicate', 'close'], id)
      assert.deepEqual(p.capabilities, ['read'], id)
      assert.deepEqual(p.inputs, inputs.map(reference), id)
      assert.deepEqual(p.outputs, outputs.map(reference), id)
    } else if (materialIds.includes(id)) {
      assert.equal(p.renderer, 'material-author', id)
      assert.equal(p.version, 1, id)
      assert.deepEqual(p.capabilities, ['read', 'edit', 'select', 'compose'], id)
      assert.deepEqual(p.commands, ['dock', 'duplicate', 'close'], id)
      assert.deepEqual(
        p.properties,
        ['pin', 'port', 'channel', 'asset'].map((key) => ({ id: key, type: 'text' })),
        id,
      )
      assert.deepEqual(p.inputs, [], id)
      assert.deepEqual(p.outputs, [], id)
    } else {
      assert.equal(p.renderer, 'controls', id)
      assert.ok(
        [...p.inputs, ...p.outputs].every((port) => port.type !== 'reference'),
        id,
      )
    }
  }
}
