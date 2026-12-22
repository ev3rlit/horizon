import { useState } from 'react'
import { Network, Terminal, Activity, Braces, AlertTriangle } from 'lucide-react'
import type { WorldFrame } from '../../../../src/engine/worlds'
import type { Run } from './Inspector'
import { address, findWorld, type Row } from './model'
function Connect({ frame, run }: { frame: WorldFrame; run: Run }) {
  const [route, setRoute] = useState('')
  const [sender, setSender] = useState('')
  const [receiver, setReceiver] = useState('')
  const rule = frame.catalog.routes.find((r) => r.id === route)
  const from = findWorld(frame, sender)?.handle,
    to = findWorld(frame, receiver)?.handle
  const choices = (definition?: string) =>
    frame.worlds
      .filter((w) => w.definition === definition && w.mode === 'live')
      .map((w) => <option key={address(w.handle)}>{address(w.handle)}</option>)
  return (
    <div className="mw-route">
      <select
        aria-label="허용 경로"
        value={route}
        onChange={(e) => {
          setRoute(e.target.value)
          setSender('')
          setReceiver('')
        }}
      >
        <option value="">경로</option>
        {frame.catalog.routes.map((r) => (
          <option key={r.id}>{r.id}</option>
        ))}
      </select>
      <select
        aria-label="보내는 월드"
        value={from ? sender : ''}
        onChange={(e) => setSender(e.target.value)}
      >
        <option value="">발신</option>
        {choices(rule?.from)}
      </select>
      <span>→</span>
      <select
        aria-label="받는 월드"
        value={to ? receiver : ''}
        onChange={(e) => setReceiver(e.target.value)}
      >
        <option value="">수신</option>
        {choices(rule?.to)}
      </select>
      <button
        className="button"
        disabled={!from || !to || !rule}
        onClick={() => from && to && run({ op: 'connect', route, from, to })}
      >
        연결하기
      </button>
    </div>
  )
}
const tabs = [
  ['명령', Terminal],
  ['사건', Activity],
  ['연결', Network],
  ['진단', AlertTriangle],
  ['결과', Braces],
] as const
export type Tab = (typeof tabs)[number][0]
export type Output = { title: string; data: unknown }
export function Journal({
  frame,
  row,
  tab,
  choose,
  output,
  run,
}: {
  frame: WorldFrame
  row?: Row
  tab: Tab
  choose: (value: Tab) => void
  output?: Output
  run: Run
}) {
  return (
    <div className="mw-journal">
      <div className="mw-tabs">
        {tabs.map(([name, Icon]) => (
          <button key={name} aria-pressed={tab === name} onClick={() => choose(name)}>
            <Icon />
            {name}
            {name === '진단' && frame.diagnostics.length > 0 && <b>{frame.diagnostics.length}</b>}
          </button>
        ))}
        {tab === '사건' && row && (
          <button className="mw-last" onClick={() => run({ op: 'trace', target: row.handle }, true)}>
            전체 트레이스
          </button>
        )}
        {tab === '결과' && output && <code>{output.title}</code>}
      </div>
      <div className="mw-log" data-log={tab}>
        {tab === '명령' &&
          (frame.history.length ? (
            [...frame.history].reverse().map((item) => (
              <div
                key={item.sequence}
                data-source={item.source}
                data-op={item.op}
                data-target={item.target && address(item.target)}
                data-error={item.error?.code}
                className="mw-line"
              >
                <small>#{item.sequence}</small>
                <span>{item.source}</span>
                <code>{item.op}</code>
                <code>{item.target ? address(item.target) : 'runtime'}</code>
                {item.error ? (
                  <strong title={JSON.stringify(item.error)}>{item.error.code}</strong>
                ) : item.result ? (
                  <span>
                    {item.result.status} · {item.result.steps} 틱 · {item.result.time.toFixed(6)} s
                  </span>
                ) : (
                  <span>완료</span>
                )}
              </div>
            ))
          ) : (
            <p>아직 실행한 명령이 없습니다.</p>
          ))}
        {tab === '사건' &&
          row &&
          [...row.trace].reverse().map((item, index) => (
            <div className="mw-line" key={index}>
              <small>{row.trace.length - index}</small>
              <span>{item.kind}</span>
              <code>{item.name}</code>
              <code>{address(item.world)}</code>
              <span>{(item.tick / 1e6).toFixed(6)} s</span>
            </div>
          ))}
        {tab === '연결' && <Connect frame={frame} run={run} />}
        {tab === '연결' &&
          frame.connections.map((edge) => (
            <div className="mw-route" key={[edge.route, address(edge.from), address(edge.to)].join('/')}>
              <code>{edge.route}</code>
              <span>
                {address(edge.from)} → {address(edge.to)}
              </span>
              <button className="button" onClick={() => run({ op: 'disconnect', ...edge })}>
                연결 끊기
              </button>
            </div>
          ))}
        {tab === '진단' &&
          (frame.diagnostics.length ? (
            <pre>{JSON.stringify(frame.diagnostics, null, 2)}</pre>
          ) : (
            <p>런타임 진단이 없습니다.</p>
          ))}
        {tab === '결과' &&
          (output ? (
            <pre>{JSON.stringify(output.data, null, 2)}</pre>
          ) : (
            <p>검사기에서 조회한 결과를 이곳에 표시합니다.</p>
          ))}
      </div>
    </div>
  )
}
