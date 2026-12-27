import { useMemo, useState } from 'react'
import { Camera, Download, Play, RefreshCw } from 'lucide-react'
import { columnOf, isNumeric } from '../../../engine/src/composition/model'
import type { CauseReport, TelemetryReport, TraceEntry } from '../../../engine/src/composition/telemetry'
import type { Result } from '../../../engine/src/result'
import { download } from '../host/files'
import { entityTarget } from '../panels/game-tools'
import { linkedGame } from '../panels/controls'
import { PlayControls } from './DebugPanels'
import { Failure } from './Failure'
import { Entry, type GameProps } from './GameFields'
import { TargetPicker } from './GamePanels'
import { Button } from './controls'
import { PanelBody } from './PanelBody'

function save(data: unknown, file: string) {
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), file + '.json')
}
const stamp = (tick: number) => String(tick / 1e6) + ' s'
const coverage: Record<CauseReport['coverage'], string> = {
  disabled: '수집 꺼짐',
  summary: '요약만 수집',
  initial: '초깃값',
  partial: '일부 기록',
  recorded: '기록됨',
}
function describe({ data: d }: TraceEntry) {
  switch (d.kind) {
    case 'change':
      return d.target + ' · ' + d.before + ' → ' + d.after
    case 'read':
      return d.source + ' = ' + d.value
    case 'input':
      return d.event + '(' + JSON.stringify(d.value) + ')'
    case 'compute': {
      const args = d.args ?? [d.left, d.right].filter((x) => x !== undefined)
      return d.op + (args.length ? '(' + args.join(', ') + ')' : '') + ' = ' + d.value
    }
    case 'test':
      return d.op + ' · ' + (d.accepted ? '참' : '거짓')
    case 'output':
      return d.name + ' → ' + d.value
    case 'effect':
      return d.change.target + ' · ' + d.change.kind
    case 'recover':
      return d.code + ' 복구'
    case 'failure':
      return d.code + ' 실패'
    case 'stage':
      return d.parent === undefined ? '단계 시작' : '단계 ' + d.parent + '에서 재개'
    case 'delivery':
      return '전달 ' + d.count + ' · 실패 ' + d.failed
  }
}

export function RuleGraph({ editor, id }: GameProps) {
  const target = entityTarget(editor, id)
  const [picked, choose] = useState('')
  const plan = linkedGame(editor.game)
  const ids = useMemo(() => {
    if (!target || !plan) return []
    const rules = plan.graph.rules.filter((r) => r.entity === target).map((r) => r.id)
    const fields = plan
      .fields(target)
      .filter((f) => isNumeric(f.schema) && f.schema.computed !== undefined)
    return [...rules, ...fields.map((f) => target + '.' + columnOf(f.ref))]
  }, [plan, target])
  const unit = ids.includes(picked) ? picked : ids[0]
  const result = useMemo(() => (unit ? plan?.explain({ unit, topic: 'plan' }) : undefined), [plan, unit])
  const row = result?.ok ? result.value.units[0] : undefined
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          target: <TargetPicker {...{ editor, id }} />,
          unit: row ? (
            <Entry name="규칙 또는 파생값" options={ids} value={unit} set={choose} />
          ) : (
            <p className="author-empty">
              {!target ? '엔티티를 선택하세요.' : '연결된 규칙이나 파생값이 없습니다.'}
            </p>
          ),
          graph: row && (
            <>
              <div className="flow-graph" aria-label="의존성 경로">
                <section>
                  <small>읽기</small>
                  <code>{row.reads.join(', ') || '직접 읽기 없음'}</code>
                </section>
                <section>
                  <small>{row.trigger === 'event' ? '이벤트' : (row.trigger ?? '파생 계산')}</small>
                  <strong>{row.id}</strong>
                </section>
                <section>
                  <small>쓰기 · 출력</small>
                  <code>{[...row.writes, ...(row.emits ?? [])].join(', ') || '직접 쓰기 없음'}</code>
                </section>
              </div>
              {row.unknownAccess && <small>외부 연산의 접근 범위를 확인할 수 없습니다.</small>}
            </>
          ),
          source: row && <code>simulation.game.{row.path.join('.')}</code>,
          export: row && (
            <div className="caption-row">
              <small>
                편집 v{editor.game.revision} · {row.instructions?.length ?? 0}개 명령
              </small>
              <Button
                icon={Download}
                label="계획 JSON 저장"
                onClick={() => save(result?.ok && result.value, 'plan')}
              />
            </div>
          ),
        }}
      />
      {result && !result.ok && <Failure error={result.error} />}
    </div>
  )
}

function Cause({ report }: { report: CauseReport }) {
  const list = report.entries.slice(-80)
  const sources = new Map(report.edges.map((e) => [e.to, e.from]))
  return (
    <>
      <div className="caption-row">
        <strong>
          {report.target} = {report.value}
        </strong>
        <Button icon={Download} label="원인 JSON 저장" onClick={() => save(report, 'cause')} />
      </div>
      <small>
        {stamp(report.tick)} · {coverage[report.coverage]} · 전체 누락 {report.omitted}건
      </small>
      {list.length < report.entries.length && <small>최근 80건 · 나머지는 JSON에서 확인하세요.</small>}
      <ol className="run-list trace-entries">
        {list.map((e) => (
          <li key={e.seq}>
            <small title={e.path.join('.')}>
              {stamp(e.tick)} · {e.unit} · #{e.seq}
              {sources.has(e.seq) && ' ← #' + sources.get(e.seq)}
            </small>
            <code>{describe(e)}</code>
          </li>
        ))}
      </ol>
    </>
  )
}

