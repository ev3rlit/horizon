import { useEffect, useMemo, useRef, useState, useCallback, type CSSProperties } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CircleOff,
  Download,
  Library,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Minus,
  Mouse,
  Network,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scan,
  Search,
  Shuffle,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Sun,
  Undo2,
  X,
} from 'lucide-react'
import {
  compileMaterialTransfer,
  type MaterialTransfer,
  type MaterialGraphFile,
} from '@everlight/rendering/material'
import {
  catalogEntries,
  catalogVariants,
  openCatalogEntry,
} from '../../../examples/rendering/materials/catalog'
import { specimen, type Values } from '../../../examples/rendering/materials/sphere/specimen'
import {
  baker,
  previewCache,
  resolutions,
  spawnWorker,
  type SpawnWorker,
} from '../../../examples/rendering/materials/sphere/client'
import type {
  SphereMaps,
  DetailWindow,
  SphereDetail,
} from '../../../examples/rendering/materials/sphere/bake'
import {
  lighting,
  studioDefaults,
  type StudioSettings,
} from '../../../examples/rendering/materials/sphere/studio'
import { createMaterialLibrary, dimensions, type LibraryItem } from './material-library'
import { SphereView } from './SphereView'
import atlas from '../../../examples/rendering/materials/sphere/swatches.webp'
import mark from '../mark.svg'
import './material-sphere.css'

const library = createMaterialLibrary({
  entries: catalogEntries,
  variants: catalogVariants,
  open: openCatalogEntry,
})
const recommended = [
  'copper',
  'brass',
  'black_oak_veneer',
  'red_brick',
  'gold',
  'marble_01',
  'jade',
  'bark_platanus',
  'brown_leather',
  'cobblestone_floor_02',
  'titanium',
  'tinted_glass',
  'granite_tile',
  'rusty_metal_02',
  'blue_painted_planks',
  'hessian_380',
  'brick_wall_001',
  'skin',
  'acrylic',
  'silver',
  'concrete_wall_005',
  'bark_bluegum',
  'coast_sand_01',
  'frosted_glass',
  'cut_gem',
  'molded',
  'water_layer',
]
const rank = new Map(recommended.map((id, i) => [id, i]))
const order = new Map(catalogEntries.map((e, i) => [e.id, i]))
const families = Array.from(new Map(library.entries.map((e) => [e.family, e.familyLabel]))).sort(
  ([a], [b]) => a.localeCompare(b),
)
const names: Record<string, string> = {
  pitchM: '무늬 간격',
  detailM: '세부 간격',
  lumaDetail: '밝기 잔무늬 강도',
  lumaSizeM: '밝기 잔무늬 간격',
  normalDepthM: '법선 요철 깊이',
  normalSizeM: '법선 요철 간격',
  depthM: '요철 깊이',
  strength: '보조 무늬',
  roughness: '거칠기',
  direction: '결 방향',
  crossAngle: '교차 방향',
  detail: '세부 무늬',
  finish: '마감',
  seed: '시드',
  deposit: '침착',
  wear: '마모',
  oxide: '산화',
  contact: '접촉 마모',
  grooves: '연마 자국',
  tarnish: '변색',
  prints: '지문',
  veins: '맥',
  pores: '모공',
  creases: '주름',
  residue: '잔여물',
  mouldLine: '성형선',
  scuffs: '긁힘',
  scratches: '미세 흠집',
  cracks: '균열',
  cleavage: '쪼개짐',
  crazing: '잔금',
  loss: '건조',
  etch: '부식',
}
const variants: Record<string, string> = {
  raw: '원재료',
  oxidized: '산화',
  patinated: '녹청',
  worn: '마모',
  satin: '새틴',
  handle: '손잡이',
  recess: '홈',
  polished: '광택',
  brushed: '헤어라인',
  rotated: '회전',
  tarnished: '변색',
  clear: '투명',
  crossed: '교차',
  handled: '손자국',
  thin: '얇게',
  thick: '두껍게',
  bare: '기본',
  anodized: '아노다이징',
  mirror: '거울',
  wet: '습윤',
  dry: '건조',
}
const microInputs = ['lumaDetail', 'lumaSizeM', 'normalDepthM', 'normalSizeM']
const priority = [
  'roughness',
  ...microInputs,
  'oxide',
  'contact',
  'wear',
  'deposit',
  'finish',
  'detail',
  'strength',
  'pitchM',
  'detailM',
  'depthM',
  'direction',
  'crossAngle',
  'seed',
]
function rankKey(key: string) {
  const i = priority.indexOf(key)
  return i === -1 ? 6 : i
}
const url = new URLSearchParams(location.search)
const first =
  library.entries.find((e) => e.id === url.get('material')) ?? library.get('catalog.x.copper@1')!
