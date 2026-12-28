import { startBasalt } from './main'
import { plumeHeight } from './level'
import source from './level.ts?raw'
import './editor.css'

// Mount the same level and camera as the standalone demo. The preview changes
// a live parameter only, leaving the source and the distribution seed intact.
export async function openBasalt(root: HTMLElement) {
  document.title = 'BASALT REACH · Everlight 에디터'
  const stage = document.createElement('main')
  stage.id = 'basalt'
  root.replaceChildren(stage)
  const scene = await startBasalt(stage)
  const initial = scene.getState().heightScale
  const panel = document.createElement('details')
  panel.id = 'basalt-inspector'
  panel.open = window.innerWidth > 620
  panel.innerHTML = `
    <summary>억새 높이 <output for="reed-height"></output></summary>
    <div>
      <input aria-label="억새 높이 배율" type="range" id="reed-height" min="${plumeHeight.min}" max="${plumeHeight.max}" step="0.01">
      <button type="button">원복</button>
    </div>
    <details>
      <summary></summary>
      <pre></pre>
    </details>`
  const lines = source.split('\n')
  const row = lines.findIndex((s) => s.includes('export const plumeHeight'))
  panel.querySelector(':scope > details > summary')!.textContent =
    'level.ts · ' + (row + 1) + '  /  plumeHeight'
  panel.querySelector('pre')!.textContent = lines
    .slice(row, row + 6)
    .join('\n')
    .split('as const')[0]
    .trim()
  const output = panel.querySelector('output')!
  const slider = panel.querySelector('input')!
  const reset = panel.querySelector('button')!
  const reflect = (value: number) => {
    output.value = value.toFixed(2) + ' ×'
    slider.value = String(value)
    reset.disabled = Math.abs(initial - value) < 1e-6
  }
  function edit(value: number) {
    scene.setHeight(value)
    reflect(scene.getState().heightScale)
  }
  panel.addEventListener('keydown', (e) => e.stopPropagation())
  slider.oninput = () => edit(slider.valueAsNumber)
  reset.onclick = () => edit(initial)
  reflect(initial)
  stage.append(panel)
  return () => {
    scene.dispose()
    stage.remove()
  }
}
