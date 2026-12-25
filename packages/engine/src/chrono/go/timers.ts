import { Duration } from "./duration.js";
import { Now, type Time } from "./time.js";

const host = globalThis as typeof globalThis & {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  queueMicrotask(fn: () => void): void;
};

// JS hosts accept milliseconds and clamp long delays. Recheck a monotonic
// deadline after each wake so rounding or the host delay limit cannot fire early.
function schedule(target: Time, callback: () => void): () => void {
  let handle: unknown;
  function arm() {
    const ns = target.Sub(Now()).Nanoseconds();
    const ms = Number((ns + 999999n) / 1000000n);
    handle = host.setTimeout(
      () => {
        if (Now().Before(target)) arm();
        else callback();
      },
      Math.min(2147483647, Math.max(0, ms)),
    );
  }
  arm();
  return () => host.clearTimeout(handle);
}

/** @internal */
interface TimerSource {
  Now(): Time;
  schedule(at: Time, fire: () => void): () => void;
  readonly finished?: boolean;
  readonly finishMessage?: string;
  onFinish?(close: () => void): () => void;
}
const realTime: TimerSource = { Now, schedule };

export class Timer {
  private cancel?: () => void;
  private pending?: Promise<Time>;
  private receive?: (t: Time) => void;
  private unsubscribe?: () => void;
  private delivered?: Time;

  /** A one-shot Promise, or undefined for an AfterFunc timer. */
  get C(): Promise<Time> | undefined {
    if (this.callback) return undefined;
    if (!this.pending) {
      if (this.delivered) this.pending = Promise.resolve(this.delivered);
      else if (this.source.finished)
        this.pending = Promise.reject(new Error(this.source.finishMessage));
      else
        this.pending = new Promise((resolve, reject) => {
          this.receive = resolve;
          this.unsubscribe = this.source.onFinish?.(() => {
            this.receive = undefined;
            this.unsubscribe = undefined;
            reject(new Error(this.source.finishMessage));
          });
        });
    }
    return this.pending;
  }

  constructor(delay: Duration, callback?: () => void);
  /** @internal */
  constructor(
    delay: Duration,
    callback: (() => void) | undefined,
    source: TimerSource,
  );
  constructor(
    delay: Duration,
    private readonly callback?: () => void,
    private readonly source: TimerSource = realTime,
  ) {
    this.Reset(delay);
  }
  Stop(): boolean {
    if (!this.cancel) return false;
    this.cancel();
    this.cancel = undefined;
    return !this.source.finished;
  }
  Reset(delay: Duration): boolean {
    if (this.source.finished) throw new Error("Clock finished");
    const now = this.source.Now();
    const target =
      this.source !== realTime && delay.Nanoseconds() <= 0n
        ? now
        : now.Add(delay);
    const active = this.Stop();
    if (this.delivered) {
      this.pending = undefined;
      this.delivered = undefined;
    }
    this.cancel = this.source.schedule(target, () => {
      this.cancel = undefined;
      this.delivered = target;
      if (this.callback) {
        // Let the clock finish advancing before user code can re-enter it.
        if (this.source === realTime) this.callback();
        else host.queueMicrotask(this.callback);
      } else {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.receive?.(target);
        this.receive = undefined;
      }
    });
    return active;
  }
}
type ChannelTimer = Timer & { readonly C: Promise<Time> };
export function NewTimer(d: Duration): ChannelTimer;
/** @internal */
export function NewTimer(d: Duration, source: TimerSource): ChannelTimer;
export function NewTimer(
  d: Duration,
  source: TimerSource = realTime,
): ChannelTimer {
  return new Timer(d, undefined, source) as ChannelTimer;
}
export function AfterFunc(d: Duration, callback: () => void): Timer;
/** @internal */
export function AfterFunc(
  d: Duration,
  callback: () => void,
  source: TimerSource,
): Timer;
export function AfterFunc(
  d: Duration,
  callback: () => void,
  source: TimerSource = realTime,
): Timer {
  return new Timer(d, callback, source);
}
export function After(d: Duration): Promise<Time> {
  return NewTimer(d).C;
}
export async function Sleep(d: Duration): Promise<void> {
  if (d.Nanoseconds() > 0n) await After(d);
}

export class Ticker {
  private cancel?: () => void;
  private interval: Duration;
  private target: Time;
  private buffered?: Time;
  private readonly waiters: ((r: IteratorResult<Time>) => void)[] = [];
  private unsubscribe?: () => void;
  private returned = false;
  readonly C: AsyncIterableIterator<Time> = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: () => {
      if (this.buffered) {
        const value = this.buffered;
        this.buffered = undefined;
        return Promise.resolve({ value, done: false });
      }
      if (this.source.finished || this.returned)
        return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve) => {
        this.waiters.push(resolve);
        this.unsubscribe ??= this.source.onFinish?.(() => this.closeWaiters());
      });
    },
    return: async () => {
      this.Stop();
      this.returned = true;
      this.closeWaiters();
      return { value: undefined, done: true };
    },
  };
  constructor(d: Duration);
  /** @internal */
  constructor(d: Duration, source: TimerSource);
  constructor(
    d: Duration,
    private readonly source: TimerSource = realTime,
  ) {
    if (d.Nanoseconds() <= 0n)
      throw new RangeError("Ticker interval must be positive");
    this.interval = d;
    this.target = source.Now().Add(d);
    this.arm();
  }
  private closeWaiters() {
    for (const resolve of this.waiters.splice(0))
      resolve({ value: undefined, done: true });
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
  private arm() {
    this.cancel = this.source.schedule(this.target, () => {
      const tick = this.target,
        now = this.source.Now(),
        step = this.interval.Nanoseconds();
      const late = now.Sub(tick).Nanoseconds();
      const receive = this.waiters.shift();
      if (receive) receive({ value: tick, done: false });
      else this.buffered ??= tick;
      if (this.waiters.length === 0) {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
      }
      this.target = now.Add(
        new Duration(step - (late > 0n ? late % step : 0n)),
      );
      this.arm();
    });
  }
  Stop(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.buffered = undefined;
  }
  Reset(d: Duration): void {
    if (d.Nanoseconds() <= 0n)
      throw new RangeError("Ticker interval must be positive");
    if (this.source.finished) throw new Error("Clock finished");
    const target = this.source.Now().Add(d);
    this.Stop();
    this.returned = false;
    this.interval = d;
    this.target = target;
    this.arm();
  }
}
export function NewTicker(d: Duration): Ticker {
  return new Ticker(d);
}
export function Tick(d: Duration): AsyncIterableIterator<Time> | undefined {
  return d.Nanoseconds() <= 0n ? undefined : NewTicker(d).C;
}