const initialVariant =
  first.id === 'copper' && !url.has('material') ? 'oxidized' : (url.get('variant') ?? undefined)
const format = (n: number) => Number(n.toPrecision(4)).toString()

function Swatch({ entry }: { entry: LibraryItem }) {
  const i = order.get(entry.id)!
  return entry.extentM ? (
    <span
      aria-hidden="true"
      className="ms-swatch"
      style={{
        backgroundImage: 'url(' + atlas + ')',
        backgroundPosition: ((i % 32) / 31) * 100 + '% ' + (Math.floor(i / 32) / 28) * 100 + '%',
      }}
    />
  ) : (
    <CircleOff className="ms-missing" />
  )
}
const wavelengths = Array.from({ length: 23 }, (_, i) => 430 + i * 10)
const roles = [
  ['reflected', '반사', '#e0bc79'],
  ['transmitted', '투과', '#80cce3'],
  ['scattered', '산란', '#aa9aed'],
  ['absorbed', '흡수', '#a1acb9'],
] as const
function response(spec: MaterialTransfer, maps: SphereMaps, angle: number) {
  const offset = 4 * Math.floor(maps.size / 2) * (maps.size + 1)
  const linear = (channel: number) => {
    const s = maps.color[offset + channel] / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const tangent = Math.tan((angle * Math.PI) / 180)
  return compileMaterialTransfer(spec)({
    wavelengthsNm: wavelengths,
    originM: [-tangent, 0, 1],
    direction: [tangent, 0, -1],
    albedo: [linear(0), linear(1), linear(2)],
    metallic: maps.orm[offset + 2] / 255,
  })
}
// The display sphere uses a reduced lighting model. This probe uses the actual
// stack and path solver, with the centre texel as its linear colour input.
function OpticalProbe({ spec, maps }: { spec: MaterialTransfer; maps: SphereMaps }) {
  const [open, toggle] = useState(false)
  const [angle, setAngle] = useState(30)
  const [wave, setWave] = useState(550)
  const paths = useMemo(() => {
    if (!open) return undefined
    try {
      return response(spec, maps, angle)
    } catch {
      return null
    }
  }, [spec, maps, angle, open])
  const sample = paths?.[(wave - 430) / 10]
  const x = wave - 430
  return (
    <details className="ms-response" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>파장별 광학 응답</summary>
      <small>
        구체 표시는 광학 경계를 단순화합니다. 그래프는 시편 중앙의 색과 금속도, 선언한 매질을 사용합니다.
      </small>
      <Slider
        label="입사각"
        min={0}
        max={60}
        step={1}
        value={angle}
        change={setAngle}
        digits={0}
        unit="°"
      />
      {paths === null && <small role="alert">이 조건에서 광선을 계산할 수 없습니다.</small>}
      {sample && paths && (
        <>
          <svg viewBox="-34 -6 260 124" role="img" aria-label="430에서 650 나노미터까지 광 에너지 비율">
            <g fill="currentColor" fontSize="9" fontFamily="var(--ms-mono)">
              {[0, 50, 100].map((y) => (
                <text key={y} x="-6" y={y + 3} textAnchor="end">
                  {100 - y}%
                </text>
              ))}
              <text x="0" y="114">
                430
              </text>
              <text x="120" y="114" textAnchor="middle">
                550
              </text>
              <text x="220" y="114" textAnchor="end">
                650 nm
              </text>
            </g>
            {[0, 25, 50, 75, 100].map((y) => (
              <path key={y} d={'M0 ' + y + 'h220'} stroke="currentColor" opacity=".16" />
            ))}
            <path d={'M' + x + ' 0v100'} stroke="currentColor" opacity=".6" strokeDasharray="3 3" />
            {roles.map(([name, , color]) => (
              <g key={name} fill={color}>
                <polyline
                  fill="none"
                  stroke={color}
                  strokeWidth="1.5"
                  points={paths.map((p, i) => i * 10 + ',' + (1 - p[name]) * 100).join(' ')}
                />
                <circle r="2.4" cx={x} cy={(1 - sample[name]) * 100} />
              </g>
            ))}
          </svg>
          <Slider
            label="파장"
            min={430}
            max={650}
            step={10}
            value={wave}
            change={setWave}
            digits={0}
            unit=" nm"
          />
          <div className="ms-info" data-optics={sample.wavelengthNm}>
            {roles.flatMap(([name, label, color]) => [
              <span key={name} style={{ color }}>
                {label}
              </span>,
              <span key={name + '-value'} data-energy={name}>
                {(100 * sample[name]).toFixed(2)}%
              </span>,
            ])}
            <span>잔여 에너지</span>
            <span data-energy="remaining">{(sample.remaining * 100).toFixed(3)}%</span>
            <span>경계 교차</span>
            <span>{sample.events.length}회</span>
          </div>
          {sample.remaining > 0.005 && <small role="status">미계산 에너지가 0.5%를 넘습니다.</small>}
          <small>
            {spec.regions.some((r) => r.material.spectrum)
              ? '파장별 굴절률 표를 사용합니다.'
              : '세 색상 대역과 광학 모델로 추정합니다.'}
          </small>
        </>
      )}
    </details>
  )
}
function Slider({
  label,
  min,
  max,
  step,
  value,
  change,
  unit = '',
  digits = 2,
}: {
  label: string
  min: number
  max: number
  step: number
  value: number
  change: (n: number) => void
  unit?: string
  digits?: number
}) {
  return (
    <label className="ms-slider">
      <span>{label}</span>
      <output>
        {digits < 0 ? format(value) : value.toFixed(digits)}
        {unit}
      </output>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => change(e.target.valueAsNumber)}
        style={
          {
            '--fill': Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) + '%',
          } as CSSProperties
        }
      />
    </label>
  )
}
function saveGraph(file: MaterialGraphFile) {
  const object = URL.createObjectURL(
    new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }),
  )
  const link = document.createElement('a')
  link.href = object
  link.download = file.finish + '.material.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(object), 2000)
}
type Selection = { entry: LibraryItem; variant?: string }
function selectMaterial(entry: LibraryItem, requested?: string): Selection {
  const list = catalogVariants(entry.id)
  return {
    entry,
    variant:
      requested && list.includes(requested)
        ? requested
        : entry.family.startsWith('X')
          ? list[0]
          : undefined,
  }
}
function useMaps(
  make: SpawnWorker,
  source: MaterialGraphFile | undefined,
  span: number,
  quality: number,
) {
  const [frame, show] = useState<{ source: MaterialGraphFile; span: number; maps: SphereMaps }>()
  const [error, fail] = useState('')
  const [busy, working] = useState(false)
  const queue = useMemo(() => baker(make, url.has('gl') || url.get('backend') === 'webgl2'), [make])
  useEffect(() => () => queue.close(), [queue])
  const cache = useMemo(() => previewCache(), [])
  const last = useRef({ identity: '', finish: '' })
  useEffect(() => {
    fail('')
    working(false)
    if (!source || !span) return
    const identity = JSON.stringify([source, span])
    const key = quality + '/' + identity
    const found = cache.get(key)
    if (found) {
      last.current = { identity, finish: source.finish }
      show({ source, span, maps: found })
      return
    }
    working(true)
    const timer = setTimeout(() => {
      queue.run(
        { source, spanM: [span, span] },
        quality,
        (maps) => {
          last.current = { identity, finish: source.finish }
          show({ source, span, maps })
          if (maps.size === quality) {
            working(false)
            cache.set(key, maps)
          }
        },
        (reason) => {
          working(false)
          fail(reason)
        },
        last.current.identity === identity
          ? 'resolution'
          : last.current.finish === source.finish
            ? 'edit'
            : 'empty',
      )
    }, 0)
    return () => {
      clearTimeout(timer)
      queue.cancel()
    }
  }, [queue, source, span, quality, cache])
  return {
    frame:
      frame?.source.finish === source?.finish &&
      source?.catalog?.variant === frame?.source.catalog?.variant
        ? frame
        : undefined,
    error,
    busy,
  }
}

