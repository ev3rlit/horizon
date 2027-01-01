import { openSeoul } from './viewer'
openSeoul(document.getElementById('root')!)
  .then((close) => {
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) close()
    })
  })
  .catch((error) => console.error(error))
