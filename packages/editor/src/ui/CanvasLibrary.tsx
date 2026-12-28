import { useMemo, useRef, useState } from 'react'
import {
  PanelsTopLeft,
  Cable,
  CopyPlus,
  Download,
  FolderOpen,
  ArrowUpRight,
  Check,
  Boxes,
} from 'lucide-react'
import { declarationWriter } from '../../../engine/src/authoring'
import { asIssue, type EngineIssue } from '../../../engine/src/result'
import { download } from '../host/files'
import { decode } from '../host/source'
import type { Editor } from '../model/editor'
import { registryFor } from '../model/registry'
import { canvasBounds } from '../model/spatial'
import type { Layout } from '../model/workspace'
import {
  CanvasLibrary,
  factory,
  spellimalsCanvas,
  declareCanvas,
  nameOf,
  type Recipe,
  type Plan,
} from '../panels/recipes'
import { captureSheet, libraryFor, type Targets } from '../panels/sheets'
import { Entry } from './GameFields'
import { Failure } from './Failure'
import { Modal, Button } from './controls'
import { selectKit } from '../panels/library'
import { saveJSON } from './Review'
import { LibraryExchange } from './LibraryExchange'
import { BindingEditor } from './BindingEditor'

export function Preview({ layout, plan, editor }: { layout: Layout; plan: Plan; editor: Editor }) {
  const registry = registryFor(editor.notes)
  function draw(
    node: Layout,
    x: number,
    y: number,
    w: number,
    h: number,
    depth: number,
  ): React.ReactNode {
    if ('ref' in node) {
      const ref = plan.members.find((m) => m.id === node.ref)!.panel
      const definition = registry.get(ref.id, ref.version)
      const label = definition.title
      return (
        <g>
          <rect
            x={x + 2}
            y={y + 2}
            width={Math.max(0, w - 4)}
            height={Math.max(0, h - 4)}
            rx="5"
            className={definition.adapter?.id === 'viewport' ? 'scene-area' : ''}
          />
          {w > 50 && h > 23 && (
            <text textAnchor="middle" x={x + w / 2} y={y + h / 2 + 4}>
              {label.slice(0, Math.max(2, Math.floor((w - 10) / 12)))}
            </text>
          )}
        </g>
      )
    }
    if (node.kind === 'tabs') {
      const strip = Math.min(12, h / 4)
      return (
        <g>
          {node.children.map((_, i) => (
            <rect
              key={i}
              x={x + 3 + (i * (w - 6)) / node.children.length}
              y={y + 3}
              width={Math.max(0, (w - 6) / node.children.length - 3)}
              height={Math.max(0, strip - 4)}
              rx="2"
              className={i === node.active ? 'preview-active' : ''}
            />
          ))}
          {draw(node.children[node.active], x, y + strip, w, h - strip, depth + 1)}
        </g>
      )
    }
    if (node.kind === 'split') {
      const a = node.axis === 'horizontal' ? w * node.ratio : w,
        b = node.axis === 'vertical' ? h * node.ratio : h
      return (
        <g>
          {draw(node.children[0], x, y, a, b, depth + 1)}
          {node.axis === 'horizontal'
            ? draw(node.children[1], x + a, y, w - a, h, depth + 1)
            : draw(node.children[1], x, y + b, w, h - b, depth + 1)}
        </g>
      )
    }
    const { left, top, width, height } = canvasBounds(node)
    const sx = w / Math.max(0.01, width),
      sy = h / Math.max(0.01, height)
    return node.children.map(({ content, position, size }, i) => (
      <g key={i}>
        {draw(
          content,
          x + (position[0] - left) * sx,
          y + (position[1] - top) * sy,
          size[0] * sx,
          size[1] * sy,
          depth + 1,
        )}
      </g>
    ))
  }
  return (
    <svg className="recipe-preview" aria-label="캔버스 배치 미리보기" viewBox="0 0 420 188">
      {draw(layout, 0, 0, 420, 188, 0)}
    </svg>
  )
}
const pages = [
  ['list', '캔버스 목록', PanelsTopLeft],
  ['save', '내 캔버스로 저장', CopyPlus],
  ['bindings', '연결 편집기', Cable],
  ['share', '패널 공유', Boxes],
] as const
export function CanvasDialog({
  editor,
  close,
  opened,
}: {
  editor: Editor
  close: () => void
  opened: (sheet: string) => void
}) {
  const library = useMemo(() => libraryFor(editor), [editor, editor.notes])
  const registry = registryFor(editor.notes)
  const sheet = editor.activeTab
  const origin = editor.notes.origins?.find((o) => o.sheet === sheet.id)?.recipe
  const [section, show] = useState<(typeof pages)[number][0]>('list')
  const [error, fail] = useState<EngineIssue>()
  const [selected, select] = useState(origin ? nameOf(origin) : 'gameplay@1')
  const [candidate, preview] = useState<{ recipe: Recipe; plan: Plan }>()
  const file = useRef<HTMLInputElement>(null)
  const recipe = candidate?.recipe ?? library.all.find((t) => nameOf(t) === selected) ?? library.all[0]
  const plan = candidate?.plan ?? library.get(recipe)
  const remembered = (key: string) =>
    editor.notes.assignments?.find((t) => nameOf(t.canvas) === key)?.values ?? {}
  const [values, setValues] = useState<Targets>(() => remembered(selected))
  const [title, rename] = useState(sheet.title + ' 사본')
  const [id, identify] = useState(() => {
    let n = 1
    while (library.all.some((r) => r.id === 'canvas-' + n)) n++
    return 'canvas-' + n
  })
  const [relative, link] = useState(!!origin)
  const [message, report] = useState('')
  function choose(r: Recipe, targets: Targets = remembered(nameOf(r))) {
    select(nameOf(r))
    setValues(targets)
    fail(undefined)
    report('')
    preview(undefined)
  }
  function open() {
    try {
      const result = editor.insertCanvas(recipe, values, {
        sheet: sheet.id,
        revision: editor.layoutRevision,
      })
      if (!result.ok) return fail(result.error)
      opened(sheet.id)
    } catch (error) {
      fail(asIssue(error, 'validation', 'canvas.open'))
    }
  }
  const capture = () => captureSheet(editor, sheet.id, id, title, relative ? origin : undefined)
  function exportDraft() {
    try {
      const { recipe } = capture()
      const { definitions, boundPanels, recipes = [] } = editor.notes
      const kit = selectKit(
        { definitions, boundPanels, recipes: [...recipes, recipe] },
        'canvas:' + nameOf(recipe),
      )
      saveJSON(kit, recipe.id + '.library.json')
    } catch (error) {
      fail(asIssue(error, 'validation', 'canvas.export'))
    }
  }
  async function save() {
    try {
      const result = capture()
      const canvas = { id: result.recipe.id, version: result.recipe.version }
      const installed = await editor.publishLibrary({
        recipes: [result.recipe],
        assignments: Object.keys(result.targets).length ? [{ canvas, values: result.targets }] : [],
      })
      if (!installed.ok) return fail(installed.error)
      choose(result.recipe, result.targets)
      show('list')
      report(
        editor.writeLibrary
          ? '프로젝트에 저장했습니다. 현재 탭의 배치는 그대로입니다.'
          : '목록에 저장했습니다. 패널 공유에서 파일을 내보낼 수 있습니다.',
      )
    } catch (error) {
      fail(asIssue(error, 'validation', 'canvas.save'))
    }
  }
  async function inspect(f: File) {
    try {
      preview(undefined)
      fail(undefined)
      report('')
      const item = declareCanvas((await decode(f)).data as Recipe)
      const next = new CanvasLibrary([...(editor.notes.recipes ?? []), item], registry)
      preview({ recipe: item, plan: next.get(item) })
      setValues({})
    } catch (error) {
      fail(asIssue(error, 'validation', 'canvas.import'))
    }
  }
  async function register() {
    const result = await editor.publishLibrary({ recipes: [recipe] })
    if (!result.ok) return fail(result.error)
    choose(recipe, values)
    report('캔버스를 가져왔습니다.')
  }
  function write(format: 'yaml' | 'json') {
    const result = declarationWriter(format)(recipe)
    if (!result.ok) return fail(result.error)
    download(
      new Blob([result.value], { type: 'application/' + format }),
      recipe.id + '.canvas.' + format,
    )
  }
  const choices = (type: string) =>
    type === 'feature'
      ? editor.game.world.architecture.features.flatMap((t) => (t.id ? [t.id] : []))
      : (editor.game.world.simulation?.game.entities.map((t) => t.id) ?? [])
  return (
    <Modal
      title="캔버스 라이브러리"
      close={() => {
        if (!editor.busy) close()
      }}
    >
      <div className="recipe-library" inert={editor.busy}>
        <nav aria-label="캔버스 작업">
          {pages.map(([key, label, Icon]) => (
            <Button
              key={key}
              label={label}
              icon={Icon}
              text={label}
              aria-pressed={section === key}
              onClick={() => {
                show(key)
                fail(undefined)
                report('')
              }}
            />
          ))}
        </nav>
        {section === 'share' ? (
          <LibraryExchange
            editor={editor}
            done={(recipe, targets) => {
              if (recipe) choose(recipe, targets)
              show('list')
              report('패널과 캔버스를 등록했습니다.')
            }}
          />
        ) : section === 'bindings' ? (
          <BindingEditor editor={editor} />
        ) : section === 'save' ? (
          <section className="recipe-copy">
            <strong>{sheet.title}</strong>
            <p>
              활성 탭의 도구, 배치와 선택 연결을 기록합니다. 고정 대상은 다시 지정할 수 있는 입력으로
              바꿉니다.
            </p>
            <Entry name="캔버스 이름" value={title} set={rename} />
            <Entry name="캔버스 ID" value={id} set={identify} />
            <small>영문 소문자로 시작하는 소문자, 숫자, 하이픈 조합을 사용하세요.</small>
            {origin && (
              <Entry
                name="저장 방식"
                value={relative ? 'derive' : 'copy'}
                set={(s) => link(s === 'derive')}
                options={[
                  ['derive', nameOf(origin) + '에서 파생'],
                  ['copy', '독립 사본'],
                ]}
              />
            )}
            {editor.libraryNotice && <p role="status">{editor.libraryNotice}</p>}
            <div className="recipe-footer">
              <Button
                icon={Download}
                label="캔버스 제작본 내보내기"
                text="제작본 내보내기"
                onClick={exportDraft}
              />
              <Button
                icon={Check}
                className="primary"
                label="캔버스 저장"
                text="캔버스 저장"
                onClick={save}
              />
            </div>
          </section>
        ) : (
          <div className="recipe-main">
            <aside aria-label="사용할 캔버스">
              {[
                { label: '기본', items: factory.filter((item) => item !== spellimalsCanvas) },
                { label: '예제', items: [spellimalsCanvas] },
                { label: '내 캔버스', items: editor.notes.recipes ?? [] },
              ].map(({ label, items }) => (
                <div key={label}>
                  <small>{label}</small>
                  {items.map((item) => (
                    <button
                      type="button"
                      key={nameOf(item)}
                      aria-label={item.title + ' v' + item.version + ' 선택'}
                      aria-pressed={!candidate && nameOf(recipe) === nameOf(item)}
                      onClick={() => choose(item)}
                    >
                      <PanelsTopLeft />
                      <span>{item.title}</span>
                      <small>v{item.version}</small>
                    </button>
                  ))}
                  {!items.length && <p>현재 배치를 저장하면 여기에 표시됩니다.</p>}
                </div>
              ))}
              <Button
                label="캔버스 파일 열기"
                text="파일 열기"
                icon={FolderOpen}
                onClick={() => file.current?.click()}
              />
              <input
                type="file"
                hidden
                ref={file}
                accept=".json,.yaml,.yml"
                aria-label="캔버스 선언 파일"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0]
                  e.currentTarget.value = ''
                  if (f) void inspect(f)
                }}
              />
            </aside>
            <section className="recipe-inspect">
              <div className="caption-row">
                <strong>
                  {candidate ? '가져오기 검토 · ' : ''}
                  {recipe.title}
                </strong>
                <code>{nameOf(recipe)}</code>
              </div>
              <Preview {...{ editor, plan }} layout={plan.layout} />
              <small>
                {plan.members.length}개 도구 · 선택 연결 {plan.bindings.length}개
                {recipe.base ? ' · ' + nameOf(recipe.base) + '에서 파생' : ' · 독립 선언'}
              </small>
              <p>
                {plan.members.map((t) => registry.get(t.panel.id, t.panel.version).title).join(' · ')}
              </p>
              {Object.entries(plan.inputs).map(([name, type]) => (
                <Entry
                  key={name}
                  name={
                    name +
                    ' · ' +
                    (type === 'entity' ? '엔티티' : type === 'feature' ? '구조물' : '문자열')
                  }
                  value={values[name] ?? ''}
                  set={(value) => setValues({ ...values, [name]: value })}
                  options={type === 'text' ? undefined : choices(type)}
                />
              ))}
              {message && (
                <div className="author-success" role="status">
                  {message}
                </div>
              )}
              <details>
                <summary>선언과 의존성</summary>
                <pre>{JSON.stringify(recipe, null, 2)}</pre>
              </details>
              <div className="recipe-footer">
                {candidate ? (
                  <>
                    <Button
                      label="가져오기 취소"
                      icon={FolderOpen}
                      text="취소"
                      onClick={() => preview(undefined)}
                    />
                    <Button
                      label="캔버스 가져오기"
                      text="목록에 추가"
                      icon={Boxes}
                      className="primary"
                      onClick={register}
                    />
                  </>
                ) : (
                  <>
                    {(['json', 'yaml'] as const).map((f) => (
                      <Button
                        key={f}
                        label={'캔버스 ' + f + ' 내보내기'}
                        text={f.toUpperCase()}
                        icon={Download}
                        onClick={() => write(f)}
                      />
                    ))}
                    <Button
                      label="캔버스 새 탭에서 열기"
                      icon={ArrowUpRight}
                      text="새 탭에서 열기"
                      onClick={() => {
                        const result = editor.openCanvasCopy(recipe, values)
                        if (result.ok) opened(result.value)
                        else fail(result.error)
                      }}
                    />
                    <Button
                      label="현재 캔버스에 삽입"
                      icon={PanelsTopLeft}
                      text="현재 캔버스에 삽입"
                      className="primary"
                      onClick={open}
                    />
                  </>
                )}
              </div>
            </section>
          </div>
        )}
        {error && <Failure error={error} />}
      </div>
    </Modal>
  )
}
