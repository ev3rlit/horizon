import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Box, Check, ChevronRight, Crosshair, Layers, Moon, Pin, Sun } from 'lucide-react'
import { pipe } from 'everlight-engine/result'
import { everlight } from './design/everlight'
import { relay } from './design/relay'
import { variables, withMeter, roles, type Foundation } from './design/foundation'
import { preferences } from './design/preferences'
import './catalog.css'

const systems = { Everlight: everlight, Relay: relay }
const settings = preferences()
const captions = {
  canvas: '작업 영역',
  surface: '패널 표면',
  line: '구분선',
  text: '본문',
  muted: '보조 설명',
  action: '주요 행동',
  onAction: '행동 위 글자',
  focus: '키보드 초점',
  danger: '위험과 삭제',
}

function Emblem() {
  return (
    <svg className="emblem" viewBox="0 0 34 32" fill="currentColor" aria-hidden="true">
      <path d="M1 9 19 1h14L15 9zm0 10 18-8h14l-18 8zm0 10 18-8h14l-18 8z" />
    </svg>
  )
}

function Planes() {
  return (
    <svg className="planes" viewBox="0 0 330 160" aria-hidden="true" fill="none">
      {Array.from({ length: 18 }, (_, i) => (
        <g key={i} stroke="var(--line)" strokeWidth=".7" opacity=".48">
          <path d={'M' + (i * 24 - 270) + ' 0l340 160'} />
          <path d={'M' + (i * 24 + 150) + ' 0l-340 160'} />
        </g>
      ))}
      {[40, 20, 0].map((y) => (
        <g key={y} transform={'translate(0 ' + y + ')'}>
          <path
            d="m64 60 102-48 102 48-102 48Z"
            fill="var(--canvas)"
            fillOpacity=".8"
            stroke="var(--mark)"
          />
          <path d="m64 60 102-48 102 48-102 48Z" fill="var(--mark)" opacity={y === 0 ? 0.18 : 0.07} />
        </g>
      ))}
      <path d="M166 12v136M64 60v40m204-40v40" stroke="var(--mark)" strokeDasharray="2 4" />
      {[0, 1, 2].map((i) => (
        <path
          key={i}
          d={'M' + (123 + i * 19) + ' ' + (60 + i * 9) + 'l42-20 13 6-42 20z'}
          fill="var(--mark)"
        />
      ))}
    </svg>
  )
}

function Controls({ design }: { design: Foundation }) {
  const [saved, save] = React.useState(false)
  const [name, edit] = React.useState('North ridge')
  const { Button } = design
  return (
    <div className="pair">
      <div className="specimen">
        <h3>
          버튼 <code>Button</code>
        </h3>
        <div className="line">
          <Button tone="primary" disabled={saved || !name.trim()} onClick={() => save(true)}>
            {saved ? (
              <>
                <Check />
                저장됨
              </>
            ) : (
              '저장'
            )}
          </Button>
          <Button
            onClick={() => {
              edit('North ridge')
              save(false)
            }}
          >
            복원
          </Button>
          <Button
            tone="danger"
            disabled={!name}
            onClick={() => {
              edit('')
              save(false)
            }}
          >
            비우기
          </Button>
          <Button disabled>잠김</Button>
        </div>
        <label className="field">
          이름
          <input
            data-field=""
            value={name}
            placeholder="이름 입력"
            onChange={(e) => {
              edit(e.target.value)
              save(false)
            }}
          />
        </label>
        <small>한 화면의 임시 값만 변경합니다.</small>
      </div>
      <div className="specimen">
        <h3>
          수치 표시 <code>Meter</code>
        </h3>
        <div className="line">
          <design.Meter value={75} label="표시 예시" />
          <b>75%</b>
        </div>
        <label className="option">
          <input type="checkbox" checked={settings.borrowMeter()} onChange={settings.toggleMeter} />
          {design.name === 'Everlight' ? 'Relay의 분할 표시 사용' : 'Everlight의 연속 표시 사용'}
        </label>
        <small>값과 이름을 유지한 채 표시 부품만 교체합니다.</small>
      </div>
    </div>
  )
}

function Surfaces({ design }: { design: Foundation }) {
  const [level, change] = React.useState(64)
  const [fixed, pin] = React.useState(false)
  const { Button, Meter } = design
  return (
    <>
      <div className="surfaces">
        <article>
          <h3>
            <Layers />
            에디터
          </h3>
          <label className="read">
            출력 <output>{level}%</output>
            <input
              type="range"
              value={level}
              aria-label="출력"
              onChange={(e) => change(e.target.valueAsNumber)}
            />
          </label>
          <Button aria-pressed={fixed} onClick={() => pin(!fixed)}>
            <Pin />
            {fixed ? '고정 해제' : '대상 고정'}
          </Button>
        </article>
        <article>
          <h3>
            <Crosshair />
            게임 HUD
          </h3>
          <div className="read">
            출력 <output>{level}%</output>
          </div>
          <Meter value={level} label="HUD 출력" />
          <small>{fixed ? '선택에 고정됨' : '현재 선택'}</small>
        </article>
        <article className="world">
          <h3>
            <Box />
            월드 표식
          </h3>
          <div className="tag">
            {fixed && <Pin />}A-01 <strong>{level}%</strong>
          </div>
          <Box className="cube" strokeWidth={1.2} aria-hidden="true" />
        </article>
      </div>
      <small>같은 대상의 출력을 세 곳에 표시합니다. 표식은 웹에서 구성한 배치 예시입니다.</small>
    </>
  )
}