function useFineDetail(make: SpawnWorker, frame: ReturnType<typeof useMaps>['frame'], enabled: boolean) {
  const [window, watch] = useState<DetailWindow | null>(null)
  const [result, set] = useState<{ key: string; detail: SphereDetail }>()
  const [error, fail] = useState('')
  const cache = useMemo(() => previewCache(32 * 1024 * 1024), [])
  const queue = useMemo(() => baker(make, url.has('gl') || url.get('backend') === 'webgl2'), [make])
  useEffect(() => () => queue.close(), [queue])
  const key = useMemo(
    () => (enabled && frame && window ? JSON.stringify([frame.source, frame.span, window]) : ''),
    [enabled, frame, window],
  )
  useEffect(() => {
    fail('')
    if (!key || !frame || !window) return
    const ready = (maps: SphereMaps) => set({ key, detail: { window, maps } })
    const value = cache.get(key)
    if (value) {
      ready(value)
      return
    }
    // During a drag the previous main maps remain valid. Only the settled view
    // submits the tile, and a stale request cannot overwrite a newer chart.
    const timer = setTimeout(
      () =>
        queue.run(
          { source: frame.source, spanM: frame.maps.extentM, detail: window },
          window.region.width,
          (maps) => {
            cache.set(key, maps)
            ready(maps)
          },
          fail,
          'resolution',
        ),
      130,
    )
    return () => {
      clearTimeout(timer)
      queue.cancel()
    }
  }, [frame, key, queue, cache, window])
  const detail = result?.key === key ? result.detail : undefined
  return { watch, detail, working: !!key && !detail && !error, error }
}

