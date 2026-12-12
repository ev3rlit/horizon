import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  Aperture,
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
  Pause,
  Play,
  Repeat2,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sun,
  Upload,
  Video,
  Wind,
  X,
} from 'lucide-react'
import { ThreeRenderer } from '../three/renderer'
import { Studio } from './controller'
import { timecode } from '../engine/shot'

function IconButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string
  onClick: () => void
  active?: boolean
  children: ReactNode
}) {
  return (
    <button
      className={'icon ' + (active ? 'active' : '')}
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
function Slider({
  name,
  value,
  min,
  max,
  step,
  unit = '',
  set,
}: {
  name: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  set: (v: number) => void
}) {
  return (
    <label className="slider">
      <span>{name}</span>
      <output>
        {Number(value.toFixed(2))}
        {unit}
      </output>
      <input
        type="range"
        aria-label={name}
        {...{ min, max, step, value }}
        onChange={(e) => set(e.target.valueAsNumber)}
      />
    </label>
  )
}
function Inspector({ s }: { s: Studio }) {
  const w = s.engine.world!,
    e = w.environment,
    fly = s.engine.manual
  return (
    <aside inert={s.loading}>
      <div className="heading">
        Inspector
        <IconButton
          label="Close inspector"
          onClick={() => {
            s.inspector = false
            s.refresh()
          }}
        >
          <X />
        </IconButton>
      </div>
      <section>
        <h3>
          <Sun />
          Lighting
        </h3>
        <Slider
          name="Sun elevation"
          value={e.elevation}
          min={1}
          max={80}
          step={1}
          unit="°"
          set={(v) => {
            e.elevation = v
            s.invalidate()
          }}
        />
        <Slider
          name="Azimuth"
          value={e.azimuth}
          min={-360}
          max={360}
          step={1}
          unit="°"
          set={(v) => {
            e.azimuth = v
            s.invalidate()
          }}
        />
        <Slider
          name="Exposure"
          value={w.render.exposure}
          min={0.1}
          max={4}
          step={0.01}
          set={(v) => {
            w.render.exposure = v
            s.invalidate()
          }}
        />
        <Slider
          name="Bloom"
          value={w.render.bloom}
          min={0}
          max={1}
          step={0.01}
          set={(v) => {
            w.render.bloom = v
            s.invalidate()
          }}
        />
      </section>
      <section>
        <h3>
          <Wind />
          Atmosphere
        </h3>
        <Slider
          name="Haze"
          value={e.haze}
          min={0}
          max={3}
          step={0.01}
          set={(v) => {
            e.haze = v
            s.invalidate()
          }}
        />
        <Slider
          name="Cloud cover"
          value={e.clouds}
          min={0}
          max={1}
          step={0.01}
          set={(v) => {
            e.clouds = v
            s.invalidate()
          }}
        />
        <Slider
          name="Wind"
          value={e.wind}
          min={-100}
          max={100}
          step={1}
          unit=" m/s"
          set={(v) => {
            e.wind = v
            s.invalidate()
          }}
        />
      </section>
      <section>
        <h3>
          <Aperture />
          Camera & output
        </h3>
        <label className="slider">
          Quality preset
          <select
            aria-label="Quality preset"
            disabled={s.loading}
            value={w.render.terrainCells}
            onChange={(ev) => s.setQuality(Number(ev.target.value) === 192 ? 'draft' : 'full')}
          >
            <option value="192">Draft · 192</option>
            <option value="384">Full · 384</option>
            {![192, 384].includes(w.render.terrainCells) && (
              <option value={w.render.terrainCells}>{w.render.terrainCells}</option>
            )}
          </select>
        </label>
        <Slider
          name="Render scale"
          value={w.render.resolution}
          min={0.4}
          max={2}
          step={0.05}
          unit="×"
          set={(v) => {
            w.render.resolution = v
            s.invalidate()
          }}
        />
        <Slider
          name="Fly speed"
          value={s.speed}
          min={5}
          max={1000}
          step={5}
          unit=" m/s"
          set={(v) => {
            s.speed = v
            s.refresh()
          }}
        />
        {fly && (
          <Slider
            name="Field of view"
            value={fly.fov}
            min={10}
            max={110}
            step={1}
            unit="°"
            set={(v) => {
              fly.fov = v
              s.invalidate()
            }}
          />
        )}
        <button className="line" onClick={() => s.setKey()}>
          <DiamondPlus />
          Set key at {timecode(s.engine.clock.time)}
        </button>
      </section>
      <section>
        <button className="line" onClick={() => s.exportWorld()}>
          <Download />
          Export world
        </button>
        <button className="line" onClick={() => s.load(s.active)}>
          <RotateCcw />
          Reload source
        </button>
      </section>
    </aside>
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
            label="Previous key"
            onClick={() => s.seek(keys.findLast((k) => k.at < clock.time - 0.001)?.at ?? 0)}
          >
            <SkipBack />
          </IconButton>
          <button
            className="play"
            title="Play / pause (Space)"
            aria-label={clock.playing ? 'Pause' : 'Play'}
            onClick={() => s.togglePlayback()}
          >
            {clock.playing ? <Pause /> : <Play />}
          </button>
          <IconButton
            label="Next key"
            onClick={() => s.seek(keys.find((k) => k.at > clock.time + 0.001)?.at ?? clock.duration)}
          >
            <SkipForward />
          </IconButton>
        </div>
        <div className="options">
          <IconButton
            label="Loop"
            active={clock.loop}
            onClick={() => {
              clock.loop = !clock.loop
              s.refresh()
            }}
          >
            <Repeat2 />
          </IconButton>
          <select
            aria-label="Playback speed"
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
          aria-label="Shot time"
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
  ['Space', 'Play or pause'],
  ['← →', 'Step one frame at 24 fps'],
  ['F', 'Toggle free camera'],
  ['Drag / Wheel', 'Look around / adjust FOV'],
  ['W A S D', 'Fly through the world'],
  ['Q E / Shift', 'Down, up / boost'],
  ['R', 'Return to first frame'],
  ['I', 'Toggle inspector'],
  ['P', 'Capture PNG'],
  ['H / Esc', 'Toggle / exit clean view'],
]
function Help({ close }: { close: () => void }) {
  return (
    <div className="veil" onClick={close}>
      <div className="help" onClick={(e) => e.stopPropagation()}>
        <div className="heading">
          <Keyboard />
          Controls
          <IconButton label="Close" onClick={close}>
            <X />
          </IconButton>
        </div>
        {shortcuts.map(([key, text]) => (
          <div key={key}>
            <span>{text}</span>
            <kbd>{key}</kbd>
          </div>
        ))}
        <p>
          Drop a world JSON onto the viewport to open it. Edits stay in memory until Reload source or
          exit. Export JSON to keep them.
        </p>
      </div>
    </div>
  )
}

function Workspace({ s }: { s: Studio }) {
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
          label="Exit clean view (Esc)"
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
          <button onClick={() => showMenu(!menu)} aria-expanded={menu} aria-label="Select world">
            <Globe2 />
            {world?.name ?? 'Open world'}
            <ChevronDown />
          </button>
          {menu && (
            <>
              <div className="outside" onClick={() => showMenu(false)} />
              <nav>
                <h3>Worlds</h3>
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
                <button
                  onClick={() => {
                    showMenu(false)
                    file.current?.click()
                  }}
                >
                  <Upload />
                  Import JSON
                </button>
                <button
                  onClick={() => {
                    showMenu(false)
                    s.exportWorld()
                  }}
                  disabled={!world}
                >
                  <Download />
                  Export world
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
        <button
          className={'backend ' + (s.perf ? 'active' : '')}
          title="Performance counters"
          onClick={() => {
            s.perf = !s.perf
            s.refresh()
          }}
        >
          <i />
          {s.renderer.backend}
          <Activity />
        </button>
        <div className="divider" />
        <IconButton label="Controls" onClick={() => showHelp(true)}>
          <CircleHelp />
        </IconButton>
        <IconButton
          label="Inspector (I)"
          active={s.inspector}
          onClick={() => {
            s.inspector = !s.inspector
            s.refresh()
          }}
        >
          <SlidersHorizontal />
        </IconButton>
        <button className="capture" title="Capture frame (P)" onClick={() => s.capture()}>
          <Camera />
          Capture
        </button>
      </header>
      <div className="overlay">
        <div className="viewtools">
          <button className="glass" title="Change camera mode (F)" onClick={() => s.toggleFly()}>
            {manual ? <Move3D /> : <Video />}
            {manual ? 'Free camera' : 'Cinematic'}
            <span>{s.pose?.fov.toFixed(0)}°</span>
          </button>
          {manual && (
            <button className="glass" disabled={s.loading} onClick={() => s.setKey()}>
              <DiamondPlus />
              Set key
            </button>
          )}
          <div className="spacer" />
          <button
            className="glass"
            title="Clean view (H)"
            aria-label="Clean view"
            onClick={() => {
              s.focus = true
              s.refresh()
            }}
          >
            <Maximize />
          </button>
        </div>
        {s.perf && (
          <div className="metrics">
            <b>{s.fps ? s.fps + ' FPS' : 'On demand'}</b>
            <div>
              {s.canvas.width} × {s.canvas.height}
            </div>
            <div>CPU submit {s.stats.submitMs.toFixed(2)} ms</div>
            <div>World load {s.generation.toFixed(1)} ms</div>
            <div>
              {s.stats.calls} draws · {s.stats.triangles.toLocaleString()} tris
            </div>
            <div>
              {s.stats.textures} textures · {s.stats.geometries} geometries
            </div>
          </div>
        )}
        {manual && (
          <div className="hint">
            WASD &nbsp; Move &nbsp; · &nbsp; QE &nbsp; Elevate &nbsp; · &nbsp; Shift &nbsp; Boost &nbsp;
            · &nbsp; F &nbsp; Return
          </div>
        )}
      </div>
      {s.inspector && world && <Inspector s={s} />}
      <Timeline s={s} />
      {help && <Help close={() => showHelp(false)} />}
    </>
  )
}
export function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [studio, setStudio] = useState<Studio>()
  const [failure, setFailure] = useState('')
  const [, refresh] = useReducer((v) => v + 1, 0)
  useEffect(() => {
    let s: Studio | undefined,
      closed = false
    const el = canvas.current!
    ThreeRenderer.create(el, new URLSearchParams(location.search).has('gl'))
      .then((renderer) => {
        if (closed) {
          renderer.dispose()
          return
        }
        s = new Studio(el, renderer, refresh)
        setStudio(s)
      })
      .catch((e) => {
        console.error(e)
        setFailure(
          'Renderer initialization failed. Check WebGPU or WebGL 2 support and graphics drivers. See README for GPU-free testing.\n' +
            e.message,
        )
      })
    return () => {
      closed = true
      s?.dispose()
    }
  }, [])
  return (
    <main
      className={studio?.focus ? 'focus' : studio?.inspector && studio.engine.world ? 'inspect' : ''}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const f = e.dataTransfer.files[0]
        if (f) void studio?.importFile(f)
      }}
    >
      <canvas ref={canvas} tabIndex={0} aria-label="World viewport" />
      {studio && <Workspace s={studio} />}
      {(!studio || studio.loading) && !failure && (
        <div className="loading">
          <Film />
          Preparing world…
        </div>
      )}
      {studio?.notice && <div className="notice">{studio.notice}</div>}
      {(failure || studio?.error) && (
        <div role="alert">
          {failure || studio?.error}
          {studio && (
            <IconButton
              label="Dismiss error"
              onClick={() => {
                studio.error = ''
                refresh()
              }}
            >
              <X />
            </IconButton>
          )}
        </div>
      )}
    </main>
  )
}
