import * as React from 'react'
import { z } from 'zod'
import { combined } from './compose'
import { everlight } from './everlight'
import { replay } from './replay'
import { full, Interval } from './recording'
import { session, Workspace } from './workspace'

const kits = { Everlight: everlight, Replay: replay, 합성: combined }
const modes = z.enum(['Everlight', 'Replay', '합성'])
export const Settings = z.strictObject({ mode: modes, selection: Interval })
type Settings = z.infer<typeof Settings>
const defaults: Settings = { mode: '합성', selection: full }

function connect({ mode, selection }: Settings) {
  return { mode, active: session(kits[mode], selection) }
}

export function Demo({
  initial = defaults,
  remember,
}: {
  initial?: Settings
  remember?: (settings: Settings) => void
}) {
  const [{ mode, active }, setDesk] = React.useState(() => connect(initial))
  React.useEffect(() => {
    if (remember)
      return active.selected.subscribe(() => remember({ mode, selection: active.selected.read() }))
  }, [active, mode, remember])

  function switchMode(next: Settings['mode']) {
    if (next === mode) return
    const settings = { mode: next, selection: active.selected.read() }
    setDesk(connect(settings))
    remember?.(settings)
  }

  return (
    <article className="telemetry" lang="ko">
      <header>
        <h2>
          <span aria-hidden="true" /> Rally 07 <small>주행 기록</small>
        </h2>
        <div role="group" aria-label="작업 도구">
          {modes.options.map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={mode === name}
              onClick={() => switchMode(name)}
            >
              {name === 'Everlight' ? '상태 보기' : name === 'Replay' ? '구간 비교' : name}
            </button>
          ))}
        </div>
      </header>
      <Workspace key={mode} active={active} />
      <details>
        <summary>실행 규칙 · {active.kit.plan.rules.length}개</summary>
        <pre>
          <code>{active.kit.plan.rules.map((rule) => JSON.stringify(rule)).join('\n')}</code>
        </pre>
      </details>
    </article>
  )
}
