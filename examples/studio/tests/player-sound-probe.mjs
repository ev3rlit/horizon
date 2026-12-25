// This helper runs only on the disposable test page. Collect the Player's
// own mix before the output device, with no microphone, speakers, system
// capture or volume changes. The real M key still owns graph creation.
export async function attachAudioProbe(page) {
  await page.evaluate(() => {
    const contexts = []
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (...args) {
      if (!(args[0] instanceof AudioDestinationNode)) return connect.apply(this, args)
      const ctx = this.context
      const sink = ctx.createMediaStreamDestination()
      const meter = ctx.createAnalyser()
      meter.fftSize = 4096
      connect.call(this, meter)
      meter.connect(sink)
      contexts.push({ ctx, meter, sink })
      return args[0]
    }
    const sources = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.loop && this.buffer)
        sources.push({
          context: this.context,
          seconds: this.buffer.duration,
          channels: this.buffer.numberOfChannels,
        })
      return start.apply(this, args)
    }
    window.fieldTrack = () => contexts.at(-1).sink.stream.getAudioTracks()[0]
    window.fieldInfo = () =>
      contexts.map(({ ctx, meter }) => {
        const a = new Float32Array(meter.fftSize)
        meter.getFloatTimeDomainData(a)
        return {
          state: ctx.state,
          rate: ctx.sampleRate,
          loops: sources
            .filter((s) => s.context === ctx)
            .map(({ seconds, channels }) => ({ seconds, channels })),
          rms: Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length),
        }
      })
  })
}

export async function enableAmbience(page, river) {
  await page.keyboard.press('m')
  await page
    .locator('#notice')
    .filter({ hasText: river ? '바람과 물소리' : '바람 소리' })
    .waitFor({ timeout: 12000 })
  await page.waitForFunction(() => window.fieldInfo().at(-1)?.rms > 0.0008, undefined, { timeout: 6000 })
  return page.evaluate(() => window.fieldInfo())
}
