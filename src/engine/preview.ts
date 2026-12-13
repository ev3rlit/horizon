// Local, opt-in preview policy. The measured interval is the wall time
// between interactive submissions, including display pacing. It is not a
// GPU timestamp. No timing history is allowed into a document or capture.
export class PreviewResolution {
  private source = 1
  private current = 1
  private last: number | undefined
  private over = 0
  private under = 0
  private skip = 0
  private delay = 45
  private raisedAt = -Infinity
  get reduced() {
    return this.current < this.source
  }
  get sampling() {
    return this.last !== undefined
  }
  get scale() {
    return this.current
  }

  reset(request: number) {
    this.current = this.source = request
    this.last = undefined
    this.over = this.under = this.skip = 0
    this.delay = 45
    this.raisedAt = -Infinity
    return request
  }
  sample(request: number, now: number) {
    if (request !== this.source || this.last === undefined || now < this.last) {
      this.reset(request)
      this.last = now
      return request
    }
    const ms = now - this.last
    this.last = now
    if (!ms || this.skip > 0) {
      if (ms) this.skip--
      return this.current
    }
    // Tolerate two refresh periods on a 60 Hz display. A single expensive
    // shadow update, seek or OS interruption cannot lower the resolution.
    if (ms > 38) {
      this.over++
      this.under = 0
    } else {
      this.over = 0
      this.under = ms < 21 ? this.under + 1 : 0
    }
    let next = this.current
    if (this.over >= 5) {
      if (next > 1) next = 1
      else if (next > 0.75) next = 0.75
      else if (next > 0.5) next = 0.5
      if (now - this.raisedAt < 2000) this.delay = 240
    } else if (this.under >= this.delay && this.reduced) {
      next = Math.min(request, next < 0.75 ? 0.75 : next < 1 ? 1 : request)
      this.raisedAt = now
    }
    if (next !== this.current) {
      this.over = this.under = 0
      // Let buffers turn over before judging a new setting.
      this.skip = 3
      this.current = next
    }
    return this.current
  }
}
