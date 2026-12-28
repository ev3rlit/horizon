// A decoded, crossfaded field loop. No audio context or download before the
// listener opts in. Changing view or walking never restarts the loop.
export function windBed(
  button: HTMLElement,
  state: { paused: boolean; wind: boolean; strength: number },
  signal: AbortSignal,
) {
  let context: AudioContext | undefined
  let volume: GainNode | undefined
  let enabled = false
  let previous = -1
  function sync() {
    if (!volume) return
    const audible = enabled && state.wind && !state.paused && !document.hidden
    const gain = audible ? Math.min(1, 0.7 * state.strength) : 0
    if (gain === previous) return
    previous = gain
    volume.gain.setTargetAtTime(gain, volume.context.currentTime, 0.09)
  }
  async function start() {
    const audio = (context = new AudioContext())
    await audio.resume()
    const response = await fetch(new URL('./meadow-wind.mp3', import.meta.url), { signal })
    if (!response.ok) throw Error('Wind audio: ' + response.status)
    const buffer = await audio.decodeAudioData(await response.arrayBuffer())
    if (signal.aborted) return
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.loop = true
    volume = audio.createGain()
    volume.gain.value = 0
    source.connect(volume).connect(audio.destination)
    source.start()
    sync()
  }
  button.ariaPressed = 'false'
  button.addEventListener(
    'click',
    async () => {
      enabled = !enabled
      button.ariaPressed = String(enabled)
      sync()
      try {
        if (enabled && !context) await start()
        else if (enabled && context?.state === 'suspended') await context.resume()
      } catch (error) {
        if (signal.aborted) return
        enabled = false
        button.ariaPressed = 'false'
        button.title = '바람 소리 로드 실패 · 다시 시도'
        console.warn(error)
        void context?.close()
        context = undefined
        volume = undefined
        previous = -1
      }
    },
    { signal },
  )
  document.addEventListener('visibilitychange', sync, { signal })
  signal.addEventListener(
    'abort',
    () => {
      void context?.close()
    },
    { once: true },
  )
  return sync
}
