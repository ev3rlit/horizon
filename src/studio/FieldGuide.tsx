import { useState } from 'react'
import { ArrowLeftRight, ArrowLeft, ArrowRight, Info, Maximize2, Minimize2, X } from 'lucide-react'
import catalog from '../../docs/references/terrain.json'
import './guide.css'

// Lazy Studio module. Import only URLs eagerly. The browser decodes the
// selected photograph and its immediate neighbours, never the whole album.
const files = import.meta.glob<string>('../../assets/references/*.jpg', {
  eager: true,
  query: '?url',
  import: 'default',
})
const chapters = catalog.groups.map((group) => ({
  ...group,
  photos: catalog.photos
    .filter((p) => p.serial.startsWith(group.key + '-'))
    .map((p) => ({ ...p, src: files['../../assets/references/' + p.serial + '.jpg'] })),
}))

export default function FieldGuide({ close }: { close: () => void }) {
  const [chapter, select] = useState(0),
    [index, go] = useState(0)
  const [info, details] = useState(false),
    [wide, expand] = useState(false),
    [left, dock] = useState(true)
  const { title, photos, observation, method } = chapters[chapter]
  const photo = photos[index]
  const wrap = (n: number) => (n + photos.length) % photos.length
  const shift = (step: number) => go((i) => wrap(i + step))
  return (
    <section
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
      <div className="guide-image">
        <img
          key={photo.serial}
          data-serial={photo.serial}
          src={photo.src}
          alt={photo.title}
          draggable={false}
        />
        <button aria-label="이전 사진" title="이전 사진" onClick={() => shift(-1)}>
          <ArrowLeft />
        </button>
        <button aria-label="다음 사진" title="다음 사진" onClick={() => shift(1)}>
          <ArrowRight />
        </button>
      </div>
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
      {info && (
        <div className="guide-details">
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
