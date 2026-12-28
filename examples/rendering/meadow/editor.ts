/// <reference lib="es2025.float16" />
import shell from './index.html?raw'
import './style.css'

// Mount the actual runnable sample in the editor. Discard the standalone
// script tag and load its entry only after its canvas exists.
export async function openMeadow(root: HTMLElement) {
  document.title = 'VAST WILDERNESS · Everlight 에디터'
  const fragment = new DOMParser().parseFromString(shell, 'text/html')
  const stage = fragment.getElementById('stage')
  if (!stage) throw Error('초지 화면을 찾지 못했습니다.')
  root.replaceChildren(stage)
  const app = await import('./main')
  return () => {
    app.shutdown()
    stage.remove()
  }
}
