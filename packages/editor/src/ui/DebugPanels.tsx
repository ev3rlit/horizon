import { useState } from 'react'
import { Send, Play, Pause, Square, RefreshCw, RotateCcw, StepForward } from 'lucide-react'
import { problems, type Problem } from '../panels/problems'
import { entityTarget } from '../panels/game-tools'
import type { Editor } from '../model/editor'
import { Entry, type GameProps } from './GameFields'
import { TargetPicker } from './GamePanels'
import { Button } from './controls'
import { PanelBody } from './PanelBody'
import { Failure } from './Failure'
import { displayValue, linkedGame } from '../panels/controls'
import { columnOf, isNumeric } from '../../../engine/src/composition/model'

export function PlayControls({ editor, compact = false }: { editor: Editor; compact?: boolean }) {
  const run = editor.playback
  const send = (kind: string) => run.command(editor.game, { kind })
  const active = run.baseline
  const stale = !!active && active.revision !== editor.game.revision
  return (
    <div className={compact ? 'play-controls compact' : 'play-controls'}>
      <div className="caption-row">
        <small className={stale ? 'unsaved' : ''}>
          편집 v{editor.game.revision} · {active ? '실행 v' + active.revision : '정지됨'}
        </small>
        {active && <code>{run.time.toFixed(1)} s</code>}
      </div>
      <div className="row">
        {!active ? (
          <Button
            textOnly
            icon={Play}
            text="플레이 시작"
            label="플레이 시작"
            className="primary"
            onClick={() => send('start')}
          />
        ) : (
          <>
            <Button
              icon={run.playing ? Pause : Play}
              label={run.playing ? '일시 정지' : '계속 실행'}
              onClick={() => send(run.playing ? 'pause' : 'resume')}
            />
            <Button icon={Square} label="실행 정지" onClick={() => send('stop')} />
            <Button
              textOnly
              icon={RotateCcw}
              label="실행 재시작"
              text="재시작"
              onClick={() => send('restart')}
            />
            <Button
              textOnly
              icon={RefreshCw}
              label="최신 편집본 적용"
              text="최신 적용"
              className={stale ? 'primary' : ''}
              onClick={() => send('latest')}
            />
          </>
        )}
      </div>
    </div>
  )
}
function RuntimeReadings({ editor, id }: GameProps) {
  const run = editor.playback
  const baseline = run.baseline
  if (!baseline) return null
  const target = entityTarget(editor, id)
  const entities = baseline.world.simulation?.game.entities ?? []
  const visible = target ? entities.filter((e) => e.id === target) : entities
  return (
    <>
      {visible.map((e) => (
        <section key={e.id} className="runtime-entity">
          <strong>{e.id}</strong>
          {linkedGame(baseline)!
            .fields(e.id)
            .map(({ ref, schema, initial, definition, inputs }) => (
              <div
                className="author-value"
                key={columnOf(ref)}
                title={(inputs.at(-1) ?? definition).join('.')}
              >
                <span>
                  {columnOf(ref)}{' '}
                  <small>
                    {isNumeric(schema) && schema.computed !== undefined
                      ? '계산값'
                      : '초기 ' + displayValue(initial)}
                  </small>
                </span>
                <output aria-label={e.id + ' ' + columnOf(ref) + ' 실행값'}>
                  {String(displayValue(run.value(e.id, ref.component, ref.path)))}
                </output>
              </div>
            ))}
        </section>
      ))}
      {!visible.length && (
        <p className="author-empty">
          {target ? '실행본에 대상이 없습니다. 최신 편집본을 적용하세요.' : '실행할 엔티티가 없습니다.'}
        </p>
      )}
    </>
  )
}
export function RuntimeInspector({ editor, id }: GameProps) {
  const run = editor.playback
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          playback: <PlayControls editor={editor} />,
          target: <TargetPicker {...{ editor, id }} />,
          readings: <RuntimeReadings {...{ editor, id }} />,
          events: run.baseline && (
            <>
              <div className="caption-row">
                <strong>최근 이벤트</strong>
                <small>입력 {run.metrics().inputs}회</small>
              </div>
              <ol className="run-list">
                {run.recent.slice(0, 12).map((e, i) => (
                  <li key={i}>
                    <small>
                      {e.kind === 'input' ? '입력' : '출력'} · {e.time.toFixed(2)}s
                    </small>
                    <code>
                      {e.entity} · {e.name}({JSON.stringify(e.value)})
                    </code>
                  </li>
                ))}
              </ol>
            </>
          ),
        }}
      />
      {run.error && <Failure error={run.error} />}
    </div>
  )
}
export function GameConsole({ editor, id }: GameProps) {
  const run = editor.playback
  const target = entityTarget(editor, id)
  const events = run.events(target)
  const [selection, choose] = useState('')
  const [values, set] = useState<Record<string, string>>({})
  const event = events.find((e) => e.name === selection) ?? events[0]
  const key = (field: string) => [target, event?.name, field].join('/')
  const args = event?.fields?.map((f) => ({ name: f.id, info: f.input })) ?? [
    { name: '값', info: undefined },
  ]
  const input = (name: string) => values[key(name)] ?? '1'
  const read = (name: string) => (input(name).trim() ? Number(input(name)) : NaN)
  const send = () => {
    if (!target || !event) return
    run.command(editor.game, {
      kind: 'send',
      entity: target,
      event: event.name,
      value: event.fields ? Object.fromEntries(args.map((a) => [a.name, read(a.name)])) : read('값'),
    })
  }
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          playback: !run.baseline ? (
            <PlayControls editor={editor} />
          ) : (
            <div className="caption-row">
              <strong>게임 명령 · v{run.baseline.revision}</strong>
              <Button
                textOnly
                icon={StepForward}
                label="0.1초 진행"
                text="+0.1 s"
                onClick={() => run.command(editor.game, { kind: 'step', seconds: 0.1 })}
              />
            </div>
          ),
          target: <TargetPicker {...{ editor, id }} />,
          event: event ? (
            <form
              className="author-form"
              onSubmit={(e) => {
                e.preventDefault()
                send()
              }}
            >
              <Entry
                name="이벤트"
                value={event.name}
                options={events.map((e) => [e.name, e.label ?? e.name])}
                set={choose}
              />
              {args.map(({ name, info }) => (
                <div key={key(name)}>
                  <Entry
                    name={name}
                    value={input(name)}
                    set={(v) => set({ ...values, [key(name)]: v })}
                    number
                  />
                  {info && (
                    <small>
                      {info.kind === 'integer' ? '정수' : '숫자'} · {info.min} ~ {info.max}
                    </small>
                  )}
                </div>
              ))}
              <Button
                textOnly
                icon={Send}
                className="primary"
                type="submit"
                label="이벤트 전달"
                text={event.name + ' 전달'}
              />
            </form>
          ) : (
            <p className="author-empty">
              {!target
                ? '이벤트를 받을 엔티티를 선택하세요.'
                : run.baseline
                  ? '등록된 이벤트가 없습니다.'
                  : '플레이를 시작하세요.'}
            </p>
          ),
          response: !run.error && run.last && (
            <p className="run-reply" role="status">
              {run.last}
            </p>
          ),
        }}
      />
      {run.error && <Failure error={run.error} />}
    </div>
  )
}
export function Problems({ editor, id, reveal }: GameProps & { reveal: (id: string) => void }) {
  const issues = problems(editor)
  const open = (item: Problem) => {
    reveal(item.tool)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const root = document.querySelector<HTMLElement>('[data-tool="' + CSS.escape(item.tool) + '"]')
        const field =
          Array.from(root?.querySelectorAll<HTMLElement>('[aria-label]') ?? []).find(
            (e) => e.getAttribute('aria-label') === item.field,
          ) ??
          root?.querySelector<HTMLElement>('[data-path="' + CSS.escape(item.field ?? '') + '"] input') ??
          root?.querySelector<HTMLElement>('textarea,input,select')
        field?.focus({ preventScroll: true })
        if (item.range && field instanceof HTMLTextAreaElement) {
          field.setSelectionRange(...item.range)
          const line = field.value.slice(0, item.range[0]).split('\n').length - 1
          field.scrollTop = Math.max(
            0,
            line * parseFloat(getComputedStyle(field).lineHeight) - field.clientHeight * 0.35,
          )
        }
        field?.scrollIntoView({ block: 'nearest' })
      }),
    )
  }
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          count: <strong>문제 · {issues.length}</strong>,
          issues:
            issues.length === 0 ? (
              <p className="run-reply">오류 없음</p>
            ) : (
              issues.map((item, i) => (
                <button type="button" className="problem-row" key={i} onClick={() => open(item)}>
                  <span>
                    {item.label} · {item.field}
                  </span>
                  <code>
                    {item.error.code} · {item.error.path.join('.')}
                  </code>
                  {item.error.message}
                </button>
              ))
            ),
        }}
      />
    </div>
  )
}
