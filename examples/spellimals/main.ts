import { bootDemo } from './demo'
import { bootRpg } from './screens/host'

const edition =
  import.meta.env.DEV && new URLSearchParams(location.search).get('edition') === 'rpg'
    ? 'rpg'
    : document.documentElement.dataset.edition
const boot = edition === 'rpg' ? bootRpg : bootDemo
boot().catch((error) => {
  const loading = document.getElementById('loading')!
  loading.hidden = false
  console.error(error)
  loading.lastElementChild!.textContent =
    '3D 전장을 열 수 없습니다. WebGL 2를 지원하는 브라우저에서 다시 열어 주세요.'
})
