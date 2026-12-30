import { maps } from '../../../../examples/multi-world-runtime/lab/maps.ts'
import { villageView } from '../../../../examples/multi-world-runtime/lab/view.ts'
import { check } from './common.mjs'
export function display() {
  const root = document.createElement('div')
  const canvas = document.createElement('canvas')
  document.body.append(root, canvas)
  document.body.style.margin = '0'
  root.style = 'display:grid;grid-template-columns:repeat(10,1fr)'
  canvas.style = 'width:1200px;height:720px'
  const style = document.createElement('style')
  style.textContent =
    'button{height:78px;position:relative;padding:0}button canvas{width:100%;height:100%}button b, small{position:absolute;left:0;top:0;background:white}small{top:auto;bottom:0}'
  document.head.append(style)
  const draw = maps(root, () => {})
  const view = villageView(canvas, () => {})
  const gl = canvas.getContext('webgl2')
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
  return {
    gpu,
    submit(kind, branches, tick) {
      check(
        branches.length === (kind === 'grid' ? 100 : 2) && branches.every((b) => b.tick === tick),
        'stale frame',
      )
      root.style.display = kind === 'grid' ? 'grid' : 'none'
      canvas.hidden = kind === 'grid'
      if (kind === 'grid') draw(branches, -1)
      else {
        check(canvas.clientWidth > 0 && !gl.isContextLost(), 'renderer')
        view.render(branches, -1, 0)
      }
    },
    close() {
      view.dispose()
      canvas.remove()
      root.remove()
      style.remove()
    },
  }
}
