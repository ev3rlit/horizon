import { drive, driving, separation, type Journey } from './vehicle'

const get = (id: string) => document.getElementById(id)!
const ui = get('rideBar')
const hint = get('hint')
const keys = hint.querySelector<HTMLElement>('.keys')!
const touch = hint.querySelector<HTMLElement>('.touch')!
const dial = get('dial')
const action = get('action')
const label = action.querySelector('span')!
const speed = get('speed')
const meter = get('meter')
const camera = get('camera')
const brake = get('brake')
const guide = {
  foot: [
    'W A S D　이동　 ·　 Shift　달리기　 ·　 드래그　둘러보기　 ·　 P　쉬기',
    '왼쪽에서 밀어 걷기　 ·　 오른쪽에서 밀어 둘러보기',
  ],
  ride: [
    'W　가속　 ·　 A D　선회　 ·　 S　후진　 ·　 Shift　부스트　 ·　 Space　제동　 ·　 V　시점',
    '왼쪽에서 밀어 주행　 ·　 끝까지 밀어 부스트　 ·　 오른쪽에서 둘러보기',
  ],
}
const write = (element: HTMLElement, text: string) => {
  if (element.textContent !== text) element.textContent = text
}

/** Only surface the nearby interaction. When away, E or H brings back the bearing and range. */
export function dashboard(s: Journey, showHelp: () => void) {
  const b = s.bike
  const riding = driving(b)
  const changing = b.mode === 'mount' || b.mode === 'dismount'
  const range = separation(s)
  const near = range <= drive.reach
  const message = b.until > s.time ? b.message : ''
  const phase = message || b.mode
  if (action.dataset.mode !== b.mode) action.dataset.mode = b.mode
  if (ui.dataset.phase !== phase) {
    ui.dataset.phase = phase
    const tips = riding ? guide.ride : guide.foot
    write(keys, message || tips[0])
    write(touch, message || tips[1])
    if (message || b.mode === 'foot' || b.mode === 'ride') showHelp()
  }
  hint.hidden = changing || b.mode === 'approach'
  dial.hidden = !riding
  camera.hidden = !riding
  brake.hidden = !riding
  action.hidden = changing
  const caption =
    b.mode === 'approach'
      ? '탑승 취소'
      : b.mode === 'ride'
        ? '내리기'
        : b.mode === 'brake'
          ? '제동 취소'
          : near
            ? '바이크 탑승'
            : '바이크　' + Math.round(range) + ' m'
  write(label, caption)
  action.classList.toggle('far', !riding && !near)
  if (riding) {
    const km = Math.round(Math.abs(b.speed) * 3.6)
    write(speed, (b.speed < -0.15 ? 'R ' : '') + km)
    meter.style.transform = 'scaleX(' + Math.abs(b.speed) / drive.boost + ')'
    dial.classList.toggle('boost', b.boost)
    camera.setAttribute('aria-pressed', String(b.nearView))
  }
}
