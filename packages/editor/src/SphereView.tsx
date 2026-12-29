import { useEffect, useRef, useState } from 'react'
import type { MaterialTransfer } from '@everlight/rendering/material'
import type {
  SphereMaps,
  SphereDetail,
  DetailWindow,
} from '../../../examples/rendering/materials/sphere/bake'
import { openStudio, type StudioSettings } from '../../../examples/rendering/materials/sphere/studio'

export function SphereView({
  maps,
  detail,
  watch,
  optics,
  settings,
  change,
  reset = 0,
  onApi,
}: {
  maps?: SphereMaps
  detail?: SphereDetail
  watch?: (window: DetailWindow | null) => void
  optics?: MaterialTransfer
  settings: StudioSettings
  change: (values: Partial<StudioSettings>) => void
  reset?: number
  onApi?: (api: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{
    x: number
    y: number
    light: boolean
    angle: number
    el: number
    pointer: number
  } | null>(null)
  const [studio, ready] = useState<Awaited<ReturnType<typeof openStudio>>>()
  const [error, fail] = useState('')
  useEffect(() => {
    let alive = true
    let release: undefined | (() => void)
    const params = new URLSearchParams(location.search)
    openStudio(canvas.current!, params.get('backend') === 'webgl2' || params.has('gl'))
      .then((host) => {
        if (!alive) {
          host.close()
          return
        }
        release = host.close
        ready(host)
      })
      .catch((e) => {
        if (alive) fail(String(e))
      })
    return () => {
      alive = false
      release?.()
    }
  }, [])
  useEffect(() => {
    if (studio) onApi?.(studio.api)
  }, [onApi, studio])
  useEffect(() => {
    studio?.configure(settings)
  }, [studio, settings])
  useEffect(() => {
    if (maps && studio) studio.show(maps, optics, detail)
  }, [studio, maps, optics, detail])
  useEffect(() => {
    studio?.watch(watch)
    return () => studio?.watch()
  }, [studio, watch])
  useEffect(() => {
    studio?.reset()
  }, [studio, reset])
  useEffect(() => {
    const c = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      change({ zoom: Math.max(0.6, Math.min(10, settings.zoom * Math.exp(-e.deltaY * 0.0014))) })
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => c.removeEventListener('wheel', wheel)
  }, [change, settings.zoom])
  return (
    <>
      <canvas
        className="sphere-viewport"
        aria-label="재질 구체"
        tabIndex={0}
        data-api={studio?.api}
        data-size={maps?.size}
        data-detail={detail?.window.resolution}
        data-region={detail && [detail.window.region.x, detail.window.region.y].join(',')}
        data-bake={maps && (maps.backend ?? 'cpu')}
        ref={canvas}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: 'grab',
          touchAction: 'none',
          opacity: studio && maps ? 1 : 0,
        }}
        onPointerDown={(e) => {
          e.stopPropagation()
          if (drag.current) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            light: e.shiftKey || e.button === 2,
            angle: settings.angle,
            el: settings.elevation,
            pointer: e.pointerId,
          }
          e.currentTarget.style.cursor = 'grabbing'
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || d.pointer !== e.pointerId) return
          e.stopPropagation()
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y
          if (d.light)
            change({
              angle: ((d.angle + dx * 0.52 + 1980) % 360) - 180,
              elevation: Math.min(88, Math.max(2, d.el - dy * 0.32)),
            })
          else {
            studio?.rotate(dx * 0.009, dy * 0.009)
            d.x = e.clientX
            d.y = e.clientY
          }
        }}
        onLostPointerCapture={(e) => {
          drag.current = null
          e.currentTarget.style.cursor = 'grab'
        }}
        onContextMenu={(e) => e.preventDefault()}
        onDoubleClick={() => {
          studio?.reset()
          change({ zoom: 1 })
        }}
        onKeyDown={(e) => {
          const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
          const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
          if (dx || dy) {
            e.preventDefault()
            e.stopPropagation()
            studio?.rotate(dx * 0.16, dy * 0.16)
          }
        }}
      />
      {error && (
        <span role="alert" style={{ position: 'absolute', top: '44%', left: '10%', maxWidth: '80%' }}>
          3D 장치를 열지 못했습니다. {error}
        </span>
      )}
    </>
  )
}
