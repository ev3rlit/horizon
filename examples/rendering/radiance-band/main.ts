import { openBand } from './viewer'

const root = document.getElementById('room')!
openBand(root).then(
  (dispose) => window.addEventListener('pagehide', dispose, { once: true }),
  (error) => {
    root.textContent = String(error)
  },
)