function Catalog() {
  React.useSyncExternalStore(settings.subscribe, settings.snapshot)
  const mode = settings.theme(),
    name = settings.system()
  const base = systems[name],
    other = name === 'Relay' ? everlight : relay
  const design = settings.borrowMeter() ? pipe(base, withMeter(other.Meter)) : base
  const { unit, corner, control, duration } = design.metrics
  const [role, inspect] = React.useState<(typeof roles)[number]>('action')
  const colors = design.colors[mode]
  return (
    <div className="page foundation" data-theme={mode} style={variables(design, mode)}>
      <header>
        <div className="wrap top">
          <b className="brand">
            <Emblem />
            Everlight
          </b>
          <nav>
            <a href="#foundations">기초 규칙</a>
            <a href="#components">컴포넌트</a>
            <a href="#surfaces">사용 예</a>
          </nav>
          <div className="modes" role="group" aria-label="디자인 시스템">
            {Object.keys(systems).map((id) => (
              <button key={id} aria-pressed={id === name} onClick={() => settings.choose(id)}>
                {id}
              </button>
            ))}
          </div>
          <button
            className="icon"
            aria-label={mode === 'light' ? '어둡게' : '밝게'}
            onClick={settings.toggleTheme}
          >
            {mode === 'light' ? <Moon /> : <Sun />}
          </button>
        </div>
      </header>
      <main className="wrap">
        <div className="hero">
          <div>
            <span className="eyebrow">
              DESIGN SYSTEM　/　{design.name === 'Everlight' ? '기본안' : '사용자 예시'}
            </span>
            <h1>{name}</h1>
            <p>
              {name === 'Everlight'
                ? '정밀한 편집과 빠른 판독을 위한 공통 디자인 언어'
                : '선명한 신호색과 구획으로 정보를 읽는 팀의 디자인 언어'}
            </p>
          </div>
          <Planes />
        </div>
        <section id="foundations">
          <h2>
            기초 규칙 <code>Foundations</code>
          </h2>
          <h3>
            색상 <code>Color</code>
          </h3>
          <div className="swatches">
            {roles.map((key) => (
              <button
                key={key}
                aria-label={captions[key]}
                aria-pressed={role === key}
                onClick={() => inspect(key)}
              >
                <span style={{ background: colors[key] }}>
                  {role === key && (
                    <Check
                      style={{
                        color:
                          key === 'text' || key === 'muted' || key === 'focus' || key === 'danger'
                            ? colors.canvas
                            : key === 'action'
                              ? colors.onAction
                              : key === 'onAction'
                                ? colors.action
                                : colors.text,
                      }}
                    />
                  )}
                </span>
                <code>{key}</code>
              </button>
            ))}
          </div>
          <div className="legend" aria-live="polite">
            <strong>{captions[role]}</strong>
            <code>var(--{role})</code>
            <code>{colors[role].toUpperCase()}</code>
          </div>
          <div className="pair">
            <div className="type">
              <h3>
                서체 <code>Typography</code>
              </h3>
              <div className="display">Aa 가 0123</div>
              <p>상태와 행동의 위계를 구분합니다.</p>
              <code>Position　X 018.20　Y 042.00</code>
            </div>
            <div>
              <h3>
                간격과 형태 <code>Space &amp; shape</code>
              </h3>
              <div className="steps">
                {[1, 2, 3, 4, 6, 8, 12].map((n) => (
                  <span key={n}>
                    <i style={{ height: n * unit }} />
                    <code>{n * unit}</code>
                  </span>
                ))}
              </div>
              <small>
                모서리 {corner}px　높이 {control}px　전환 {duration}ms
              </small>
            </div>
          </div>
        </section>
        <section id="components">
          <h2>
            컴포넌트 <code>Components</code>
          </h2>
          <Controls design={design} />
        </section>
        <section id="surfaces">
          <h2>
            같은 대상을 세 곳에 <code>Patterns</code>
          </h2>
          <Surfaces design={design} />
        </section>
        <footer>
          <a href="./workflows.html">
            작업 도구 합성 예제　·　주행 기록
            <ChevronRight />
          </a>
        </footer>
      </main>
    </div>
  )
}

createRoot(document.getElementById('catalog')!).render(<Catalog />)
