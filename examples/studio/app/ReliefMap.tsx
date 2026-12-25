import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Crosshair, Map, X } from 'lucide-react'
import type { TerrainAnalysis } from '../../../packages/engine/src/analysis'
import type { TerrainView } from '../../../packages/engine/src/runtime'
import { limits, maxDetailSites } from '../../../packages/engine/src/limits'
import { cameraAt } from '../../../packages/engine/src/time'
import { lineFromTrack } from '../../../packages/engine/src/detail'
import type { Studio } from './controller'
import { chart, mapSource } from './topography'
import {
  describeCell,
  drainageLine,
  layerGradient,
  legends,
  mapCell,
  mapLayers,
  type MapLayer,
} from './analysis-map'
import './map.css'

const side = 384
const scales = [32000, 8000, 2000, 500, 125]
const describe = (m: number) => (m >= 1000 ? m / 1000 + ' km' : m + ' m')
export default function ReliefMap({ s, terrain }: { s: Studio; terrain: TerrainView }) {
  const { eye, target } = s.pose!
  const world = s.engine.world!
  const canvas = useRef<HTMLCanvasElement>(null)
  const [frame, setFrame] = useState(() => chart(0, 0, 32000))
  const [height, setHeight] = useState(80)
  const [hover, setHover] = useState<readonly [number, number]>()
  const [layer, setLayer] = useState<MapLayer>('relief')
  const [windOffset, setWindOffset] = useState(0)
  const prevailing = world.terrain.elevation?.dunes?.heading ?? 0
  const heading = (prevailing + windOffset + 360) % 360
  const source = useMemo(() => mapSource(terrain, frame, side), [terrain, frame])
  // A passive effect may run after paint. A ready flag from the previous
  // image must never enable hit testing against the next set of coordinates.
  const revision = useMemo(() => ({ source, layer, heading }), [source, layer, heading])
  const [painted, setPainted] = useState<{ revision: typeof revision; fields?: TerrainAnalysis }>()
  const loaded = painted?.revision === revision
  const fields = loaded ? painted.fields : undefined
  const recenter = (span: number) => {
    const next = chart(eye[0], eye[2], span)
    if (next.span !== frame.span || next.left !== frame.left || next.top !== frame.top) {
      setHover(undefined)
      setFrame(next)
    }
  }
  const centerCamera = () => recenter(frame.span)
  const [cx, cz] = frame.uv(eye[0], eye[2])
  const yaw = (Math.atan2(target[0] - eye[0], eye[2] - target[2]) * 180) / Math.PI
  const route = useMemo(() => {
    const duration = world.camera.at(-1)!.at
    return Array.from({ length: 257 }, (_, i) => {
      const [x, , z] = cameraAt(world.camera, (duration * i) / 256).eye
      const [u, v] = frame.uv(x, z)
      return [u * side, v * side].join(',')
    }).join(' ')
  }, [world.camera, frame])
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    const image = ctx.createImageData(side, side)
    const rows = revision.source(image.data, revision.layer, revision.heading)
    let handle: number
    const paint = () => {
      const stop = performance.now() + 5
      while (performance.now() < stop) {
        const step = rows.next()
        if (step.done) {
          ctx.putImageData(image, 0, 0)
          setPainted({ revision, fields: step.value })
          return
        }
      }
      handle = requestAnimationFrame(paint)
    }
    handle = requestAnimationFrame(paint)
    return () => cancelAnimationFrame(handle)
  }, [revision])
  const tag = (x: number, z: number) => 'X ' + Math.round(x) + ' · Z ' + Math.round(z)
  const mouse = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return frame.point((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
  }
  const move = (e: MouseEvent<HTMLButtonElement>) => {
    if (!loaded || s.loading) return
    const [x, z] = e.detail ? mouse(e) : frame.point(0.5, 0.5)
    if (s.engine.placeCamera(x, z, height)) s.invalidate()
  }
  const [x, z] = hover ?? [eye[0], eye[2]]
  const cell = mapCell(side, ...frame.uv(x, z))
  const flow = useMemo(
    () =>
      layer === 'accumulation' && fields && cell !== undefined && fields.downstream[cell] >= 0
        ? drainageLine(fields, cell)
        : undefined,
    [layer, fields, cell],
  )
  const inView = Math.max(Math.abs(x), Math.abs(z)) <= 16000
  const sample = inView ? terrain.probe(x, z) : undefined
  const bed = sample?.bed ?? 0
  const water = terrain.level !== undefined && terrain.level >= bed
  const survey = world.terrain.elevation
  const sites = survey?.detailSites ?? []
  const line = survey?.detailLine
  const chord = lineFromTrack(world.camera)
  const linePoints =
    line &&
    [line.from, line.to]
      .map(([x, z]) =>
        frame
          .uv(x, z)
          .map((v) => side * v)
          .join(','),
      )
      .join(' ')
  const lineLength = line && Math.hypot(line.to[0] - line.from[0], line.to[1] - line.from[1])
  const setLine = (value: typeof line) => {
    s.change((draft) => {
      const field = draft.terrain.elevation
      if (field?.sampling !== 'adaptive') return
      if (value) field.detailLine = value
      else delete field.detailLine
    })
  }
  const [fx, fz] = survey?.focus ?? [0, 0]
  const [fu, fv] = frame.uv(fx, fz)
  const nearFocus = Math.hypot(fx - eye[0], fz - eye[2]) < 0.5
  const canMove = [eye[0], eye[2]].every((n) => n >= limits.focus.min && n <= limits.focus.max)
  const hint = !s.following
    ? '지도에서 촬영 위치를 선택하세요.'
    : !canMove
      ? '경계에서 1.5 km 이상 떨어진 곳을 선택하세요.'
      : nearFocus
        ? '카메라가 세부 중심 위에 있습니다.'
        : '다른 시점의 지면 높이도 바뀔 수 있습니다.'
  const concentrate = () => {
    if (!s.following || !survey || !canMove || nearFocus) return
    s.change((draft) => {
      if (draft.terrain.elevation) draft.terrain.elevation.focus = [eye[0], eye[2]]
    })
  }
  const nearSite = sites.some(([a, b]) => Math.hypot(a - eye[0], b - eye[2]) < 1)
  const addSite = () => {
    s.change((draft) => {
      const source = draft.terrain.elevation
      if (source?.sampling !== 'adaptive') return
      const targets = (source.detailSites ??= [])
      targets.push([eye[0], eye[2]])
    })
  }
  const removeSite = (index: number) => {
    s.change((draft) => {
      const source = draft.terrain.elevation
      if (!source?.detailSites) return
      source.detailSites.splice(index, 1)
      if (!source.detailSites.length) delete source.detailSites
    })
  }
  const visitSite = (x: number, z: number) => {
    if (s.engine.placeCamera(x, z, height)) {
      setHover(undefined)
      setFrame(chart(x, z, frame.span))
      s.invalidate()
    }
  }
  return (
    <section className="terrain-map" aria-label="지형 탐색">
      <div className="map-title">
        <Map />
        지형 지도
        <div className="spacer" />
        <select
          aria-label="지도 레이어"
          value={layer}
          onChange={(event) => {
            setLayer(event.target.value as MapLayer)
            event.target.blur()
          }}
        >
          {Object.entries(mapLayers).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <button title="카메라 중심으로" aria-label="카메라 중심으로" onClick={centerCamera}>
          <Crosshair />
        </button>
        <button title="지도 닫기" aria-label="지도 닫기" onClick={() => s.toggleTool()}>
          <X />
        </button>
      </div>
      <div className="map-scales" aria-label="지도의 한 변">
        {scales.map((n) => (
          <button key={n} aria-pressed={n === frame.span} onClick={() => recenter(n)}>
            {describe(n)}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="map-square"
        aria-label="지도에서 카메라 이동"
        disabled={!loaded || s.loading}
        onMouseMove={(e) => setHover(mouse(e))}
        onMouseLeave={() => setHover(undefined)}
        onClick={move}
      >
        <canvas ref={canvas} width={side} height={side} aria-hidden="true" />
        <svg viewBox={'0 0 ' + side + ' ' + side} aria-hidden="true">
          {flow && (
            <g fill="none" className="map-drainage" strokeLinejoin="round" strokeLinecap="round">
              <polyline stroke="#121a27" strokeWidth="4" points={flow} />
              <polyline stroke="#ffd373" strokeWidth="2" points={flow} />
            </g>
          )}
          {hover && sample && sample.span > (frame.span / side) * 4 && (
            <polygon
              fill="#79e0e633"
              stroke="#9af0ef"
              strokeWidth="1"
              points={sample.vertices
                .map(([a, , b]) =>
                  frame
                    .uv(a, b)
                    .map((i) => i * side)
                    .join(','),
                )
                .join(' ')}
            />
          )}
          {linePoints && line && (
            <g className="map-line" stroke="#59dfc8" fill="none" strokeLinecap="round">
              <polyline
                points={linePoints}
                strokeWidth={(side * line.radius * 2) / frame.span}
                opacity="0.19"
              />
              <polyline points={linePoints} strokeWidth="6" opacity="0.86" />
            </g>
          )}
          <polyline points={route} fill="none" stroke="#0b1116" strokeWidth="3" />
          <polyline
            points={route}
            fill="none"
            stroke="#fff7da"
            strokeWidth="1.4"
            strokeDasharray="5 2"
          />
          {world.bookmarks?.map((mark) => {
            const [u, v] = frame.uv(mark.eye[0], mark.eye[2])
            return (
              <circle
                key={mark.id}
                cx={u * side}
                cy={v * side}
                r="4"
                fill="#161f26"
                stroke="#ffd296"
                strokeWidth="1.7"
              />
            )
          })}
          {sites.map(([a, b], i) => {
            const [u, v] = frame.uv(a, b)
            return (
              <g key={i} transform={'translate(' + u * side + ' ' + v * side + ')'}>
                <rect
                  x="-9"
                  y="-9"
                  width="18"
                  height="18"
                  rx="2"
                  stroke="#171332"
                  fill="none"
                  strokeWidth="4"
                />
                <rect
                  x="-9"
                  y="-9"
                  width="18"
                  height="18"
                  rx="2"
                  stroke="#d9b1ff"
                  fill="none"
                  strokeWidth="2"
                />
              </g>
            )
          })}
          {survey && (
            <g transform={'translate(' + fu * side + ' ' + fv * side + ') rotate(45)'}>
              <rect
                x="-10"
                y="-10"
                width="20"
                height="20"
                stroke="#0b241f"
                strokeWidth="4"
                fill="none"
              />
              <rect
                x="-10"
                y="-10"
                width="20"
                height="20"
                stroke="#87e6df"
                strokeWidth="2"
                fill="none"
              />
            </g>
          )}
          <g transform={'translate(' + cx * side + ' ' + cz * side + ') rotate(' + yaw + ')'}>
            <circle r="9" fill="#ec931d" stroke="#13191a" strokeWidth="2" />
            <path
              d="M 0 -24 L 9 -9 L 0 -12 L -9 -9 Z"
              fill="#ffb54c"
              stroke="#13191a"
              strokeWidth="1.6"
            />
          </g>
        </svg>
        <span className="map-north">↑ N</span>
        <span className="map-scale">{describe(frame.span / 5)}</span>
        {!loaded && <span className="map-loading">지도 계산 중…</span>}
      </button>
      {layer !== 'relief' && (
        <div className="map-analysis">
          <div className="map-ramp" style={{ background: layerGradient(layer) }} />
          <div className="map-ticks">
            {legends[layer].labels.map((label, i) => (
              <span key={i}>{label}</span>
            ))}
          </div>
          <div className="map-measure">
            <span>셀 폭 {(frame.span / side).toFixed(2)} m</span>
            <strong>
              {!fields ? '계산 중' : cell === undefined ? '지도 밖' : describeCell(fields, layer, cell)}
            </strong>
          </div>
          {layer === 'accumulation' && (
            <span>
              지도 범위 내 집수 ·{' '}
              {fields && cell !== undefined && !flow ? '하류 없음' : '노란 선은 하류 방향'}
            </span>
          )}
          {layer === 'aspect' && <span>내리막 방향 · 방향이 없는 곳은 짙은 회색</span>}
          {layer === 'exposure' && (
            <label>
              바람 진행 방향
              <select
                value={windOffset}
                onChange={(e) => {
                  setWindOffset(+e.target.value)
                  e.target.blur()
                }}
              >
                {[0, 90, 180, 270].map((offset) => (
                  <option key={offset} value={offset}>
                    {Number(((prevailing + offset + 360) % 360).toFixed(2)) % 360}°
                    {offset === 0 ? (survey?.dunes ? ' · 사구 기준' : ' · 북쪽') : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <output>
        {inView
          ? tag(x, z) +
            ' · ' +
            (water ? '수심 ' + (terrain.level! - bed).toFixed(1) : '지면 ' + bed.toFixed(1)) +
            ' m'
          : '지형 경계 밖'}
      </output>
      {sample && (
        <div
          className="map-probe"
          title="발밑 또는 포인터 아래 지형 삼각형의 가장 긴 변을 수평면에 투영한 길이와 면의 경사"
        >
          <span>최장 변 {sample.span.toFixed(2)} m</span>
          <span>삼각형 경사 {sample.slope.toFixed(1)}°</span>
        </div>
      )}
      {sample?.runoff !== undefined && sample.shelter !== undefined && (
        <div
          className="map-material"
          title="표고 원본에서 구한 정점 속성을 해당 삼각형에서 보간한 값입니다. 지도 범위에 따라 달라지지 않습니다."
        >
          <span>오목도 {sample.shelter.toFixed(2)}</span>
          <span>유로 {sample.runoff.toFixed(2)}</span>
          {sample.windShadow !== undefined && <span>바람 차폐 {sample.windShadow.toFixed(2)}</span>}
        </div>
      )}
      <label>
        이동 높이
        <select
          value={height}
          onChange={(e) => {
            setHeight(+e.target.value)
            e.target.blur()
          }}
        >
          <option value={1.7}>1.7 m · 눈높이</option>
          <option value={12}>12 m · 저공</option>
          <option value={80}>80 m · 상공</option>
          <option value={500}>500 m · 원경</option>
        </select>
      </label>
      {survey ? (
        <>
          <div className="map-focus">
            <span title={tag(fx, fz)}>◇ 세부 중심</span>
            <button
              type="button"
              disabled={s.loading || !loaded || !s.following || !canMove || nearFocus}
              onClick={concentrate}
            >
              카메라 위치로 옮기기
            </button>
          </div>
          {survey.sampling === 'adaptive' && (
            <>
              <div className="map-focus map-sites">
                <span>
                  □ 정밀 지점 {sites.length}/{maxDetailSites}
                </span>
                <button
                  type="button"
                  title={
                    nearSite
                      ? '여기에 정밀 지점이 있습니다.'
                      : '기존 중심을 유지하고 현재 위치에도 삼각형을 배분합니다.'
                  }
                  disabled={
                    s.loading ||
                    !loaded ||
                    !s.following ||
                    !canMove ||
                    nearFocus ||
                    nearSite ||
                    sites.length >= maxDetailSites
                  }
                  onClick={addSite}
                >
                  정밀 지점 추가
                </button>
              </div>
              {sites.length > 0 && (
                <details className="map-list">
                  <summary>정밀 지점 이동과 삭제</summary>
                  {sites.map(([a, b], i) => (
                    <div key={i}>
                      <button
                        type="button"
                        aria-label={'정밀 지점 ' + (i + 1) + ' 이동'}
                        disabled={s.loading || !loaded}
                        onClick={() => visitSite(a, b)}
                      >
                        {i + 1}. {tag(a, b)}
                      </button>
                      <button
                        type="button"
                        aria-label={'정밀 지점 ' + (i + 1) + ' 삭제'}
                        disabled={s.loading || !loaded}
                        onClick={() => removeSite(i)}
                      >
                        삭제
                      </button>
                    </div>
                  ))}
                </details>
              )}
              <div className="map-focus">
                <span title={line ? tag(...line.from) + ' → ' + tag(...line.to) : undefined}>
                  정밀 구간{lineLength && ' · ' + (lineLength / 1000).toFixed(2) + ' km'}
                </span>
                <button
                  type="button"
                  disabled={s.loading || !loaded || (!line && !chord)}
                  title={
                    line
                      ? '정밀 구간만 해제합니다.'
                      : chord
                        ? '카메라 경로의 첫 위치와 마지막 위치를 직선으로 잇고 구간 주변을 세분합니다.'
                        : '경로의 양 끝은 서로 달라야 하며 지도 경계에서 1.5 km 이상 떨어져야 합니다.'
                  }
                  onClick={() => setLine(line ? undefined : chord)}
                >
                  {line ? '정밀 구간 해제' : '경로 양 끝 연결'}
                </button>
              </div>
              {line && (
                <>
                  <label className="map-radius">
                    기준 거리
                    <select
                      disabled={s.loading || !loaded}
                      value={line.radius}
                      onChange={(e) => {
                        setLine({ ...line, radius: +e.target.value })
                        e.target.blur()
                      }}
                    >
                      {[
                        ...new Set([
                          limits.lineRadius.min,
                          256,
                          512,
                          1024,
                          limits.lineRadius.max,
                          line.radius,
                        ]),
                      ]
                        .sort((a, b) => a - b)
                        .map((r) => (
                          <option key={r} value={r}>
                            {r} m
                          </option>
                        ))}
                    </select>
                  </label>
                  <p>
                    청록색 직선 주변에 삼각형을 더 배분합니다. 기준 거리를 줄이면 좁은 곳에 집중합니다.
                  </p>
                </>
              )}
            </>
          )}
          <p>{hint}</p>
        </>
      ) : (
        <p>지도를 누르면 시선 방향을 유지하며 이동합니다.</p>
      )}
    </section>
  )
}
