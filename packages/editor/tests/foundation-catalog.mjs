import assert from 'node:assert/strict'
import { derivePanel, editorPanels, exportKit } from '@everlight/editor/project'
import { ready, run, settle, stats } from './launch.mjs'
import { foundationIds, verifyInventory } from './foundation-inventory.ts'
import { button, click, closeTool, tool } from './actions.mjs'
import { importPanels, panelPicker } from './panels/composer-steps.mjs'

const label = (name) => (panel) => panel.getByLabel(name, { exact: true })
const action = (name) => (panel) => button(panel, name)
const probes = {
  viewport: label('장면 선택'),
  inspector: label('높이'),
  hierarchy: label('구조물 찾기'),
  assets: label('합금 색상 코드'),
  declaration: action('선언 적용'),
  signals: action('신호 파일 열기'),
  play: action('최신 월드로 재시작'),
  terrain: label('설선'),
  shader: label('노출'),
  timeline: action('카메라 키 저장'),
  rules: action('시뮬레이션 켜기 또는 끄기'),
  ui: action('UI 선언 편집'),
  profiler: (panel) => panel.getByText('편집 런타임', { exact: true }),
  atmosphere: label('구름량'),
  'reactive-context': label('컨텍스트 범위'),
  'plan-review': label('검토할 계획'),
  'game-hierarchy': action('새 엔티티'),
  'entity-inspector': action('컴포넌트 추가'),
  'component-editor': action('컴포넌트 추가'),
  'rule-editor': action('규칙 추가'),
  'rule-graph': label('규칙 또는 파생값'),
  'execution-trace': action('추적 시작'),
  'execution-metrics': action('지표 조회'),
  'runtime-inspector': label('Corona strength 실행값'),
  console: action('이벤트 전달'),
  problems: (panel) => panel.getByText('문제 · 0', { exact: true }),
}
verifyInventory(editorPanels)
assert.deepEqual(Object.keys(probes).sort(), [...foundationIds].sort())
const kit = exportKit({
  definitions: foundationIds.map((id) =>
    derivePanel(editorPanels[id], { id: 'team-' + id, title: '팀 ' + editorPanels[id].title }),
  ),
})

await run(async ({ open, dir, save }) => {
  const page = await open(1550, 950)
  await ready(page)
  page.setDefaultTimeout(10000)
  const url = page.url()
  let extraPages = 0
  page.context().on('page', () => extraPages++)
  const initial = await stats(page)
  await importPanels(page, kit.panels)
  const registered = await stats(page)
  assert.deepEqual(registered.workspace.objects, initial.workspace.objects)
  const checked = []
  for (const panel of kit.panels) {
    const base = panel.id.slice('team-'.length)
    assert.deepEqual(
      registered.notes.definitions.find((p) => p.id === panel.id),
      panel,
    )
    const picker = await panelPicker(page)
    await picker.getByRole('searchbox', { name: '도구 종류' }).fill(panel.id)
    await click(picker, panel.title + ' v' + panel.version + ' 추가')
    await settle(page)
    const id = panel.id + '-1'
    const surface = tool(page, id)
    assert.equal(await surface.getAttribute('data-kind'), panel.id)
    assert.equal(await surface.getAttribute('data-version'), String(panel.version))
    if (
      [
        'entity-inspector',
        'component-editor',
        'rule-editor',
        'rule-graph',
        'runtime-inspector',
        'console',
      ].includes(base)
    ) {
      await label('대상 엔티티')(surface).selectOption('Corona')
    }
    if (base === 'runtime-inspector' || base === 'console') await click(surface, '플레이 시작')
    const marker = probes[base](surface)
    await marker.waitFor({ state: 'visible' })
    checked.push({ id, title: panel.title, probe: await marker.ariaSnapshot() })
    if (base === 'runtime-inspector') await click(surface, '실행 정지')
    if (base === 'console') {
      await label('이벤트')(surface).selectOption('sunbreak')
      await marker.click()
      assert.equal((await stats(page)).playback.inputs, 1)
    }
    await closeTool(page, id)
    await surface.waitFor({ state: 'detached' })
  }
  const restored = await stats(page)
  assert.deepEqual(restored.workspace.objects, initial.workspace.objects)
  assert.equal(restored.revision, initial.revision)
  assert.equal(restored.pending, 0)
  assert.equal(page.url(), url)
  assert.equal(extraPages, 0)
  await save('catalog', checked)
  console.log('PASS', checked.length, 'public Foundation panels on one editor canvas', dir)
})
