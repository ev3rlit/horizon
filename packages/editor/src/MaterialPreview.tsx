import { useEffect, useRef, useState, useMemo, lazy, Suspense } from 'react'
import { Orbit, PanelsTopLeft } from 'lucide-react'
import {
  evaluateMaterialTransfer,
  type MaterialTransfer,
  restoreMaterial,
  type MaterialTile,
} from '@everlight/rendering/material'
import { type MaterialDesk, type Image, picture, draw } from './material-desk'
import { dimensions } from './material-library'
import { materialChannel, materialChannels, type MaterialChannel } from './material-session'

const StudioPreview = lazy(() => import('./StudioPreview'))
function pixels(tile: MaterialTile, channel: MaterialChannel) {
  return materialChannel({ tile, preview: picture(tile) }, channel)
}
export function Tile({
  image,
  repeat = 1,
  extentM,
  label,
  pick,
}: {
  image: Image
  repeat?: number
  extentM?: readonly [number, number]
  label: string
  pick?: (x: number, y: number) => void
}) {
  const el = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = el.current?.getContext('2d'),
      bitmap = draw(image)
    for (let i = 0; i < repeat; i++)
      for (let j = 0; j < repeat; j++) ctx?.drawImage(bitmap, i * image.width, j * image.height)
  }, [image, repeat])
  return (
    <canvas
      ref={el}
      aria-label={label}
      style={
        extentM
          ? {
              width: 'min(100cqw, ' + (100 * extentM[0]) / extentM[1] + 'cqh)',
              height: 'min(100cqh, ' + (100 * extentM[1]) / extentM[0] + 'cqw)',
              objectFit: 'fill',
            }
          : undefined
      }
      width={image.width * repeat}
      height={image.height * repeat}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        pick?.(
          Math.floor(((e.clientX - r.left) / r.width) * image.width * repeat) % image.width,
          Math.floor(((e.clientY - r.top) / r.height) * image.height * repeat) % image.height,
        )
      }}
    />
  )
}
export function Histogram({ image }: { image: Image }) {
  const bins = new Array<number>(48).fill(0)
  for (let i = 0; i < image.rgba.length; i += 4)
    bins[
      Math.floor(
        ((0.2126 * image.rgba[i] + 0.7152 * image.rgba[i + 1] + 0.0722 * image.rgba[i + 2]) / 256) * 48,
      )
    ]++
  const max = Math.max(...bins)
  return (
    <svg className="mt-histogram" aria-label="휘도 히스토그램" viewBox="0 0 192 46">
      {bins.map((v, i) => (
        <rect key={i} x={i * 4} y={46 - (v / max) * 46} width={3} height={(v / max) * 46} fill="#83e8c6">
          <title>{v} px</title>
        </rect>
      ))}
    </svg>
  )
}
/** Resolve a ray through the declared specimen at the picked surface sample. */
function OpticalProbe({
  spec,
  tile,
  x,
  y,
  extentM,
}: {
  spec: MaterialTransfer
  tile: MaterialTile
  x: number
  y: number
  extentM: readonly [number, number]
}) {
  const [expanded, expand] = useState(false)
  const [angle, change] = useState(0)
  const paths = useMemo(() => {
    if (!expanded) return
    try {
      const i = y * tile.width + x
      const sample = restoreMaterial(tile, i)
      const slope = Math.tan((angle * Math.PI) / 180)
      const u = ((x + 0.5) / tile.width - 0.5) * extentM[0],
        v = (0.5 - (y + 0.5) / tile.height) * extentM[1]
      return evaluateMaterialTransfer(spec, {
        originM: [u - slope, v, 1],
        direction: [slope, 0, -1],
        albedo: [sample.color[0], sample.color[1], sample.color[2]],
      })
    } catch (error) {
      return String(error)
    }
  }, [expanded, angle, tile, x, y, spec, extentM])
  return (
    <details className="mt-optics" onToggle={(event) => expand(event.currentTarget.open)}>
      <summary>광학 경로 · 파장별 에너지</summary>
      <label>
        입사각 {angle}°
        <input
          type="range"
          aria-label="광학 시편 입사각"
          min={-75}
          max={75}
          value={angle}
          onChange={(event) => change(event.currentTarget.valueAsNumber)}
        />
      </label>
      <small>위 표면에서 가리킨 점을 통과하는 시편 광선의 비율입니다. 단위는 %입니다.</small>
      {typeof paths === 'string' ? (
        <p className="mt-error">{paths}</p>
      ) : (
        paths && (
          <>
            <table>
              <thead>
                <tr>
                  {['nm', '반사', '투과', '산란', '흡수', '잔여'].map((name) => (
                    <th key={name}>{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paths.map((path) => (
                  <tr key={path.wavelengthNm}>
                    <th>{path.wavelengthNm}</th>
                    {[
                      path.reflected,
                      path.transmitted,
                      path.scattered,
                      path.absorbed,
                      path.remaining,
                    ].map((v, index) => (
                      <td key={index}>{(v * 100).toFixed(1)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {paths[1].events.length > 0 && (
              <details>
                <summary>550 nm · 경계 {paths[1].events.length}회</summary>
                <pre>
                  {paths[1].events
                    .map(
                      (e) =>
                        e.from +
                        ' → ' +
                        e.to +
                        ' · ' +
                        (e.distanceM * 1000).toPrecision(4) +
                        ' mm' +
                        (e.totalInternal ? ' · 전반사' : ''),
                    )
                    .join('\n')}
                </pre>
              </details>
            )}
          </>
        )
      )}
    </details>
  )
}

export default function Preview({ desk, mode, id }: { desk: MaterialDesk; mode: string; id: string }) {
  const properties = desk.editor.propertiesOf(id)
  const sphere = desk.spherePreview
  const showSphere = mode === 'preview' && sphere
  const [old, compare] = useState(false),
    [position, pick] = useState<[number, number]>()
  const [follow, track] = useState(mode === 'node')
  const pin = String(properties.pin ?? '')
  const as = pin || (follow ? desk.call?.options.as : undefined)
  const entry = desk.entry(desk.state.calls.find((c) => c.options.as === as)?.use ?? '')
  const port = pin
    ? String(properties.port ?? '')
    : ((desk.output?.ref === as ? desk.output?.port : undefined) ?? entry?.outputs[0]?.id)
  const channel = Object.hasOwn(materialChannels, String(properties.channel))
    ? (properties.channel as MaterialChannel)
    : mode === 'height'
      ? 'relief'
      : 'color'
  function configure(values: Record<string, string>) {
    const result = desk.editor.configurePanel(id, { ...properties, ...values })
    if (!result.ok) desk.error(result.error.message ?? result.error.code)
  }
  const extentM = desk.extentM
  const node = useMemo(
    () =>
      as && extentM
        ? desk.graph.inspect(as, port || undefined, {
            width: 80,
            height: 80,
            extentM,
            inputs: desk.inputs,
          })
        : undefined,
    [desk, desk.state.digest, as, port, desk.inputs, extentM],
  )
  const frame = old ? desk.previous : desk.current
  const tile = as ? (node?.ok ? node.value : undefined) : frame?.tile
  const image = useMemo(
    () => (!showSphere && tile ? pixels(tile, channel) : undefined),
    [tile, channel, showSphere],
  )
  const shownExtent = as ? extentM : frame?.extentM
  const fit = desk.state.catalog && mode === 'preview' ? shownExtent : undefined
  const x = Math.max(
      0,
      Math.min(position?.[0] ?? Math.floor((tile?.width ?? 1) / 2), (tile?.width ?? 1) - 1),
    ),
    y = Math.max(
      0,
      Math.min(position?.[1] ?? Math.floor((tile?.height ?? 1) / 2), (tile?.height ?? 1) - 1),
    )
  const sample = tile && restoreMaterial(tile, Math.max(0, y * tile.width + x))
  return (
    <>
      <div className="mt-row">
        <select
          aria-label="관찰할 출력"
          value={pin ? pin + '/' + port : follow ? '*' : ''}
          onChange={(e) => {
            const s = e.target.value,
              [a, p] = s.split('/')
            track(s === '*')
            configure({ pin: s === '*' ? '' : a, port: p ?? '' })
          }}
        >
          <option value="">최종 출력</option>
          <option value="*">선택 추적</option>
          {desk.state.calls.flatMap(
            (c) =>
              desk.entry(c.use)?.outputs.map((p) => (
                <option key={c.options.as + '/' + p.id} value={c.options.as + '/' + p.id}>
                  {c.options.as}.{p.id}
                </option>
              )) ?? [],
          )}
        </select>
        {mode === 'preview' && (
          <button
            type="button"
            aria-label="구체 보기"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            title={sphere ? '평면으로 보기' : '조명을 받는 구체로 보기'}
            aria-pressed={sphere}
            className={sphere ? 'on' : ''}
            onClick={() => {
              desk.spherePreview = !sphere
              desk.refresh()
            }}
          >
            {sphere ? <PanelsTopLeft size={15} /> : <Orbit size={15} />} {sphere ? '평면' : '구체'}
          </button>
        )}
        {!showSphere && (
          <select
            aria-label="표면 채널"
            value={channel}
            onChange={(e) => configure({ channel: e.target.value })}
          >
            {Object.entries(materialChannels).map(([key, v]) => (
              <option key={key} value={key}>
                {v}
              </option>
            ))}
          </select>
        )}
        <button
          disabled={!desk.previous || !!as}
          className={old ? 'on' : ''}
          aria-label="이전 판과 비교"
          onClick={() => compare(!old)}
        >
          A/B
        </button>
      </div>
      {desk.state.catalog && (
        <small>
          제작 중 · {dimensions(extentM)} · {desk.state.catalog.variant ?? '기본 상태'} ·{' '}
          {showSphere ? '드래그 회전 · Shift로 조명' : '표면 채널'}
        </small>
      )}
      {!as && frame && frame.digest !== desk.state.digest && (
        <small>
          이전 판 표시 중 · {frame.finish} · {frame.digest.slice(0, 10)} ·{' '}
          {dimensions(frame.extentM ?? null)}
        </small>
      )}
      {node && !node.ok && <p className="mt-error">{node.error.message ?? node.error.code}</p>}
      {showSphere && tile && shownExtent ? (
        <div
          className="mt-screen mt-specimen"
          style={{ position: 'relative' }}
          data-resolution={tile.width}
          data-digest={frame?.digest}
        >
          <Suspense fallback={<small>3D 미리보기 준비 중…</small>}>
            <StudioPreview
              tile={tile}
              extentM={shownExtent}
              optics={
                !as && frame?.digest === desk.state.digest ? desk.state.catalog?.optics : undefined
              }
            />
          </Suspense>
        </div>
      ) : mode === 'channels' && tile ? (
        <div className="mt-channels">
          {Object.entries(materialChannels).map(([id, v]) => (
            <figure key={id}>
              <Tile image={pixels(tile, id as MaterialChannel)} label={v} />
              <figcaption>{v}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        image && (
          <div
            className={fit ? 'mt-screen mt-specimen' : 'mt-screen'}
            data-digest={frame?.digest}
            data-resolution={image.width}
          >
            {mode === 'compare' && desk.previous && (
              <Tile image={pixels(desk.previous.tile, channel)} label="이전 표면" />
            )}
            <Tile
              image={image}
              label="2D 표면"
              extentM={fit ?? undefined}
              repeat={mode === 'tiling' ? 3 : 1}
              pick={(x, y) => pick([x, y])}
            />
          </div>
        )
      )}
      {image && mode === 'pixel' && <Histogram image={image} />}
      {sample && (
        <small>
          {as || frame?.finish} · {tile?.width}² · ({x}, {y})　
          {Array.from(sample.color, (n) => n.toFixed(2)).join(' ')} ·{' '}
          {(sample.heightM * 1000).toFixed(2)} mm
        </small>
      )}
      {mode === 'preview' &&
        !as &&
        tile &&
        extentM &&
        frame?.digest === desk.state.digest &&
        desk.state.catalog?.optics && (
          <OpticalProbe spec={desk.state.catalog.optics} tile={tile} x={x} y={y} extentM={extentM} />
        )}
      {mode === 'pixel' && sample && <pre>{JSON.stringify(sample, null, 2)}</pre>}
      {!image && !(showSphere && tile && shownExtent) && (
        <p>{desk.busy ? '미리보기 계산 중…' : '표면의 출력을 지정하세요.'}</p>
      )}
    </>
  )
}
