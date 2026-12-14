import { useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { clamp } from '../engine/time'
import { pigments, setPigment, type Pigment } from '../engine/pigments'
import type { World } from '../engine/world'
import { samplePatch, hex, imagePoint, transferPigment } from './swatch'
import type { Studio } from './controller'
type Point = { x: number; y: number }
type Photo = { src: string; title: string; serial: string }

function read(img: HTMLImageElement, { x, y }: Point) {
  const width = img.naturalWidth,
    height = img.naturalHeight
  const i = Math.max(x - 5, 0),
    j = Math.max(y - 5, 0)
  const canvas = document.createElement('canvas')
  const w = (canvas.width = Math.min(x + 6, width) - i)
  const h = (canvas.height = Math.min(y + 6, height) - j)
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
  if (!ctx) throw Error('사진 색을 읽을 수 없습니다.')
  ctx.drawImage(img, i, j, w, h, 0, 0, w, h)
  const value = samplePatch(ctx.getImageData(0, 0, w, h).data)
  return { x, y, width, height, w, h, value }
}
type Patch = ReturnType<typeof read>

function Transfer({ s, world, patch, photo }: { s: Studio; world: World; patch: Patch; photo: Photo }) {
  const { terrain } = world
  const palette = pigments(world)
  const labels: Record<Pigment, string> = {
    rock: '암석',
    high: terrain.elevation?.piedmont
      ? '자갈'
      : terrain.profile === 'desert'
        ? '밝은 모래'
        : terrain.profile === 'tundra'
          ? '이끼 밝은 부분'
          : terrain.profile === 'alpine'
            ? '설면'
            : '상부 사암',
    sand: '모래',
    earth: '마른 땅',
    oxide: '산화철',
    tuff: '응회암',
    water: '물',
    sediment: '부유 퇴적물',
  }
  const preferred: Record<string, Pigment> = {
    lava: 'high',
    grass: 'high',
    river: 'water',
    shore: 'sand',
    fold: 'oxide',
  }
  const [selected, select] = useState<Pigment>(preferred[photo.serial.split('-')[0]] ?? 'rock')
  const key = palette[selected] ? selected : 'rock'
  const [amount, mix] = useState(75)
  const [preserve, keep] = useState(true)
  const [previous, record] = useState<{ id: string; base: string; output: string }>()
  const id = [patch.x, patch.y, key, amount, preserve].join('/')
  const current = palette[key]!
  const done = previous?.id === id && previous.output === current
  const base = done ? previous.base : current
  const output = transferPigment(base, patch.value, amount / 100, preserve)
  const apply = () => {
    s.change((draft) => setPigment(draft, key, output))
    record({ id, base, output })
  }
  return (
    <div className="transfer">
      <div className="transfer-head">
        <span>사진에서 한 곳을 선택하세요</span>
        <samp>
          {patch.w}×{patch.h} px
        </samp>
      </div>
      <div className="transfer-colors">
        {[
          ['사진', hex(patch.value)],
          ['기존', base],
          ['결과', output],
        ].map(([name, value]) => (
          <div key={name}>
            <i style={{ background: value }} />
            <span>{name}</span>
            <output aria-label={name + ' 색'}>{value}</output>
          </div>
        ))}
      </div>
      <div className="transfer-line">
        <select
          aria-label="색을 적용할 재질"
          value={key}
          onChange={(e) => select(e.target.value as Pigment)}
        >
          {(Object.keys(labels) as Pigment[])
            .filter((k) => !!palette[k])
            .map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
        </select>
        <label title="사진의 조명과 재질색을 분리하기 위해 기존 색의 선형 RGB 휘도를 유지합니다.">
          <input type="checkbox" checked={preserve} onChange={(e) => keep(e.target.checked)} />
          기존 밝기 유지
        </label>
      </div>
      <div className="transfer-line">
        <span>혼합</span>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={amount}
          aria-label="사진 색 혼합"
          onChange={(e) => mix(e.target.valueAsNumber)}
        />
        <output>{amount}%</output>
        <button
          className="transfer-apply"
          disabled={s.loading || current.toLowerCase() === output.toLowerCase()}
          onClick={apply}
          aria-label="재질에 색 적용"
        >
          {done ? (
            <>
              <Check />
              적용됨
            </>
          ) : (
            '색 적용'
          )}
        </button>
      </div>
    </div>
  )
}

export function ReferenceImage({
  s,
  photo,
  picking,
  shift,
}: {
  s: Studio
  photo: Photo
  picking: boolean
  shift: (step: number) => void
}) {
  const image = useRef<HTMLImageElement>(null)
  const [spot, mark] = useState<Patch>()
  const [message, warn] = useState('')
  function sample(point?: Point) {
    const img = image.current
    if (!img?.naturalWidth) return
    try {
      mark(
        read(
          img,
          point ?? { x: Math.floor(img.naturalWidth / 2), y: Math.floor(img.naturalHeight / 2) },
        ),
      )
      warn('')
    } catch {
      mark(undefined)
      warn('이 사진의 색을 읽을 수 없습니다.')
    }
  }
  function move(e: KeyboardEvent) {
    if (!picking || !spot) return
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
    if (!dx && !dy) return
    e.stopPropagation()
    e.preventDefault()
    const step = e.shiftKey ? 10 : 1
    sample({
      x: clamp(spot.x + dx * step, 0, spot.width - 1),
      y: clamp(spot.y + dy * step, 0, spot.height - 1),
    })
  }
  return (
    <>
      <div className={'guide-image' + (picking ? ' sampling' : '')}>
        <img
          ref={image}
          data-serial={photo.serial}
          src={photo.src}
          alt={photo.title}
          draggable={false}
          tabIndex={picking ? 0 : undefined}
          onLoad={() => {
            if (picking) sample()
          }}
          title={picking ? '눌러서 색 선택 · 방향키로 1픽셀씩 이동 · Shift로 10픽셀씩 이동' : undefined}
          onKeyDown={move}
          onClick={(e) => {
            if (!picking) return
            const img = e.currentTarget,
              box = img.getBoundingClientRect()
            const point = imagePoint(
              img.naturalWidth,
              img.naturalHeight,
              box,
              e.clientX - box.left,
              e.clientY - box.top,
            )
            if (point) sample(point)
          }}
        />
        {picking && spot && (
          <svg
            className="swatch-marker"
            viewBox={'0 0 ' + spot.width + ' ' + spot.height}
            aria-hidden="true"
          >
            {(
              [
                ['#101216', 4],
                ['white', 1.5],
              ] as const
            ).map(([stroke, width]) => (
              <circle
                key={stroke}
                cx={spot.x + 0.5}
                cy={spot.y + 0.5}
                r="19"
                stroke={stroke}
                strokeWidth={width}
                fill="none"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <circle
              cx={spot.x + 0.5}
              cy={spot.y + 0.5}
              r="4"
              fill="#fff"
              stroke="#141414"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        {!picking && (
          <>
            <button aria-label="이전 사진" title="이전 사진" onClick={() => shift(-1)}>
              <ArrowLeft />
            </button>
            <button aria-label="다음 사진" title="다음 사진" onClick={() => shift(1)}>
              <ArrowRight />
            </button>
          </>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      {picking && spot && s.document && <Transfer s={s} world={s.document} patch={spot} photo={photo} />}
    </>
  )
}
