import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Crosshair, Map, X } from 'lucide-react'
import type { TerrainView } from '../engine/runtime'
import { cameraAt } from '../engine/time'
import type { Studio } from './controller'
import { chart, relief } from './topography'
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
  const [loaded, setLoaded] = useState(false)
  const centerCamera = () => setFrame(chart(eye[0], eye[2], frame.span))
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
    const rows = relief(terrain, frame, side, image.data)
    setLoaded(false)
    let handle: number
    const paint = () => {
      const stop = performance.now() + 5
      while (performance.now() < stop) {
        if (rows.next().done) {
          ctx.putImageData(image, 0, 0)
          setLoaded(true)
          return
        }
      }
      handle = requestAnimationFrame(paint)
    }
    handle = requestAnimationFrame(paint)
    return () => cancelAnimationFrame(handle)
  }, [terrain, frame])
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
  const inView = Math.max(Math.abs(x), Math.abs(z)) <= 16000
  const bed = inView ? terrain.bed(x, z) : 0
  const water = terrain.level !== undefined && terrain.level >= bed
  return (
    <section className="terrain-map" aria-label="지형 탐색">
      <div className="map-title">
        <Map />
        지형 지도
        <div className="spacer" />
        <button title="카메라 중심으로" aria-label="카메라 중심으로" onClick={centerCamera}>
          <Crosshair />
        </button>
        <button title="지도 닫기" aria-label="지도 닫기" onClick={() => s.toggleTool()}>
          <X />
        </button>
      </div>
      <div className="map-scales" aria-label="지도의 한 변">
        {scales.map((n) => (
          <button
            key={n}
            aria-pressed={n === frame.span}
            onClick={() => setFrame(chart(eye[0], eye[2], n))}
          >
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
        {!loaded && <span className="map-loading">높이 계산 중…</span>}
      </button>
      <output>
        {inView
          ? tag(x, z) +
            ' · ' +
            (water ? '수심 ' + (terrain.level! - bed).toFixed(1) : '지면 ' + bed.toFixed(1)) +
            ' m'
          : '지형 경계 밖'}
      </output>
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
      <p>지도를 누르면 시선 방향을 유지하며 이동합니다.</p>
    </section>
  )
}
