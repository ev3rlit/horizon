import { memo, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DesignContext, type Design } from '../entities/design'
import type { Sample } from './catalog'

// Keep the viewport, selectors, control IDs and keyboard focus local to each
// specimen. about:blank inherits our origin, including when opened via file://.
export const Preview = memo(function Preview({ sample, design }: { sample: Sample; design: Design }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [doc, setDocument] = useState<Document>()
  const [width, height] = sample.size
  const base = sample.screen ? width / 1280 : 1
  const [scale, resize] = useState(base)
  useLayoutEffect(() => {
    const container = ref.current!.parentElement!.parentElement!
    const observer = new ResizeObserver(() => {
      resize(base * Math.min(container.clientWidth / width, container.clientHeight / height))
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [base, width, height])
  useLayoutEffect(() => {
    const target = ref.current!.contentDocument!
    const head = target.head
    function styles() {
      head.replaceChildren(
        ...Array.from(document.head.querySelectorAll('style,link[rel="stylesheet"]'), (el) =>
          el.cloneNode(true),
        ),
      )
    }
    styles()
    const observer = new MutationObserver(styles)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    setDocument(target)
    return () => observer.disconnect()
  }, [doc])
  const frame = doc?.defaultView
  const View = sample.view
  return (
    <div className="preview-stage">
      <div style={{ width: (width * scale) / base, height: (height * scale) / base }}>
        <iframe
          ref={ref}
          onLoad={(e) => setDocument(e.currentTarget.contentDocument!)}
          title={sample.name}
          style={{
            width: width / base,
            height: height / base,
            transform: 'scale(' + scale + ')',
            transformOrigin: 'top left',
          }}
        />
      </div>
      {frame &&
        createPortal(
          <DesignContext.Provider value={design}>
            {sample.screen ? (
              <View frame={frame} />
            ) : (
              <div className="specimen" style={design.tokens}>
                <View frame={frame} />
              </div>
            )}
          </DesignContext.Provider>,
          doc.body,
        )}
    </div>
  )
})
