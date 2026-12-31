import { openCopperbend } from './viewer'
const root = document.querySelector<HTMLElement>('#viewer')!
openCopperbend(root)
  .then((dispose) => {
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) dispose()
    })
  })
  .catch((error) => {
    document.body.dataset.error = String(error)
    console.error(error)
    const message = document.createElement('p')
    message.style.cssText = 'font:16px system-ui;color:white;max-width:70ch'
    message.textContent = String(error)
    root.replaceChildren(message)
  })
