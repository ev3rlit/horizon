// Reject incompatible launch options before any simulation or WebGL resources are created.
const config = new URL(location.href).searchParams
if (
  config.has('policy') &&
  (config.has('workers') || config.getAll('policy').length !== 1 || config.get('policy') !== 'auto')
) {
  document.body.dataset.execution = 'invalid'
  const notice = document.getElementById('busy')!
  notice.setAttribute('role', 'alert')
  notice.textContent = config.has('workers')
    ? '실행 설정 오류 · policy와 workers를 함께 지정할 수 없습니다. 한 가지 설정만 선택하세요.'
    : '실행 설정 오류 · 자동 배분에는 policy=auto를 한 번만 지정하세요.'
  notice.hidden = false
} else {
  await import('./main')
}
export {}