export default function MaterialSphere({
  edit,
  worker = spawnWorker,
}: {
  edit?: (file: MaterialGraphFile) => void
  worker?: SpawnWorker
}) {
  const [selection, select] = useState(() => {
    const s = selectMaterial(first, initialVariant)
    return { ...s, model: specimen(s.entry.id, s.variant) }
  })
  const { entry, variant, model } = selection
  const [query, search] = useState('')
  const [group, filter] = useState('')
  const [panel, tab] = useState<'surface' | 'light'>('surface')
  const [drawer, slide] = useState(false)
  const [expanded, expand] = useState(false)
  const [settings, configure] = useState<StudioSettings>({ ...studioDefaults })
  const change = useCallback((p: Partial<StudioSettings>) => configure((s) => ({ ...s, ...p })), [])
  const [reset, home] = useState(0)
  const [quality, resolution] = useState<number>(resolutions[0])
  const [api, backend] = useState('')
  const [compare, original] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const results = useMemo(() => {
    const all = library.search(query).filter((e) => !group || e.family === group)
    return query.trim() ? all : all.sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999))
  }, [query, group])
  const [history, setHistory] = useState<{ steps: Values[]; at: number }>({
    steps: [model.values],
    at: 0,
  })
  const drafts = useRef(new Map<string, typeof history>())
  const lastEdit = useRef({ key: '', at: 0 })
  const values = history.steps[history.at]
  const [area, resize] = useState(1)
  const span = model.span * area
  const current = useMemo(() => {
    try {
      return {
        source: compare ? model.original : model.edit(values),
      }
    } catch (e) {
      return { error: String(e) }
    }
  }, [compare, model, values])
  const { frame, error, busy } = useMaps(worker, current.source, span, quality)
  const stale = frame?.source !== current.source || frame?.span !== span
  const [refine, toggleDetail] = useState(true)
  const fine = useFineDetail(
    worker,
    frame,
    refine && !busy && !stale && quality === frame?.maps.size && !settings.spin,
  )
  const index = results.indexOf(entry)
  const options = catalogVariants(entry.id)
  const scaled = !!entry.extentM
  const changed = Object.keys(values).some((k) => values[k] !== model.values[k])
  useEffect(() => {
    drafts.current.set(entry.id + '/' + (variant ?? ''), history)
  }, [entry, variant, history])
  const choose = useCallback(
    (e: LibraryItem, v?: string) => {
      const picked = selectMaterial(e, v)
      if (e === entry && variant === picked.variant) {
        slide(false)
        return
      }
      const prior = drafts.current.get(e.id + '/' + (picked.variant ?? ''))
      const m = specimen(e.id, picked.variant)
      select({ ...picked, model: m })
      resize(1)
      original(false)
      slide(false)
      setHistory(prior ?? { steps: [m.values], at: 0 })
      lastEdit.current = { key: '', at: 0 }
      const path = new URL(location.href)
      path.searchParams.set('material', e.id)
      if (picked.variant) path.searchParams.set('variant', picked.variant)
      else path.searchParams.delete('variant')
      if (location.protocol !== 'file:') window.history.replaceState(null, '', path)
    },
    [entry, variant],
  )
  // A light drag or a changing parameter must not reconcile 903 thumbnail buttons.
  const cards = useMemo(
    () =>
      results.map((e) => (
        <button
          className="ms-item"
          key={e.id}
          aria-label={e.id}
          title={e.label + ' · ' + e.id}
          aria-pressed={entry === e}
          onClick={() => choose(e)}
        >
          <Swatch entry={e} />
          <span>{e.extentM ? e.label : '치수 미확인'}</span>
        </button>
      )),
    [results, entry, choose],
  )
  function push(next: Values, key: string) {
    original(false)
    const now = performance.now()
    const grouped = lastEdit.current.key === key && now - lastEdit.current.at < 400 && history.at > 0
    lastEdit.current = { key, at: now }
    const steps = [...history.steps.slice(0, history.at + (grouped ? 0 : 1)), next].slice(-50)
    setHistory({ steps, at: steps.length - 1 })
  }
  function travel(delta: number) {
    original(false)
    lastEdit.current.key = ''
    setHistory((h) => ({ ...h, at: Math.max(0, Math.min(h.steps.length - 1, h.at + delta)) }))
  }
  function resetView() {
    change({ zoom: 1, spin: false })
    home((n) => n + 1)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        slide(false)
        expand(false)
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'z' &&
        !(e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault()
        travel(e.shiftKey ? 1 : -1)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  function parameter(key: string) {
    const input = model.definition.inputs[key]
    if (input.kind !== 'number') return null
    const value = values[key],
      base = model.values[key]
    const adjust = (n: number) => push({ ...values, [key]: n }, key)
    const label = names[key] ?? key
    if (input.unit === 'seed')
      return (
        <div className="ms-seed" key={key}>
          <span>{label}</span>
          <input
            type="number"
            aria-label="시드"
            min={input.min}
            max={input.max}
            value={value}
            onChange={(e) => {
              const n = e.target.valueAsNumber
              if (Number.isInteger(n) && n >= input.min && n <= input.max) adjust(n)
            }}
          />
          <button
            aria-label="다른 시드"
            title="다른 시드"
            onClick={() => adjust((value * 48271 + 1) % 999901)}
          >
            <Shuffle />
          </button>
        </div>
      )
    if (input.unit === 'm') {
      const lo = input.min === 0 ? 0 : Math.max(input.min * 1000, base * 100),
        // A disabled relief starts at zero. Its declared physical limit is
        // derived from the fitted spacing, independently of the initial depth.
        hi = base === 0 ? input.max * 1000 : Math.min(input.max * 1000, Math.max(0.005, base * 3200))
      return (
        <Slider
          key={key}
          label={label}
          min={lo}
          max={hi}
          step={(hi - lo) / 500}
          value={value * 1000}
          change={(v) => adjust(Math.min(input.max, Math.max(input.min, v / 1000)))}
          digits={-1}
          unit=" mm"
        />
      )
    }
    if (input.unit === 'rad')
      return (
        <Slider
          key={key}
          label={label}
          min={-360}
          max={360}
          step={1}
          digits={0}
          value={(value * 180) / Math.PI}
          unit="°"
          change={(v) => adjust((v * Math.PI) / 180)}
        />
      )
    return (
      <Slider
        key={key}
        label={label}
        min={input.min}
        max={input.max}
        step={0.01}
        value={value}
        change={adjust}
      />
    )
  }
  function surfaceParameters() {
    const controls = Object.keys(values).sort((a, b) => rankKey(a) - rankKey(b))
    if (!microInputs.every((key) => Object.hasOwn(values, key))) return controls.map(parameter)
    const pigment = values.lumaDetail > 0
    const contour = values.normalDepthM > 0
    const tiny =
      (pigment && values.lumaSizeM < span / quality) || (contour && values.normalSizeM < span / quality)
    return controls.map((key) => {
      if (!microInputs.includes(key)) return parameter(key)
      if (key !== microInputs[0]) return null
      return (
        <fieldset className="ms-micro" key="micro">
          <legend>미세 구조</legend>
          {microInputs.map(parameter)}
          <small>
            {tiny
              ? '간격이 한 픽셀보다 작습니다. 시편 폭을 줄이거나 해상도를 높여 보세요.'
              : !pigment && !contour
                ? '밝기 강도와 법선 깊이를 각각 올려 잔무늬를 더하세요.'
                : !pigment
                  ? '밝기 잔무늬를 보려면 강도를 올리세요.'
                  : !contour
                    ? '미세 요철을 보려면 법선 깊이를 올리세요.'
                    : '밝기는 표면색에, 법선은 높이와 기울기에 반영됩니다.'}
          </small>
        </fieldset>
      )
    })
  }
  const lightingControl = (
    key: keyof typeof lighting.studio,
    label: string,
    min: number,
    max: number,
    step: number,
    unit = '',
  ) => (
    <Slider
      key={key}
      label={label}
      min={min}
      max={max}
      step={step}
      digits={step === 1 ? 0 : 2}
      unit={unit}
      value={settings[key]}
      change={(v) => change({ [key]: v })}
    />
  )
  const pending = !!(busy || stale) && !current.error && !error && scaled
  return (
    <div className={'ms-app' + (expanded ? ' ms-focus' : '') + (drawer ? ' ms-drawer' : '')}>
      <header className="ms-header">
        <div className="ms-brand">
          <img src={mark} alt="" />
          Everlight
        </div>
        <span className="ms-divider" />
        <span className="ms-page">재질 미리보기</span>
        <div className="ms-spacer" />
        <button
          aria-label="실행 취소"
          title="실행 취소"
          disabled={!history.at}
          onClick={() => travel(-1)}
        >
          <Undo2 />
        </button>
        <button
          aria-label="다시 실행"
          title="다시 실행"
          disabled={history.at === history.steps.length - 1}
          onClick={() => travel(1)}
        >
          <Redo2 />
        </button>
        <span className="ms-divider" />
        <button
          aria-label="그래프 저장"
          title="편집한 재질을 JSON으로 저장"
          onClick={() => saveGraph(model.edit(values))}
        >
          <Download />
          <span>그래프 저장</span>
        </button>
        {edit && (
          <button className="ms-primary" onClick={() => edit(model.edit(values))}>
            <Network />
            캔버스에서 열기
          </button>
        )}
      </header>
      {drawer && <button aria-label="목록 닫기" className="ms-veil" onClick={() => slide(false)} />}
      <aside className="ms-library">
        <div className="ms-filters">
          <div className="ms-subhead">
            <h2>라이브러리</h2>
            <small>
              {results.length} / {library.entries.length}
            </small>
            <button className="ms-mobile" onClick={() => slide(false)} aria-label="닫기">
              <X />
            </button>
          </div>
          <div className="ms-search">
            <Search />
            <input
              aria-label="재질 검색"
              placeholder="재질 검색"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                list.current?.scrollTo(0, 0)
              }}
            />
            {query && (
              <button aria-label="검색 지우기" onClick={() => search('')}>
                <X />
              </button>
            )}
          </div>
          <select
            aria-label="재료군"
            value={group}
            onChange={(e) => {
              filter(e.target.value)
              list.current?.scrollTo(0, 0)
            }}
          >
            <option value="">모든 재료군</option>
            {families.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="ms-scroll" ref={list}>
          <div className="ms-grid">{cards}</div>
          {!results.length && (
            <div className="ms-empty">
              일치하는 재질이 없습니다.
              <button
                onClick={() => {
                  search('')
                  filter('')
                }}
              >
                전체 보기
              </button>
            </div>
          )}
        </div>
      </aside>
      <main className="ms-stage">
        {scaled && (
          <SphereView
            maps={frame?.maps}
            detail={fine.detail}
            watch={fine.watch}
            optics={frame?.source.catalog?.optics}
            settings={settings}
            change={change}
            reset={reset}
            onApi={backend}
          />
        )}
        <div className="ms-title">
          <button className="ms-mobile" onClick={() => slide(true)} aria-label="라이브러리 열기">
            <Library />
          </button>
          <div>
            <h1>{entry.label}</h1>
            <p>
              {entry.provider}　/　{entry.familyLabel}
            </p>
          </div>
          <div className="ms-spacer" />
          <button
            aria-label="원본 비교"
            title="같은 조명에서 원본과 편집본 전환"
            aria-pressed={compare}
            disabled={!changed}
            onClick={() => original(!compare)}
          >
            <SplitSquareHorizontal />
            <span>{compare ? '원본 표시 중' : '원본 비교'}</span>
          </button>
          <button
            title="화면 채우기"
            aria-label="화면 채우기"
            aria-pressed={expanded}
            onClick={() => expand(!expanded)}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
        {!scaled ? (
          <div role="status" className="ms-message">
            <CircleOff />
            실물 치수가 확인되지 않은 초안입니다.<small>그래프는 열 수 있습니다.</small>
          </div>
        ) : current.error || error ? (
          <div role="alert" className="ms-message">
            {current.error || error}
          </div>
        ) : !frame ? (
          <div className="ms-message">
            <LoaderCircle className="ms-spin" />
            표면 구성 중
          </div>
        ) : null}
        <div className="ms-toolbar">
          <button
            aria-label="이전 재질"
            disabled={index <= 0}
            onClick={() => choose(results[index - 1])}
          >
            <ChevronLeft />
          </button>
          <button
            aria-label={settings.spin ? '회전 정지' : '자동 회전'}
            title={settings.spin ? '회전 정지' : '자동 회전'}
            aria-pressed={settings.spin}
            onClick={() => change({ spin: !settings.spin })}
          >
            {settings.spin ? <Pause /> : <Play />}
          </button>
          <button
            aria-label="다음 재질"
            disabled={index < 0 || index === results.length - 1}
            onClick={() => choose(results[index + 1])}
          >
            <ChevronRight />
          </button>
          <span className="ms-divider" />
          <button aria-label="축소" onClick={() => change({ zoom: Math.max(0.6, settings.zoom - 0.1) })}>
            <Minus />
          </button>
          <button aria-label="확대율 초기화" className="ms-percent" onClick={() => change({ zoom: 1 })}>
            {Math.round(settings.zoom * 100)}%
          </button>
          <button aria-label="확대" onClick={() => change({ zoom: Math.min(10, settings.zoom + 0.1) })}>
            <Plus />
          </button>
          <span className="ms-divider" />
          <button aria-label="시점 초기화" title="시점 초기화" onClick={resetView}>
            <Scan />
          </button>
        </div>
        <footer className="ms-status">
          <span>
            <Mouse />
            드래그로 회전　·　Shift + 드래그로 조명 이동
          </span>
          <small>
            {pending && <LoaderCircle role="status" aria-label="표면 계산 중" className="ms-spin" />}
            {scaled && (
              <>
                {pending && frame && frame.maps.size !== quality && `${frame.maps.size}² →`}
                <select
                  aria-label="시편 해상도"
                  title="미리보기 해상도 · 저장하는 재질과 레벨에는 영향을 주지 않습니다"
                  value={quality}
                  onChange={(e) => resolution(Number(e.target.value))}
                >
                  {resolutions.map((n) => (
                    <option value={n} key={n}>
                      {n === resolutions[0] ? '2048² · 최고' : n + ' × ' + n}
                    </option>
                  ))}
                </select>
                {api}
              </>
            )}
          </small>
        </footer>
      </main>
      <aside className="ms-inspector">
        <div className="ms-tabs">
          <button aria-pressed={panel === 'surface'} onClick={() => tab('surface')}>
            <SlidersHorizontal />
            재질
          </button>
          <button aria-pressed={panel === 'light'} onClick={() => tab('light')}>
            <Sun />
            조명
          </button>
        </div>
        <div className="ms-inside" key={panel + entry.id}>
          {panel === 'surface' ? (
            <>
              <div className="ms-subhead">
                <h2>표면 속성</h2>
                <button
                  aria-label="재질 초기화"
                  title="재질 초기화"
                  onClick={() => {
                    push(model.values, 'reset')
                    resize(1)
                    change({ scale: 1, normal: 1, relief: 1 })
                  }}
                >
                  <RotateCcw />
                </button>
              </div>
              {options.length > 0 && (
                <label className="ms-inline">
                  상태
                  <select
                    aria-label="재질 상태"
                    value={variant ?? ''}
                    onChange={(e) => choose(entry, e.target.value || undefined)}
                  >
                    {!entry.family.startsWith('X') && <option value="">기본</option>}
                    {options.map((v) => (
                      <option value={v} key={v}>
                        {variants[v] ? variants[v] + ' · ' + v : v}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {surfaceParameters()}
              <hr />
              <div className="ms-subhead">
                <h2>구체 매핑</h2>
                <small>미리보기 전용</small>
              </div>
              {scaled && (
                <Slider
                  label="시편 폭"
                  min={0.1}
                  max={Math.max(1, Math.min(8, Math.min(...entry.extentM!) / model.span))}
                  step={0.01}
                  value={area}
                  unit="×"
                  change={resize}
                />
              )}
              <Slider
                label="반복"
                min={0.25}
                max={5}
                step={0.01}
                value={settings.scale}
                change={(scale) => change({ scale })}
                unit="×"
              />
              <Slider
                label="법선 강도"
                min={0}
                max={2.5}
                step={0.01}
                value={settings.normal}
                change={(normal) => change({ normal })}
              />
              <Slider
                label="변위 강도"
                min={0}
                max={2}
                step={0.01}
                value={settings.relief}
                change={(relief) => change({ relief })}
              />
            </>
          ) : (
            <>
              <div className="ms-subhead">
                <h2>조명 환경</h2>
                <button aria-label="조명 초기화" onClick={() => change(lighting.studio)}>
                  <RotateCcw />
                </button>
              </div>
              <div className="ms-presets">
                {(['studio', 'side', 'overcast'] as const).map((key, i) => (
                  <button
                    key={key}
                    aria-pressed={Object.entries(lighting[key]).every(
                      ([k, n]) => settings[k as keyof StudioSettings] === n,
                    )}
                    onClick={() => change(lighting[key])}
                  >
                    <i className={'ms-light ms-' + key} />
                    {['스튜디오', '사광', '흐린 날'][i]}
                  </button>
                ))}
              </div>
              {lightingControl('angle', '방위각', -180, 180, 1, '°')}
              {lightingControl('elevation', '고도', 2, 88, 1, '°')}
              {lightingControl('power', '주광 세기', 0, 8, 0.01)}
              {lightingControl('ambient', '환경광', 0, 3, 0.01)}
              {lightingControl('warmth', '빛의 온도', -1, 1, 0.01)}
              {lightingControl('exposure', '노출', -2, 2, 0.01, ' EV')}
            </>
          )}
          <hr />
          <div className="ms-subhead">
            <h2>시편 정보</h2>
          </div>
          <label className="ms-resolution-detail">
            <input type="checkbox" checked={refine} onChange={(e) => toggleDetail(e.target.checked)} />
            확대 영역 정밀 계산
          </label>
          <div className="ms-info">
            {refine && (
              <>
                <span>화면 중심</span>
                <span aria-live="polite">
                  {fine.error
                    ? '기본 해상도 유지'
                    : fine.working
                      ? '계산 중…'
                      : fine.detail
                        ? fine.detail.window.resolution + '² 중 ' + fine.detail.maps.size + '²'
                        : '기본 해상도'}
                </span>
              </>
            )}
            <span>미리보기</span>
            <span>{frame ? `${frame.maps.size} × ${frame.maps.size}` : '—'}</span>
            <span>원본 크기</span>
            <span>{dimensions(entry.extentM)}</span>
            <span>시편 폭</span>
            <span>{scaled ? format(span) + ' m' : '—'}</span>
            <span>함수</span>
            <span>{model.definition.use}</span>
          </div>
          {frame?.source.catalog?.optics && (
            <OpticalProbe spec={frame.source.catalog.optics} maps={frame.maps} />
          )}
        </div>
      </aside>
    </div>
  )
}
