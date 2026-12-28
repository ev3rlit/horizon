// Replay regular keys at the 3rd viewpoint. The dogleg between trunks at
// 10.6 m and 11.3 m keeps the camera at eye level all the way to the clearing.
// This runs in the page for both the capture and the separate timing run.
export function trail(warmup) {
  let origin
  const held = new Set()
  function set(code, pressed) {
    if (pressed === held.has(code)) return
    if (pressed) held.add(code)
    else held.delete(code)
    dispatchEvent(new KeyboardEvent(pressed ? 'keydown' : 'keyup', { code }))
  }
  const step = ({ detail: r }) => {
    if (r.view !== 3 || r.paused || warmup-- > 0) return
    origin ??= r.time
    const t = r.time - origin
    set('KeyW', t >= 1 && t < 11)
    set('KeyA', t >= 3.5 && t < 4.48)
    set('KeyD', (t >= 6 && t < 6.98) || (t >= 9.56 && t < 9.94))
    if (t >= 11) document.removeEventListener('everlight:meadow-frame', step)
  }
  document.addEventListener('everlight:meadow-frame', step)
}
