import './style.css'
import { harbor } from './harbor'
import { chimes } from './chimes'
import { sea } from './sea'
import { lanes } from './chart'
const game = harbor(),
  scene = sea(document.querySelector('canvas')!),
  sound = chimes()
const id = (name: string) => document.getElementById(name)!
const button = (name: string) => id(name) as HTMLButtonElement
window.addEventListener('pointerdown', sound.unlock)
window.addEventListener('keydown', sound.unlock)
for (const l of lanes) button(l).onclick = () => game.ring(l)
button('start').onclick = () => game.start()
button('sound').onclick = () => (id('sound').textContent = sound.toggle() ? '소리 켜짐' : '소리 꺼짐')
let prev = performance.now(),
  elapsed = 0
function frame(now: number) {
  elapsed += Math.max(0, Math.min(0.25, (now - prev) / 1000))
  prev = now
  while (elapsed >= 0.05) {
    game.tick()
    elapsed -= 0.05
  }
  const events = game.events.splice(0)
  for (const e of events) sound.play(e)
  scene.draw(game, now / 1000, events)
  button('start').disabled = game.state.phase !== 'plan'
  for (const l of lanes)
    button(l).disabled = !game.light.read('Echo') || !game.state.fleet.some((s) => s.lane === l)
  id('lamp').textContent = '불빛 ' + game.light.read('Health') + ' / 8'
  id('shipcount').textContent = '종소리 ' + game.light.read('Echo')
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
