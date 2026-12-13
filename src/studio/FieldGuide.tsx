import { useEffect, useRef, useState } from 'react'
import type { Studio } from './controller'
import { BookmarkPlus, ArrowLeftRight, Pipette, Info, Maximize2, Minimize2, X } from 'lucide-react'
import iceland from '../../docs/references/terrain.json'
import ranges from '../../docs/references/ranges.json'
import { ReferenceImage } from './ReferenceImage'
import './guide.css'

// Lazy Studio module. Import only URLs eagerly. The browser decodes the
// selected photograph and its immediate neighbours, never the whole album.
const files = import.meta.glob<string>('../../assets/references/*.jpg', {
  eager: true,
  query: '?url',
  import: 'default',
})
const catalog = {
  groups: [...iceland.groups, ...ranges.groups],
  photos: [...iceland.photos, ...ranges.photos],
}
const chapters = catalog.groups.map((group) => ({
  ...group,
  photos: catalog.photos
    .filter((p) => p.serial.startsWith(group.key + '-'))
    .map((p) => ({ ...p, src: files['../../assets/references/' + p.serial + '.jpg'] })),
}))

const locations = new Map(
  chapters.flatMap((group, chapter) =>
    group.photos.map((p, index) => [p.serial, { chapter, index }] as const),
  ),
)
export default function FieldGuide({ s, close }: { s: Studio; close: () => void }) {
  const marks = s.document?.bookmarks ?? []
  const links = marks.flatMap((mark) => {
    const photo = mark.reference && locations.get(mark.reference)
    return photo ? [{ mark, photo }] : []
  })
  // Two views can share an instant. Match the lens and sight line too.
  // Resolve the selection once, leaving manual browsing alone thereafter.
  const [start] = useState(() => {
    const pose = s.pose
    const match =
      pose &&
      links.find(
        ({ mark }) =>
          mark.frame === s.frameNumber &&
          Math.abs(mark.fov - pose.fov) < 1e-6 &&
          mark.eye.every((v, k) => Math.abs(v - pose.eye[k]) < 1e-6) &&
          mark.target.every((v, k) => Math.abs(v - pose.target[k]) < 1e-6),
      )
    return match?.photo ?? links[0]?.photo
  })
  const [chapter, select] = useState(start?.chapter ?? 0),
    [index, go] = useState(start?.index ?? 0)
  const panel = useRef<HTMLElement>(null)
  const notes = useRef<HTMLDivElement>(null)
  const [info, details] = useState(false),
    [picking, pick] = useState(false),
    [wide, expand] = useState(false),
    [left, dock] = useState(true)
  const { title, photos, observation, method } = chapters[chapter]
  const photo = photos[index]
  useEffect(() => {
    if (panel.current)
      panel.current.scrollTop = info ? Math.max(0, (notes.current?.offsetTop ?? 0) - 50) : 0
  }, [info])
  const wrap = (n: number) => (n + photos.length) % photos.length
  const shift = (step: number) => go((i) => wrap(i + step))
  return (
    <section
      ref={panel}
      aria-label="지형 참고 사진"
      className={['guide', wide ? 'wide' : left ? 'left' : 'right'].join(' ')}
    >
      <div className="guide-toolbar">
        <select
          value={chapter}
          aria-label="사진 주제"
          onChange={(e) => {
            select(+e.target.value)
            go(0)
            e.target.blur()
          }}
        >
          {chapters.map(({ key, title }, n) => (
            <option key={key} value={n}>
              {title}
            </option>
          ))}
        </select>
        <button
          title="사진에서 재질색 선택"
          aria-label="사진에서 재질색 선택"
          aria-pressed={picking}
          onClick={() => {
            pick(!picking)
            details(false)
          }}
        >
          <Pipette />
        </button>
        {!wide && (
          <button title="반대편에 놓기" aria-label="반대편에 놓기" onClick={() => dock(!left)}>
            <ArrowLeftRight />
          </button>
        )}
        <button
          title={wide ? '작게 보기' : '사진 확대'}
          aria-label={wide ? '작게 보기' : '사진 확대'}
          onClick={() => expand(!wide)}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button title="참고 사진 닫기" aria-label="참고 사진 닫기" onClick={close}>
          <X />
        </button>
      </div>
      <ReferenceImage
        key={photo.serial + String(picking)}
        s={s}
        photo={photo}
        picking={picking}
        shift={shift}
      />
      <div className="guide-strip">
        {[-2, -1, 0, 1, 2].map((step) => {
          const p = photos[wrap(index + step)]
          return (
            <button
              key={p.serial}
              title={p.title}
              aria-label={p.serial}
              aria-pressed={step === 0}
              onClick={() => shift(step)}
            >
              <img src={p.src} alt="" draggable={false} />
            </button>
          )
        })}
      </div>
      <div className="guide-byline">
        <span>{photo.serial.toUpperCase()}</span>
        <small title={photo.author}>{photo.author}</small>
        <small>{photo.license}</small>
        <button
          aria-label="관찰 메모와 출처"
          title="관찰 메모와 출처"
          aria-expanded={info}
          onClick={() => details(!info)}
        >
          <Info />
        </button>
      </div>
      <div className="guide-links">
        <select
          aria-label="사진과 연결한 시점"
          disabled={s.loading || !links.length}
          value=""
          onChange={(e) => {
            const target = links.find(({ mark }) => mark.id === e.target.value)
            if (!target) return
            select(target.photo.chapter)
            go(target.photo.index)
            s.recall(target.mark.id)
            e.target.blur()
          }}
        >
          <option disabled value="">
            연결한 시점 · {links.length}
          </option>
          {links.map(({ mark }) => (
            <option key={mark.id} value={mark.id}>
              {mark.label} · #{mark.frame}
            </option>
          ))}
        </select>
        <button
          title="이 사진과 현재 카메라 위치, 프레임을 북마크에 저장"
          aria-label="사진과 시점 저장"
          disabled={s.loading || marks.length >= 64}
          onClick={() => s.addBookmark(photo.serial)}
        >
          <BookmarkPlus />
          시점 저장
        </button>
      </div>
      {info && (
        <div ref={notes} className="guide-details">
          <b>{title} · 관찰</b>
          <p>{observation}</p>
          <b>엔진 실험</b>
          <p>{method}</p>
          <div>{photo.title}</div>
          <div>
            {photo.author}
            {photo.attribution && photo.author !== photo.attribution ? ' · ' + photo.attribution : ''}
          </div>
          <div>{photo.license} · Wikimedia Commons 제공본</div>
          <div>{photo.licenseURL}</div>
          <div>{photo.file}</div>
        </div>
      )}
    </section>
  )
}
