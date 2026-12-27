import { useMemo, useRef, useState } from 'react'
import { Check, Download, FolderOpen, Link2, X } from 'lucide-react'
import { declarationWriter } from '../../../engine/src/authoring'
import { asIssue, attempt, type EngineIssue } from '../../../engine/src/result'
import { download } from '../host/files'
import { decode } from '../host/source'
import type { Editor } from '../model/editor'
import { planImport, reviewKit, selectKit, type Review } from '../panels/library'
import { nameOf, type Recipe } from '../panels/recipes'
import type { Targets } from '../panels/sheets'
import { Entry } from './GameFields'
import { Failure } from './Failure'
import { Button } from './controls'

type Props = { editor: Editor; done: (recipe: Recipe | undefined, targets: Targets) => void }

export function LibraryExchange({ editor, done }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [selection, select] = useState('all')
  const [review, show] = useState<Review>()
  const [values, change] = useState<Targets>({})
  const [error, fail] = useState<EngineIssue>()
  const [reading, read] = useState(false)
  const { definitions: controls = [], boundPanels = [], recipes = [] } = editor.notes
  const definitions = [...controls, ...boundPanels]
  const options: [string, string][] = [
    ['all', '전체 · 패널 ' + definitions.length + '개와 캔버스 ' + recipes.length + '개'],
    ...recipes.map((c): [string, string] => [
      'canvas:' + nameOf(c),
      '캔버스 · ' + c.title + ' v' + c.version,
    ]),
    ...definitions.map((p): [string, string] => [
      'panel:' + nameOf(p),
      '패널 · ' + p.title + ' v' + p.version,
    ]),
  ]
  const available = options.length > 1
  const unbound = review?.inputs.filter((i) => !(values[i.id] ?? i.current).trim()).length ?? 0
  const plan = useMemo(
    () =>
      review && !unbound
        ? attempt(() => planImport(review, values), 'validation', 'library.import')
        : undefined,
    [review, unbound, values],
  )
  const stale = review && review.game !== editor.game
  function write(format: 'json' | 'yaml') {
    try {
      fail(undefined)
      const kit = selectKit(editor.notes, selection)
      const result = declarationWriter(format)(kit)
      if (!result.ok) return fail(result.error)
      download(
        new Blob([result.value], { type: 'application/' + format }),
        'everlight.library.' + format,
      )
    } catch (error) {
      fail(asIssue(error, 'validation', 'library.export'))
    }
  }
  async function inspect(source?: File) {
    show(undefined)
    change({})
    fail(undefined)
    read(true)
    try {
      const data = source ? (await decode(source)).data : selectKit(editor.notes, selection)
      show(reviewKit(editor.notes, editor.game, data))
    } catch (error) {
      fail(asIssue(error, 'validation', 'library.import'))
    } finally {
      read(false)
    }
  }
  async function apply() {
    if (!review || editor.busy || stale || !plan?.ok) return
    try {
      const change = plan.value
      const result = await editor.publishLibrary(change)
      if (!result.ok) return fail(result.error)
      const recipe = review.kit.canvases.at(-1)
      done(
        recipe,
        change.assignments.find((a) => recipe && nameOf(a.canvas) === nameOf(recipe))?.values ?? {},
      )
    } catch (error) {
      fail(asIssue(error, 'validation', 'library.import'))
    }
  }
  return (
    <section className="recipe-inspect exchange">
      {review ? (
        <div className="exchange-review">
          <div className="caption-row">
            <strong>가져오기 검토</strong>
            <code>everlight.library v{review.kit.version}</code>
          </div>
          <p>
            새 패널 {review.panels.length + review.boundPanels.length}개 · 새 캔버스{' '}
            {review.recipes.length}개 · 기존 선언 재사용 {review.reused.length}개
          </p>
          <ul>
            {[...review.kit.panels, ...(review.kit.boundPanels ?? []), ...review.kit.canvases].map(
              (t) => (
                <li
                  key={('kind' in t && t.kind === 'everlight.canvas' ? 'canvas:' : 'panel:') + nameOf(t)}
                >
                  {t.title} <code>{nameOf(t)}</code>
                </li>
              ),
            )}
          </ul>
          <details>
            <summary>필요한 패널과 캔버스 · 전체 선언 보기</summary>
            <p>
              {[...review.kit.requires.panels, ...review.kit.requires.canvases]
                .map(nameOf)
                .join(' · ') || '추가 의존성 없음'}
            </p>
            <pre>{JSON.stringify(review.kit, null, 2)}</pre>
          </details>
          <div className="caption-row">
            <b>이 월드에 연결</b>
            <small role="status">미연결 {unbound}개</small>
          </div>
          {review.inputs.map(({ id, label, options, current }) => (
            <div key={id}>
              <Entry
                name={label}
                options={options}
                value={values[id] ?? current}
                set={(v) => {
                  change({ ...values, [id]: v })
                  fail(undefined)
                }}
              />
              {options?.length === 0 && (
                <p>호환되는 입력이 없습니다. 이 월드에 필요한 대상과 규칙을 먼저 추가하세요.</p>
              )}
            </div>
          ))}
          <p>연결은 현재 월드에 저장합니다. 새 캔버스를 열 때 적용할 대상을 지정하세요.</p>
        </div>
      ) : (
        <>
          <div className="caption-row">
            <strong>다른 프로젝트에서 가져오기</strong>
            <Button
              icon={FolderOpen}
              label="공유 파일 가져오기"
              text={reading ? '읽는 중…' : '공유 파일 가져오기'}
              className="primary"
              disabled={reading}
              onClick={() => file.current?.click()}
            />
          </div>
          <input
            type="file"
            hidden
            ref={file}
            accept=".json,.yaml,.yml"
            aria-label="패널 공유 파일"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              if (f) void inspect(f)
            }}
          />
          <p>
            JSON 또는 YAML을 선택하고 등록 전에 의존성과 입력을 확인하세요. 같은 ID와 버전은 내용이 같을
            때만 재사용합니다.
          </p>
          <div className="recipe-footer">
            <strong>공유할 선언</strong>
          </div>
          <Entry
            name="내보낼 항목"
            options={options}
            fixed={!available || reading}
            value={selection}
            set={select}
          />
          <p>
            필요한 선언과 버전을 함께 담습니다. 프로젝트 경로, 대상 연결, 실행 상태와 개인 배치는
            포함하지 않습니다.
          </p>
          <div className="exchange-actions">
            {(['json', 'yaml'] as const).map((f) => (
              <Button
                key={f}
                label={'공유 ' + f.toUpperCase() + ' 내보내기'}
                text={f.toUpperCase() + ' 내보내기'}
                icon={Download}
                disabled={!available || reading}
                onClick={() => write(f)}
              />
            ))}
            <Button
              label="현재 연결 수정"
              text="현재 연결 수정"
              icon={Link2}
              disabled={!available || reading}
              onClick={() => void inspect()}
            />
          </div>
        </>
      )}
      {editor.libraryNotice && <p role="status">{editor.libraryNotice}</p>}
      {stale && <p role="alert">검토 중 월드가 변경됐습니다. 취소 후 연결을 다시 확인하세요.</p>}
      {plan && !plan.ok && <Failure error={plan.error} />}
      {error && <Failure error={error} />}
      <div className="recipe-footer">
        <small>
          {editor.writeLibrary
            ? '프로젝트 · everlight.authoring.json'
            : '현재 세션 · 계속 사용하려면 배치를 저장하세요.'}
        </small>
        {review && (
          <>
            <Button
              label="등록 취소"
              text="취소"
              icon={X}
              onClick={() => {
                show(undefined)
                fail(undefined)
              }}
            />
            <Button
              label="공유 선언 등록"
              text="연결 및 등록"
              className="primary"
              icon={Check}
              disabled={editor.busy || !!stale || !plan?.ok}
              onClick={apply}
            />
          </>
        )}
      </div>
    </section>
  )
}
