import { useState, useSyncExternalStore } from 'react'
import type { Root } from 'react-dom/client'
import { ArrowLeft, ExternalLink, Radio, Unplug, X } from 'lucide-react'
import type { WorldFrame } from '../../../../src/engine/worlds'
import mark from '../../mark.svg'
import { openClient, type Client } from './client'
import { address, findWorld, initialPanels, focus, type Index } from './model'
import { Toolbar, Registry, Inputs } from './Controls'
import { Viewport } from './Viewport'
import { Inspector, type Run } from './Inspector'
import { Journal, type Output, type Tab } from './Journal'
import './worlds.css'

function Workspace({ client, frame, linked }: { client: Client; frame: WorldFrame; linked: boolean }) {
  const [panels, setPanels] = useState(() => initialPanels(frame))
  const [tab, setTab] = useState<Tab>('명령')
  const [output, setOutput] = useState<Output>()
  const [error, setError] = useState('')
  const choose = (id: string, slot?: Index) => setPanels((state) => focus(state, id, slot))
  const selected = panels.views[panels.active]
  const row = findWorld(frame, selected)
  const run: Run = async (command, reveal = false) => {
    const result = await client.send(command)
    if (!result.ok) {
      const { code, path } = result.error
      setError([command.op, code, path.join('.')].filter(Boolean).join(' · '))
      setOutput({ title: command.op, data: result.error })
      setTab('결과')
      return false
    }
    setError('')
    if (reveal) {
      setOutput({ title: command.op, data: result.value })
      setTab('결과')
    }
    if (['create', 'reset', 'restore', 'fork'].includes(command.op)) {
      const { handle } = result.value as { handle: RowHandle }
      choose(address(handle), panels.active)
    }
    return true
  }
  return (
    <div className="mw-editor" data-session={linked ? 'live' : 'local'} data-selected={selected}>
      <div className="mw-bar">
        <img alt="" src={mark} />
        <strong>Everlight</strong>
        <span>/</span>
        <h1>월드 관리자</h1>
        <div className="mw-connection">
          <Radio />
          {linked ? '게임 연결됨' : '독립 실행'}
        </div>
        <a href="./?project=open" className="button">
          <ArrowLeft />
          월드 열기
        </a>
      </div>
      <Registry frame={frame} selected={selected} select={choose} run={run} />
      <div className="mw-work">
        <Toolbar row={row} frame={frame} run={run} />
        <div className="mw-views">
          {([0, 1] as const).map((index) => (
            <Viewport
              key={index}
              frame={frame}
              index={index}
              pinned={panels.views[index]}
              active={panels.active === index}
              select={(id) => choose(id, index)}
            />
          ))}
        </div>
        <Inputs frame={frame} row={row} run={run} />
        <Journal frame={frame} row={row} tab={tab} choose={setTab} output={output} run={run} />
      </div>
      <Inspector frame={frame} row={row} run={run} />
      {error && (
        <div role="alert" className="mw-error">
          {error}
          <button className="button" aria-label="오류 닫기" onClick={() => setError('')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}
type RowHandle = WorldFrame['worlds'][number]['handle']

function Screen({ client }: { client: Client }) {
  const { state, frame } = useSyncExternalStore(client.subscribe, client.read)
  if (frame) return <Workspace client={client} frame={frame} linked={state === 'live'} />
  return (
    <div className="project-open">
      <div role="status">
        <Unplug />
        <h1>{state === 'waiting' ? '게임 연결 대기 중' : '게임 연결이 종료됐습니다.'}</h1>
        <p>
          {state === 'waiting'
            ? '같은 서버의 전투 화면을 열면 실행 중인 월드가 표시됩니다.'
            : '전투 화면을 다시 열고 이 창을 새로고침하세요.'}
        </p>
        <a className="button primary" href="../" rel="noopener" target="_blank">
          <ExternalLink />
          전투 화면 열기
        </a>
        {state === 'disconnected' && (
          <button className="button" onClick={() => location.reload()}>
            새로고침
          </button>
        )}
      </div>
    </div>
  )
}

export function mount(root: Root) {
  document.title = 'Everlight · 월드 관리자'
  const client = openClient()
  root.render(<Screen client={client} />)
  return client.close
}
