import { useEffect, useRef, useState, useMemo } from 'react'
import {
  adjustMaterialHSV,
  resizeMaterialMask,
  imageMaskFunction,
  materialInputDefaults,
  paintMaterialMask,
  filterMaterialMask,
  importMaterialChannel,
  replayMaterialEnvironment,
  materialEnvironmentEventSchema,
  type MaterialStroke,
  type MaterialImageStep,
  type MaterialEnvironmentEvent,
} from '@everlight/rendering/material'
import { type MaterialDesk, download } from './material-desk'
import { Scalar } from './MaterialControls'
import { Tile, Histogram } from './MaterialPreview'
import { decode } from './host/source'
type Props = { desk: MaterialDesk }
type UV = [number, number]
const picture = (values: ArrayLike<number>, width: number, height: number) => ({
  width,
  height,
  rgba: Array.from(values, (n) => Math.round(n * 255)).flatMap((v) => [v, v, v, 255]),
})
export function Resources({ desk }: Props) {
  const [channel, choose] = useState<Parameters<typeof importMaterialChannel>[3]>('luma')
  const [srgb, encode] = useState(false)
  const [hue, turn] = useState(0),
    [saturation, saturate] = useState(1),
    [value, brighten] = useState(1)
  const [image, show] = useState<ImageData>()
  function channelValues(image: ImageData) {
    const { width, height, data } = image
    const planes = (['red', 'green', 'blue', 'alpha'] as const).map((c) =>
      importMaterialChannel(width, height, data, c, srgb ? 'srgb8' : 'linear8'),
    )
    const rgb = Float32Array.from({ length: data.length }, (_, i) => planes[i % 4][Math.floor(i / 4)])
    const adjusted = adjustMaterialHSV(width, height, rgb, { hue: hue / 360, saturation, value })
    return importMaterialChannel(width, height, adjusted, channel, 'float')
  }
  const preview = useMemo(
    () => image && picture(channelValues(image), image.width, image.height),
    [image, hue, saturation, value, channel, srgb],
  )
  function insert(image: ImageData) {
    desk.add('imageMask@1', {
      strokes: [],
      filters: [],
      width: image.width,
      height: image.height,
      values: Array.from(channelValues(image)),
      mapping: 'uv',
    })
  }
  async function read(file: File) {
    const bitmap = await createImageBitmap(file)
    try {
      const c = document.createElement('canvas')
      const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height))
      c.width = Math.max(2, Math.round(bitmap.width * scale))
      c.height = Math.max(2, Math.round(bitmap.height * scale))
      const ctx = c.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0, c.width, c.height)
      const data = ctx.getImageData(0, 0, c.width, c.height)
      show(data)
      insert(data)
    } finally {
      bitmap.close()
    }
  }
  return (
    <>
      {desk.message && (
        <button className="mt-error" role="alert" onClick={() => desk.error('')}>
          {desk.message}
        </button>
      )}
      <strong>이미지에서 마스크 만들기</strong>
      <div className="mt-row">
        <select
          aria-label="이미지 채널"
          value={channel}
          onChange={(e) => choose(e.target.value as typeof channel)}
        >
          {['red', 'green', 'blue', 'alpha', 'luma'].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={srgb} onChange={(e) => encode(e.target.checked)} />
          sRGB
        </label>
      </div>
      <input
        aria-label="텍스처 슬롯"
        type="file"
        accept="image/*"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void read(file).catch((e) => desk.error(String(e)))
          e.target.value = ''
        }}
      />
      {image && preview && (
        <>
          <div className="mt-paint" style={{ aspectRatio: image.width + '/' + image.height }}>
            <Tile image={preview} label="이미지 채널 미리보기" />
          </div>
          <label>
            색상 회전
            <Scalar
              id="색상 회전"
              value={hue}
              min={-180}
              max={180}
              unit="°"
              change={(n) => turn(Math.max(-180, Math.min(180, n)))}
            />
          </label>
          <label>
            채도
            <Scalar
              id="채도"
              value={saturation}
              min={0}
              max={3}
              change={(n) => saturate(Math.max(0, Math.min(3, n)))}
            />
          </label>
          <label>
            명도
            <Scalar
              id="명도"
              value={value}
              min={0}
              max={3}
              change={(n) => brighten(Math.max(0, Math.min(3, n)))}
            />
          </label>
          <button onClick={() => insert(image)}>조정한 채널을 새 마스크로 추가</button>
        </>
      )}
      <p>
        이미지를 최대 128px로 줄여 선언에 저장합니다. 필드로 평가할 때에는 최대 64×64로 필터링합니다.
      </p>
      {desk.state.calls
        .filter((c) => c.use === 'imageMask@1')
        .map((c) => (
          <button
            key={c.options.as}
            onClick={() => {
              desk.select(c.options.as)
              desk.open('paint')
            }}
          >
            {c.options.as} 편집
          </button>
        ))}
      <button onClick={() => desk.open('paint')}>브러시와 필터</button>
      <button onClick={() => desk.open('light')}>환경 조명 · HDRI</button>
      <button onClick={() => desk.open('shape')}>메시 불러오기</button>
      <button onClick={() => desk.open('reference')}>외부 PBR 참조</button>
    </>
  )
}
export function Paint({ desk }: Props) {
  const [radius, size] = useState(0.07),
    [opacity, alpha] = useState(1),
    [erase, eraser] = useState(false),
    [filter, choose] = useState('blur'),
    [r, setRadius] = useState(2)
  const [hardness, harden] = useState(0.7),
    [ink, tint] = useState(1),
    [angle, rotate] = useState(45)
  const [low, black] = useState(0.15),
    [high, white] = useState(0.85),
    [gamma, curve] = useState(1)
  const [guideX, selectX] = useState(''),
    [guideY, selectY] = useState('')
  const [center, locate] = useState<UV>([0.5, 0.5]),
    [positioning, position] = useState(false)
  const [scale, resize] = useState(0.4),
    [depth, relief] = useState(0.01)
  const [stroke, paint] = useState<UV[]>([]),
    points = useRef<UV[]>([])
  const call = desk.call?.use === 'imageMask@1' ? desk.call : undefined
  const options = call?.options,
    width = Number(options?.width ?? 64),
    height = Number(options?.height ?? 64)
  const strokes = (options?.strokes ?? []) as MaterialStroke[],
    filters = (options?.filters ?? []) as MaterialImageStep[]
  const repeat = options?.edge === 'repeat'
  const brush = (points: UV[]): MaterialStroke => ({
    points,
    radius,
    opacity,
    hardness,
    mode: erase ? 'erase' : 'paint',
    value: ink,
    repeat,
  })
  const masks = desk.state.calls.filter((c) => c.use === 'imageMask@1')
  function readGuide(id: string) {
    const raw = id ? masks.find((c) => c.options.as === id)?.options : options
    if (!raw) throw Error('가이드 마스크를 다시 선택하세요.')
    const input = imageMaskFunction.schema.parse(raw) as {
      width: number
      height: number
      strokes?: MaterialStroke[]
      filters?: MaterialImageStep[]
      values?: number[]
      edge?: 'clamp' | 'repeat'
    }
    const { width: w, height: h } = input
    const data = filterMaterialMask(
      w,
      h,
      paintMaterialMask(w, h, input.strokes ?? [], input.values),
      input.filters ?? [],
      input.edge,
    )
    return Array.from(w === width && h === height ? data : resizeMaterialMask(w, h, data, width, height))
  }
  function guide(label: string, id: string, select: (id: string) => void) {
    return (
      <label>
        {label}
        <select aria-label={label} value={id} onChange={(e) => select(e.target.value)}>
          <option value="">현재 마스크</option>
          {masks.map((c) => (
            <option key={c.options.as}>{c.options.as}</option>
          ))}
        </select>
      </label>
    )
  }
  function apply() {
    if (!call) return
    try {
      const operation = step()
      filterMaterialMask(width, height, readGuide(''), [operation], repeat ? 'repeat' : 'clamp')
      desk.set(call.options.as, 'filters', [...filters, operation])
    } catch (error) {
      desk.error(String(error))
    }
  }
  function move(i: number, j: number) {
    if (!call || j < 0 || j >= filters.length) return
    const list = filters.slice()
    list.splice(j, 0, ...list.splice(i, 1))
    desk.set(call.options.as, 'filters', list)
  }
  const current = useMemo(() => {
    try {
      return picture(
        filterMaterialMask(
          width,
          height,
          paintMaterialMask(
            width,
            height,
            stroke.length ? [...strokes, brush(stroke)] : strokes,
            options?.values as number[],
          ),
          filters,
          options?.edge === 'repeat' ? 'repeat' : 'clamp',
        ),
        width,
        height,
      )
    } catch {
      return null
    }
  }, [options, stroke, radius, opacity, erase, hardness, ink])
  function uv(e: React.PointerEvent): UV {
    const rect = e.currentTarget.getBoundingClientRect()
    return [
      Math.min(1, Math.max(0, (e.clientX - rect.x) / rect.width)),
      Math.min(1, Math.max(0, (e.clientY - rect.y) / rect.height)),
    ]
  }
  function step(): MaterialImageStep {
    switch (filter) {
      case 'normalX':
      case 'normalY':
      case 'normalZ':
      case 'curvature':
      case 'occlusion':
      case 'cavity':
        return { kind: filter, radius: r, extentM: [1, 1], depthM: depth }
      case 'stamp':
        return {
          kind: 'stamp',
          width,
          height,
          values: readGuide(guideX),
          center,
          size: [scale, scale],
          angle: (angle * Math.PI) / 180,
          opacity,
        }
      case 'nonuniformBlur':
        return { kind: 'nonuniformBlur', radius: r, mask: readGuide(guideX) }
      case 'vectorWarp':
        return { kind: 'vectorWarp', radius: r, x: readGuide(guideX), y: readGuide(guideY) }
      case 'invert':
        return { kind: filter }
      case 'directionalBlur':
        return { kind: filter, radius: r, angle: (angle * Math.PI) / 180 }
      case 'levels':
        return { kind: filter, low, high, gamma }
      case 'stochastic':
        return { kind: filter, tiles: 3, seed: 1 }
      case 'seamless':
        return { kind: filter, width: r }
      case 'components':
        return { kind: filter, threshold: 0.5, seed: 3 }
      case 'slopeBlur':
        return {
          kind: filter,
          radius: r,
          iterations: 3,
          ...(guideX ? { guide: readGuide(guideX) } : {}),
        }
      case 'distance':
        return { kind: filter, threshold: 0.5, range: r }
      case 'floodFill':
        return {
          kind: filter,
          x: Math.min(width - 1, Math.floor(width * center[0])),
          y: Math.min(height - 1, Math.floor(height * center[1])),
          tolerance: 0.08,
          value: ink,
        }
      default:
        return { kind: filter as 'blur', radius: r }
    }
  }
  return (
    <>
      {desk.message && (
        <button className="mt-error" role="alert" onClick={() => desk.error('')}>
          {desk.message}
        </button>
      )}
      <div className="mt-row">
        <select
          value={options?.as ?? ''}
          aria-label="편집 마스크"
          onChange={(e) => desk.select(e.target.value)}
        >
          <option value="">마스크 선택</option>
          {desk.state.calls
            .filter((c) => c.use === 'imageMask@1')
            .map((c) => (
              <option key={c.options.as}>{c.options.as}</option>
            ))}
        </select>
        <button
          onClick={() =>
            desk.add('imageMask@1', {
              strokes: [],
              filters: [],
              width: 64,
              height: 64,
              mapping: 'uv',
              edge: 'repeat',
            })
          }
        >
          ＋ 새 마스크
        </button>
      </div>
      {call && (
        <>
          <div
            className="mt-paint"
            style={{ aspectRatio: width + '/' + height }}
            onPointerDown={(e) => {
              if (positioning) {
                locate(uv(e))
                position(false)
                return
              }
              e.currentTarget.setPointerCapture(e.pointerId)
              paint((points.current = [uv(e)]))
            }}
            onPointerMove={(e) => {
              if (e.buttons && points.current.length) {
                points.current.push(uv(e))
                paint(points.current.slice())
              }
            }}
            onPointerCancel={() => {
              paint([])
              points.current = []
            }}
            onPointerUp={() => {
              if (points.current.length)
                desk.set(call.options.as, 'strokes', [...strokes, brush(points.current)])
              points.current = []
              paint([])
            }}
          >
            {current && <Tile label="마스크 그리기" image={current} />}
          </div>
          {current ? (
            <Histogram image={current} />
          ) : (
            <small role="alert">마스크 크기, 값과 필터 입력을 확인하세요.</small>
          )}
          <div className="mt-row">
            <button className={!erase ? 'on' : ''} onClick={() => eraser(false)}>
              그리기
            </button>
            <button className={erase ? 'on' : ''} onClick={() => eraser(true)}>
              지우기
            </button>
            <button
              disabled={!strokes.length}
              onClick={() => desk.set(call.options.as, 'strokes', strokes.slice(0, -1))}
            >
              획 취소 × {strokes.length}
            </button>
          </div>
          <label>
            반경
            <Scalar
              id="브러시 반경"
              min={0.005}
              max={0.5}
              value={radius}
              change={(v) => size(Math.max(0.005, Math.min(v, 0.5)))}
            />
          </label>
          <label>
            불투명도
            <Scalar
              id="불투명도"
              min={0}
              max={1}
              value={opacity}
              change={(v) => alpha(Math.max(0, Math.min(1, v)))}
            />
          </label>
          <label>
            경도
            <Scalar
              id="브러시 경도"
              min={0}
              max={1}
              value={hardness}
              change={(v) => harden(Math.max(0, Math.min(1, v)))}
            />
          </label>
          <label>
            마스크 값
            <Scalar
              id="마스크 값"
              min={0}
              max={1}
              value={ink}
              change={(v) => tint(Math.max(0, Math.min(1, v)))}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={repeat}
              onChange={(e) => desk.set(call.options.as, 'edge', e.target.checked ? 'repeat' : 'clamp')}
            />
            경계 너머 반복
          </label>
          <div className="mt-row">
            <select
              aria-label="마스크 필터"
              value={filter}
              onChange={(e) => {
                choose(e.target.value)
                position(false)
              }}
            >
              {'gaussian blur directionalBlur slopeBlur nonuniformBlur vectorWarp sharpen erode dilate open close outline levels distance invert normalX normalY normalZ curvature occlusion cavity stamp seamless stochastic floodFill components'
                .split(' ')
                .map((f) => (
                  <option key={f}>{f}</option>
                ))}
            </select>
            <input
              aria-label="필터 반경"
              type="number"
              value={r}
              onChange={(e) => setRadius(Math.min(16, Math.max(1, Math.round(+e.target.value))))}
            />
            <button onClick={apply}>필터 적용</button>
          </div>
          {['slopeBlur', 'nonuniformBlur', 'vectorWarp', 'stamp'].includes(filter) && (
            <>
              {guide(filter === 'vectorWarp' ? 'X 변위' : '가이드 마스크', guideX, selectX)}
              {filter === 'vectorWarp' && guide('Y 변위', guideY, selectY)}
              <small>적용 시점의 가이드 마스크를 복사합니다. 변위 0.5가 원점입니다.</small>
            </>
          )}
          {['stamp', 'floodFill'].includes(filter) && (
            <button onClick={() => position(!positioning)}>
              {positioning
                ? '캔버스에서 위치를 클릭하세요'
                : '위치 지정 ' + center.map((v) => v.toFixed(2)).join(', ')}
            </button>
          )}
          {['directionalBlur', 'stamp'].includes(filter) && (
            <label>
              방향
              <Scalar id="필터 방향" min={-180} max={180} unit="°" value={angle} change={rotate} />
            </label>
          )}
          {filter === 'stamp' && (
            <label>
              도장 크기
              <Scalar
                id="도장 크기"
                min={0.01}
                max={1}
                value={scale}
                change={(v) => resize(Math.min(1, Math.max(0.01, v)))}
              />
            </label>
          )}
          {['normalX', 'normalY', 'normalZ', 'curvature', 'occlusion', 'cavity'].includes(filter) && (
            <label>
              높이
              <Scalar
                id="필터 높이"
                min={0}
                max={0.1}
                value={depth}
                unit="m"
                change={(v) => relief(Math.max(0, Math.min(0.1, v)))}
              />
            </label>
          )}
          {filter === 'levels' && (
            <>
              <label>
                검정점
                <Scalar
                  id="검정점"
                  min={0}
                  max={high - 0.001}
                  value={low}
                  change={(v) => black(Math.max(0, Math.min(high - 0.001, v)))}
                />
              </label>
              <label>
                흰점
                <Scalar
                  id="흰점"
                  min={low + 0.001}
                  max={1}
                  value={high}
                  change={(v) => white(Math.min(1, Math.max(low + 0.001, v)))}
                />
              </label>
              <label>
                감마
                <Scalar
                  id="감마"
                  min={0.1}
                  max={4}
                  value={gamma}
                  change={(v) => curve(Math.max(0.1, Math.min(4, v)))}
                />
              </label>
            </>
          )}
          {filters.map((f, i) => (
            <div className="mt-row" key={i}>
              <strong>
                {i + 1} · {f.kind}
              </strong>
              <button aria-label={f.kind + ' 위로'} disabled={i === 0} onClick={() => move(i, i - 1)}>
                ↑
              </button>
              <button
                aria-label={f.kind + ' 아래로'}
                disabled={i === filters.length - 1}
                onClick={() => move(i, i + 1)}
              >
                ↓
              </button>
              <button
                aria-label={f.kind + ' 삭제'}
                onClick={() =>
                  desk.set(
                    call.options.as,
                    'filters',
                    filters.filter((_, n) => i !== n),
                  )
                }
              >
                ×
              </button>
            </div>
          ))}
        </>
      )}
    </>
  )
}
export function Climate({ desk }: Props) {
  const [tick, seek] = useState(4),
    [playing, play] = useState(false),
    [health, hp] = useState(1),
    [rain, wet] = useState(0.25)
  const [signal, source] = useState<keyof typeof materialInputDefaults>('weather.rain')
  const [entity, target] = useState(''),
    [property, field] = useState('Health'),
    [scale, units] = useState(100)
  const [channel, show] = useState<
    'wetness' | 'damage' | 'heat' | 'dirt' | 'snow' | 'rust' | 'erosion' | 'cracks'
  >('wetness')
  const events = desk.events
  const [live, follow] = useState(false)
  const [kind, event] = useState<'footprint' | 'impact' | 'heat' | 'deposit'>('impact')
  const state = useMemo(
    () => replayMaterialEnvironment({ width: 32, height: 32 }, events, tick),
    [events, tick],
  )
  useEffect(() => {
    if (playing) {
      const timer = setInterval(() => seek((t) => (t >= 60 ? 1 : t + 1)), 400)
      return () => clearInterval(timer)
    }
  }, [playing])
  function replace(next: MaterialEnvironmentEvent[]) {
    if (next.length > 4096) return desk.error('한 기록에는 최대 4096개 이벤트를 저장할 수 있습니다.')
    desk.events = next
    desk.refresh()
  }
  function add(e: MaterialEnvironmentEvent) {
    replace([...events, e].sort((a, b) => a.tick - b.tick))
  }
  function apply() {
    desk.inputs = {
      ...desk.inputs,
      ...Object.fromEntries(
        Object.keys(materialInputDefaults).map((id) => [
          id,
          state.inputs[id] ?? materialInputDefaults[id as keyof typeof materialInputDefaults],
        ]),
      ),
    }
    desk.schedule()
  }
  useEffect(() => {
    if (live) apply()
  }, [live, state])
  function sample() {
    try {
      const [component, ...path] = property.split('.')
      const value = desk.editor.playback.value(entity, component, path)
      if (typeof value !== 'number' || !Number.isFinite(value) || !(scale > 0))
        throw Error('숫자 속성과 양수 범위를 지정하세요.')
      const v = Math.max(0, Math.min(1, value / scale))
      desk.bind(signal, v)
      if (signal.startsWith('gas.'))
        add({
          kind: 'gas',
          tick: Math.max(1, tick),
          attribute: signal.slice(4) as Extract<MaterialEnvironmentEvent, { kind: 'gas' }>['attribute'],
          value: v,
        })
    } catch (e) {
      desk.error(String(e))
    }
  }
  return (
    <>
      {desk.message && (
        <button className="mt-error" role="alert" onClick={() => desk.error('')}>
          {desk.message}
        </button>
      )}
      <strong>함수에 연결할 입력</strong>
      <div className="mt-row">
        <select
          aria-label="월드 입력"
          value={signal}
          onChange={(e) => source(e.target.value as typeof signal)}
        >
          {Object.keys(materialInputDefaults).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button onClick={() => desk.add('input@1', { input: signal })}>그래프에 추가</button>
      </div>
      <Scalar
        id="입력값"
        value={desk.inputs[signal] ?? materialInputDefaults[signal]}
        min={0}
        max={1}
        change={(v) => desk.bind(signal, Math.min(1, Math.max(0, v)))}
      />
      <details>
        <summary>실행 중인 게임의 속성 읽기</summary>
        <select value={entity} aria-label="대상 엔티티" onChange={(e) => target(e.target.value)}>
          <option value="">엔티티 선택</option>
          {desk.editor.game.world.simulation?.game.entities.map((e) => (
            <option key={e.id}>{e.id}</option>
          ))}
        </select>
        <input aria-label="컴포넌트 필드" value={property} onChange={(e) => field(e.target.value)} />
        <input
          aria-label="속성 최대값"
          type="number"
          value={scale}
          onChange={(e) => units(+e.target.value)}
        />
        <button onClick={sample}>현재 값 반영</button>
      </details>
      <strong>이벤트 재생</strong>
      <label>
        <input type="checkbox" checked={live} onChange={(e) => follow(e.target.checked)} /> 재생 중 월드
        입력 자동 반영
      </label>
      <div className="mt-row">
        <button onClick={() => play(!playing)}>{playing ? '일시 정지' : '재생'}</button>
        <input
          aria-label="시간"
          type="range"
          min={1}
          max={60}
          value={tick}
          onChange={(e) => seek(+e.target.value)}
        />
        <b>{tick} s</b>
      </div>
      <select
        value={channel}
        aria-label="환경 마스크"
        onChange={(e) => show(e.target.value as typeof channel)}
      >
        {['wetness', 'damage', 'heat', 'dirt', 'snow', 'rust', 'erosion', 'cracks'].map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <div
        className="mt-paint"
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          add({
            tick: Math.max(1, tick),
            kind,
            amount: 0.9,
            at: [(e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height],
            radius: 0.18,
          })
        }}
      >
        <Tile label="환경 시뮬레이션" image={picture(state[channel], 32, 32)} />
      </div>
      <div className="mt-row">
        <select
          aria-label="게임 이벤트"
          value={kind}
          onChange={(e) => event(e.target.value as typeof kind)}
        >
          {['impact', 'footprint', 'heat', 'deposit'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <small>표면을 눌러 발생</small>
      </div>
      <label>
        강우량 kg/m²/s
        <input
          type="range"
          min="0"
          max="1"
          step=".01"
          value={rain}
          onChange={(e) => wet(+e.target.value)}
        />
        {rain}
      </label>
      <div className="mt-row">
        <button
          onClick={() =>
            add({ tick: Math.max(1, tick), kind: 'weather', rain, snow: 0, temperatureC: 16 })
          }
        >
          비 기록
        </button>
        <button
          onClick={() =>
            add({ tick: Math.max(1, tick), kind: 'weather', rain: 0, snow: rain, temperatureC: -5 })
          }
        >
          눈 기록
        </button>
      </div>
      <label>
        GAS 체력
        <input
          type="range"
          min="0"
          max="1"
          step=".01"
          value={health}
          onChange={(e) => hp(+e.target.value)}
        />
        {health}
      </label>
      <button
        onClick={() => add({ tick: Math.max(1, tick), kind: 'gas', attribute: 'health', value: health })}
      >
        체력 변화 기록
      </button>
      <div className="mt-row">
        <button onClick={apply}>환경 입력 반영</button>
        <button
          onClick={() =>
            desk.add('imageMask@1', {
              strokes: [],
              filters: [],
              width: 32,
              height: 32,
              values: [...state[channel]],
              mapping: 'uv',
            })
          }
        >
          마스크로 사용
        </button>
      </div>
      <button onClick={() => download('events.json', events)}>이벤트 저장</button>
      <input
        type="file"
        aria-label="이벤트 재생 파일"
        accept=".json,.yaml"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          if (f)
            try {
              replace(
                materialEnvironmentEventSchema
                  .array()
                  .max(4096)
                  .parse((await decode(f)).data),
              )
            } catch (e) {
              desk.error(String(e))
            }
        }}
      />
      {events.map((e, i) => (
        <button key={i} onClick={() => replace(events.filter((_, n) => n !== i))}>
          {e.tick} s　{e.kind} ×
        </button>
      ))}
    </>
  )
}
