import { memo, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DesignContext, type Design } from '../entities/design'
import type { Sample } from './catalog'

// Keep the viewport, selectors, control IDs and keyboard focus local to each
// specimen. about:blank inherits our origin, including when opened via file://.
export const Preview = memo(function Preview({ sample, design }: { sample: Sample; design: Design }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [frame, setFrame] = useState<Window>()
  useLayoutEffect(() => {
    const target = ref.current!.contentWindow!
    const head = target.document.head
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
    setFrame(target)
    return () => observer.disconnect()
  }, [])
  const View = sample.view
  const [width, height] = sample.size
  const scale = sample.screen ? width / 1280 : 1
  return (
    <>
      <iframe
        ref={ref}
        title={sample.name}
        style={{
          width: width / scale,
          height: height / scale,
          transform: 'scale(' + scale + ')',
          transformOrigin: 'top left',
        }}
      />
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
          frame.document.body,
        )}
    </>
  )
})