export function ExecutionTrace({ editor, id }: GameProps) {
  const run = editor.playback
  const target = entityTarget(editor, id)
  const fields =
    run.baseline && target
      ? (linkedGame(run.baseline)
          ?.fields(target)
          .filter((f) => isNumeric(f.schema)) ?? [])
      : []
  const [picked, choose] = useState('')
  const [level, configure] = useState('detail')
  const [sample, setSample] = useState<{ session: number; field: string; report: Result<CauseReport> }>()
  const field = fields.find((f) => columnOf(f.ref) === picked) ?? fields[0]
  const key = field && target + '.' + columnOf(field.ref)
  const result = sample?.session === run.session && sample.field === key ? sample.report : undefined
  const capture = () => {
    const report = field && run.explainCause(field.ref)
    if (report && key) setSample({ session: run.session, field: key, report })
  }
  return (
    <div className="studio-panel author-panel trace-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          playback: !run.baseline ? (
            <div className="trace-start">
              <Entry
                name="수집 수준"
                options={[
                  ['detail', '상세 추적'],
                  ['summary', '요약'],
                ]}
                value={level}
                set={configure}
              />
              <Button
                textOnly
                icon={Play}
                text="추적 시작"
                className="primary"
                label="추적 시작"
                onClick={() => run.command(editor.game, { kind: 'start', telemetry: { level } })}
              />
              <small>원인 조회에는 상세 추적이 필요합니다.</small>
            </div>
          ) : (
            <>
              <div className="trace-actions">
                <PlayControls editor={editor} compact />
                <Button
                  icon={Download}
                  label="입력 기록 JSON 저장"
                  onClick={() => save(run.recording(), 'replay')}
                />
              </div>
              {run.level !== 'detail' && (
                <p className="author-empty">
                  {run.level === 'off' ? '실행 기록 수집이 꺼져 있습니다.' : '요약만 수집 중입니다.'}{' '}
                  정지 후 상세 추적을 시작하세요.
                </p>
              )}
            </>
          ),
          target: run.baseline && <TargetPicker {...{ editor, id }} />,
          capture:
            run.baseline &&
            (field ? (
              <div className="caption-row trace-choice">
                <Entry
                  name="실행값"
                  value={columnOf(field.ref)}
                  options={fields.map((f) => columnOf(f.ref))}
                  set={choose}
                />
                <Button
                  textOnly
                  icon={Camera}
                  label="현재 원인 조회"
                  text="원인 조회"
                  onClick={capture}
                />
              </div>
            ) : (
              <small>{target ? '실행본에 수치 필드가 없습니다.' : '엔티티를 선택하세요.'}</small>
            )),
          report:
            run.baseline &&
            result &&
            (result.ok ? <Cause report={result.value} /> : <Failure error={result.error} />),
        }}
      />
      {run.error && <Failure error={run.error} />}
    </div>
  )
}

export function ExecutionMetrics({ editor, id }: GameProps) {
  const run = editor.playback
  const [sample, setSample] = useState<{ session: number; time: number; report: TelemetryReport }>()
  const report = run.baseline && sample?.session === run.session ? sample.report : undefined
  const capture = () => {
    const report = run.telemetry()
    if (report) setSample({ session: run.session, time: run.time, report })
  }
  return (
    <div className="studio-panel author-panel">
      <PanelBody
        editor={editor}
        id={id}
        sections={{
          capture: (
            <div className="caption-row">
              <strong>{run.baseline ? '실행 v' + run.baseline.revision : '실행 대기'}</strong>
              <Button
                textOnly
                icon={RefreshCw}
                text="지표 조회"
                label="지표 조회"
                disabled={!run.baseline}
                onClick={capture}
              />
            </div>
          ),
          recording: report && sample && (
            <div className="caption-row">
              <small>
                {sample.time.toFixed(3)} s ·{' '}
                {report.options.level === 'detail'
                  ? '상세'
                  : report.options.level === 'summary'
                    ? '요약'
                    : '꺼짐'}{' '}
                · 시드 {run.baseline?.world.seed}
              </small>
              <Button
                icon={Download}
                label="실행 기록 JSON 저장"
                onClick={() => save(report, 'telemetry')}
              />
            </div>
          ),
          metrics: report ? (
            report.options.level === 'off' ? (
              <p>수집이 꺼져 있습니다.</p>
            ) : (
              <dl className="trace-metrics">
                {Object.entries({
                  단계: report.metrics.stages,
                  평가: report.metrics.evaluations,
                  변경: report.metrics.changes,
                  출력: report.metrics.outputs,
                  실패: report.metrics.failures,
                  보관: report.entries.length,
                  누락: report.metrics.omitted,
                }).map(([name, value]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value.toLocaleString('ko-KR')}</dd>
                  </div>
                ))}
              </dl>
            )
          ) : (
            !run.baseline && <small>실행 추적에서 수집을 시작하세요.</small>
          ),
        }}
      />
    </div>
  )
}
