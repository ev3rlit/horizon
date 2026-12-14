import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  Images,
  Undo2,
  Redo2,
  FolderOpen,
  Save,
  Camera,
  Check,
  ChevronDown,
  CircleHelp,
  DiamondPlus,
  Download,
  Film,
  Globe2,
  Keyboard,
  Maximize,
  Minimize,
  Move3D,
  Mountain,
  Map as MapIcon,
  Pause,
  Play,
  Repeat2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Upload,
  Video,
  X,
} from 'lucide-react'
import { Inspector, FrameInput } from './Inspector'
import { desktop, shortcut } from '../host/platform'
import { metrics } from '../host/metrics'
import type { Studio } from './controller'
import { timecode } from '../engine/shot'

const ReliefMap = lazy(() => import('./ReliefMap'))
const FieldGuide = lazy(() => import('./FieldGuide'))

function IconButton({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  active?: boolean
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <button
      className={'icon ' + (active ? 'active' : '')}
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
function Logo() {
  return (
    <div className="logo">
      <svg width="30" height="30" viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
        <path d="M17.9 1 1 32l12.8-7.3 4.1-12.1 4.1 12.1L35 32Z" />
        <path d="m18 20 3.1 8.1L18 35l-3.1-6.9z" fill="var(--accent)" />
      </svg>
      <span>
        ASTRA <b>ENGINE</b>
      </span>
    </div>
  )
}
function Timeline({ s }: { s: Studio }) {
  const { clock, world } = s.engine
  const keys = world?.camera ?? []
  const interval = Math.max(1, Math.ceil(clock.duration / 60))
  const ticks = Array.from({ length: Math.floor(clock.duration / interval) + 1 }, (_, i) => i * interval)
  return (
    <footer>
      <div className="controls">
        <div className="time">
          {timecode(clock.time)} <span>/</span> <b>{timecode(clock.duration)}</b>
        </div>
        <div className="transport">
          <IconButton
            label="이전 키"
            onClick={() => s.seek(keys.findLast((k) => k.at < clock.time - 0.001)?.at ?? 0)}
          >
            <SkipBack />
          </IconButton>
          <button
            className="play"
            title="Play / pause (Space)"
            aria-label={clock.playing ? '일시 정지' : '재생'}
            onClick={() => s.togglePlayback()}
          >
            {clock.playing ? <Pause /> : <Play />}
          </button>
          <IconButton
            label="다음 키"
            onClick={() => s.seek(keys.find((k) => k.at > clock.time + 0.001)?.at ?? clock.duration)}
          >
            <SkipForward />
          </IconButton>
        </div>
        <div className="options">
          <FrameInput s={s} />
          <IconButton
            label="반복"
            active={clock.loop}
            onClick={() => {
              clock.loop = !clock.loop
              s.refresh()
            }}
          >
            <Repeat2 />
          </IconButton>
          <select
            aria-label="재생 속도"
            value={clock.rate}
            onChange={(e) => {
              clock.rate = Number(e.target.value)
              s.refresh()
            }}
          >
            {[0.25, 0.5, 1, 1.5, 2].map((v) => (
              <option key={v} value={v}>
                {v}×
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="ruler">
        {ticks.map((t) => (
          <i key={t} style={{ left: (t / clock.duration) * 100 + '%' }}>
            {t % (5 * interval) === 0 && <span>{t}s</span>}
          </i>
        ))}
        <div className="track">
          <div style={{ width: (clock.time / clock.duration) * 100 + '%' }} />
        </div>
        {keys.map((k) => (
          <b key={k.at} style={{ left: (k.at / clock.duration) * 100 + '%' }} />
        ))}
        <div className="head" style={{ left: (clock.time / clock.duration) * 100 + '%' }} />
        <input
          type="range"
          aria-label="재생 시각"
          min="0"
          max={clock.duration}
          step="any"
          value={clock.time}
          onChange={(e) => s.seek(e.target.valueAsNumber)}
        />
      </div>
    </footer>
  )
}
const shortcuts = [
  ['Space', '재생 / 일시 정지'],
  ['← → / J', '한 프레임씩 이동 / 번호로 이동'],
  ['M', '지형 지도에서 카메라 위치 지정'],
  ['L / Shift+L', '길 따라 이동 / 반대 방향 · W/S 앞뒤 · A/D 벗어나기'],
  ['T', '지표 추적 · Q/E로 지표·수면 위 높이 조절'],
  ['F / R', '자유 카메라 전환 / 시작점 복귀'],
  ['드래그 / 휠', '시선 회전 / 화각 조절'],
  ['W A S D / Q E', '전후좌우 / 하강과 상승'],
  ['− + / Shift', '이동 속도 변경 / 가속'],
  ['B / I', '시점 추가 / 속성 패널'],
  ['클릭', '생성기 선택'],
  ['G / H / Esc', '2.40:1 / 화면 정리 / 복귀'],
  ['V', '이동 중 자동 해상도 · 정지하면 설정한 크기로 복귀'],
  ['P / Shift P', '설정한 크기 / 2592 × 1080 PNG'],
  [shortcut + 'Z / ' + shortcut + 'Shift+Z', '실행 취소 / 다시 실행'],
  [shortcut + 'S', '월드 저장'],
  ['`', 'GPU 진단'],
]
function Help({ close }: { close: () => void }) {
  return (
    <div className="veil" onClick={close}>
      <div className="help" onClick={(e) => e.stopPropagation()}>
        <div className="heading">
          <Keyboard />
          단축키
          <IconButton label="닫기" onClick={close}>
            <X />
          </IconButton>
        </div>
        {shortcuts.map(([key, text]) => (
          <div key={key}>
            <span>{text}</span>
            <kbd>{key}</kbd>
          </div>
        ))}
        <p>JSON을 뷰포트로 끌어서 열 수 있습니다. 원본을 다시 읽거나 종료하기 전에 월드를 저장하세요.</p>
      </div>
    </div>
  )
}

function Workspace({ s }: { s: Studio }) {
  const guide = s.tool === 'guide'
  const [menu, showMenu] = useState(false),
    [help, showHelp] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const { world, manual } = s.engine
  useEffect(() => {
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        showMenu(false)
        showHelp(false)
      }
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [])
  if (s.focus)
    return (
      <div className="exit">
        <IconButton
          label="편집 화면 복귀 (Esc)"
          onClick={() => {
            s.focus = false
            s.refresh()
          }}
        >
          <Minimize />
        </IconButton>
      </div>
    )
  return (
    <>
      <header>
        <Logo />
        <div className="divider" />
        <div className="picker">
          <button onClick={() => showMenu(!menu)} aria-expanded={menu} aria-label="월드 선택">
            <Globe2 />
            {world?.name ?? '월드 열기'}
            <ChevronDown />
          </button>
          {menu && (
            <>
              <div className="outside" onClick={() => showMenu(false)} />
              <nav>
                <h3>월드</h3>
                {s.choices.map(({ id, name }) => (
                  <button
                    key={id}
                    onClick={() => {
                      showMenu(false)
                      if (id !== s.active) void s.load(id)
                    }}
                  >
                    <Globe2 />
                    {name}
                    {s.active === id && <Check />}
                  </button>
                ))}
                {desktop && (
                  <button
                    onClick={() => {
                      showMenu(false)
                      void s.importSource(desktop!.openWorld())
                    }}
                  >
                    <FolderOpen /> 월드 열기 <kbd>{shortcut}O</kbd>
                  </button>
                )}
                <button
                  onClick={() => {
                    showMenu(false)
                    file.current?.click()
                  }}
                >
                  <Upload />
                  JSON 가져오기
                </button>
                {desktop && (
                  <button
                    disabled={!world || s.loading}
                    onClick={() => {
                      showMenu(false)
                      void s.saveAs()
                    }}
                  >
                    <Save /> 월드 저장 <kbd>{shortcut}S</kbd>
                  </button>
                )}
                <button
                  onClick={() => {
                    showMenu(false)
                    void s.exportWorld()
                  }}
                  disabled={!world}
                >
                  <Download />
                  JSON 내보내기
                </button>
              </nav>
            </>
          )}
          <input
            hidden
            type="file"
            ref={file}
            accept=".json"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void s.importFile(f)
              e.target.value = ''
            }}
          />
        </div>
        <div className="spacer" />
        <div className="history">
          <IconButton
            label="실행 취소"
            disabled={s.loading || !s.history.peek('undo')}
            onClick={() => void s.travel('undo')}
          >
            <Undo2 />
          </IconButton>
          <IconButton
            label="다시 실행"
            disabled={s.loading || !s.history.peek('redo')}
            onClick={() => void s.travel('redo')}
          >
            <Redo2 />
          </IconButton>
        </div>
        <div className="divider" />
        <button
          className={'backend ' + (s.perf ? 'active' : '')}
          title="성능 진단"
          onClick={() => {
            s.perf = !s.perf
            s.refresh()
          }}
        >
          <i />
          {s.renderer.backend}
          {s.renderer.device.software && <span className="software">SW</span>}
          <Activity />
        </button>
        <div className="divider" />
        <IconButton label="단축키" onClick={() => showHelp(true)}>
          <CircleHelp />
        </IconButton>
        <IconButton
          label="속성 (I)"
          active={s.inspector}
          onClick={() => {
            s.inspector = !s.inspector
            s.refresh()
          }}
        >
          <SlidersHorizontal />
        </IconButton>
        <button
          className="capture"
          disabled={!world || s.loading || s.capturing || s.renderer.lost.aborted}
          title="현재 크기 PNG (P) · 고해상도 PNG (Shift+P)"
          onClick={(e) => void s.capture(e.shiftKey)}
        >
          <Camera />
          {s.capturing ? '캡처 중' : '캡처'}
        </button>
      </header>
      <div className="overlay">
        <div className="viewtools">
          <button className="glass" title="카메라 전환 (F)" onClick={() => s.toggleFly()}>
            {manual ? <Move3D /> : <Video />}
            {s.following ? '지표 추적' : manual ? '자유 카메라' : '경로 카메라'}
            <span>{s.pose?.fov.toFixed(0)}°</span>
          </button>
          <button
            className="glass"
            title="지표 추적 (T)"
            aria-label="지표 추적"
            disabled={s.loading}
            aria-pressed={s.following}
            onClick={() => s.toggleTerrain()}
          >
            <Mountain />
            {s.following && <span>{manual!.clearance!.toFixed(2)} m</span>}
          </button>
          {s.engine.world?.terrain.elevation?.trail && (
            <button
              className="glass"
              title="길 따라 이동 (L) · 반대로 보기 (Shift+L)"
              aria-label="길 따라 이동"
              aria-pressed={!!s.engine.onTrail}
              disabled={s.loading}
              onClick={(e) => s.toggleTrail(e.shiftKey)}
            >
              길 따라 이동
              {s.engine.onTrail && (
                <span>
                  {s.engine.onTrail.reverse ? '←' : '→'} {Math.round(s.engine.onTrail.station)} m
                </span>
              )}
            </button>
          )}
          {manual && (
            <button className="glass" disabled={s.loading} onClick={() => s.setKey()}>
              <DiamondPlus />키 저장
            </button>
          )}
          <div className="spacer" />
          <button
            className="glass guide-toggle"
            title="지형 지도 (M)"
            aria-label="지형 지도"
            disabled={!s.engine.terrain}
            aria-pressed={s.tool === 'map'}
            onClick={() => s.toggleTool('map')}
          >
            <MapIcon />
          </button>
          <button
            className="glass guide-toggle"
            title="지형 참고 사진"
            aria-label="지형 참고 사진"
            aria-pressed={guide}
            onClick={() => s.toggleTool('guide')}
          >
            <Images />
            <strong>참고 사진</strong>
          </button>
          <button
            className={'glass gate-toggle ' + (s.gate ? 'on' : '')}
            aria-label="2.40:1 구도"
            aria-pressed={s.gate}
            title="캡처 구도 (G)"
            onClick={() => s.toggleGate()}
          >
            2.40:1
          </button>
          <button
            className="glass"
            title="화면 정리 (H)"
            aria-label="화면 정리"
            onClick={() => {
              s.focus = true
              s.refresh()
            }}
          >
            <Maximize />
          </button>
        </div>
        {s.tool === 'map' && s.engine.terrain && (
          <Suspense fallback={null}>
            <ReliefMap key={s.active} s={s} terrain={s.engine.terrain} />
          </Suspense>
        )}
        {guide && (
          <Suspense fallback={null}>
            <FieldGuide key={s.active} s={s} close={() => s.toggleTool()} />
          </Suspense>
        )}
        {s.perf && (
          <div className="metrics">
            {metrics(s).map((line, i) => (i === 0 ? <b key={i}>{line}</b> : <div key={i}>{line}</div>))}
          </div>
        )}
        {s.renderer.sandInspection ? (
          <div
            className="hint sand-legend"
            role="group"
            aria-label={s.document?.terrain.elevation?.piedmont ? '산지 범례' : '모래 범례'}
          >
            {s.renderer.sandInspection === 'materials' ? (
              [
                ['암석', '#ff6542'],
                ['자갈', '#21d9f2'],
                ['모래', '#ffcd39'],
                ['마른땅', '#b562f1'],
              ].map(([label, color]) => (
                <span key={label}>
                  <i style={{ background: color }} />
                  {label}
                </span>
              ))
            ) : s.renderer.sandInspection === 'relief' ? (
              <span>단색 지형</span>
            ) : s.renderer.sandInspection === 'bed' || s.renderer.sandInspection === 'sediment' ? (
              <>
                <span>
                  <i style={{ background: '#ff973c' }} />
                  침식
                </span>
                <span>
                  <i style={{ background: '#44e2ff' }} />
                  퇴적
                </span>
              </>
            ) : (
              <>
                <span>
                  <i style={{ background: '#ff4e56' }} />
                  바람 그늘
                </span>
                <span>
                  <i style={{ background: '#5fdb84' }} />
                  모래결
                </span>
                <span>
                  <i style={{ background: '#598aff' }} />
                  비산
                </span>
              </>
            )}
            <button
              type="button"
              aria-label={
                s.document?.terrain.elevation?.piedmont ? '산지 진단 닫기' : '모래 마스크 닫기'
              }
              onClick={() => {
                s.renderer.sandInspection = false
                s.invalidate()
              }}
            >
              원래 색 <X />
            </button>
          </div>
        ) : (
          manual && (
            <div className="hint">
              WASD 이동 · QE 높이 · T 지표 추적 · Shift 가속 · {Number(s.speed.toFixed(2))} m/s · F 복귀
            </div>
          )
        )}
      </div>
      {s.inspector && world && <Inspector s={s} />}
      <Timeline s={s} />
      {help && <Help close={() => showHelp(false)} />}
    </>
  )
}
export function App({ s, failure }: { s?: Studio; failure: string }) {
  return (
    <>
      {s && <Workspace s={s} />}
      {(!s || s.loading) && !failure && (
        <div className="loading">
          <Film /> 월드 준비 중…
        </div>
      )}
      {s?.notice && !s.focus && (
        <div className="notice" role="status">
          {s.notice}
        </div>
      )}
      {(failure || s?.error) && (
        <div role="alert">
          {failure || s?.error}
          {s && !s.renderer.lost.aborted && (
            <IconButton
              label="오류 닫기"
              onClick={() => {
                s.error = ''
                s.refresh()
              }}
            >
              <X />
            </IconButton>
          )}
        </div>
      )}
    </>
  )
}
