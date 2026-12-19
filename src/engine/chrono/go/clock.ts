import { Duration } from "./duration.js";
import { RateAccumulator } from "./rate.js";
import type { Time } from "./time.js";
import { NewTimer, AfterFunc, Ticker, type Timer } from "./timers.js";

export interface ClockSource {
  readonly Now: () => Time;
}

export interface Clock extends ClockSource {
  Since(start: Time): Duration;
  Until(deadline: Time): Duration;
}

export function readClock(Now: () => Time): Clock {
  return Object.freeze({
    Now,
    Since: (start: Time) => Now().Sub(start),
    Until: (deadline: Time) => deadline.Sub(Now()),
  });
}

export interface WaitableClock extends Clock {
  After(delay: Duration): Promise<Time>;
  Sleep(delay: Duration): Promise<void>;
  NewTimer(delay: Duration): ReturnType<typeof NewTimer>;
  AfterFunc(delay: Duration, callback: () => void): Timer;
  NewTicker(interval: Duration): Ticker;
  Tick(interval: Duration): AsyncIterableIterator<Time> | undefined;
}

/** Deadlines belong to this clock, independent of its current rate. */
class ClockDeadlines {
  private readonly pending: {
    at: Time;
    resolve: (at: Time) => void;
    reject?: (error: Error) => void;
  }[] = [];
  private readonly finishListeners = new Set<() => void>();
  finished = false;
  readonly clock: WaitableClock;

  constructor(
    readonly Now: () => Time,
    readonly finishMessage = "Clock finished",
  ) {
    const after = (delay: Duration): Promise<Time> => {
      const current = Now();
      if (delay.Nanoseconds() <= 0n) return Promise.resolve(current);
      if (this.finished) return Promise.reject(new Error(this.finishMessage));
      const at = current.Add(delay);
      return new Promise((resolve, reject) => {
        this.schedule(at, resolve, reject);
      });
    };
    const newTicker = (interval: Duration) => new Ticker(interval, this);
    this.clock = Object.freeze({
      ...readClock(Now),
      After: after,
      Sleep: async (delay: Duration) => {
        await after(delay);
      },
      NewTimer: (delay: Duration) => NewTimer(delay, this),
      AfterFunc: (delay: Duration, callback: () => void) =>
        AfterFunc(delay, callback, this),
      NewTicker: newTicker,
      Tick: (interval: Duration) =>
        interval.Nanoseconds() <= 0n ? undefined : newTicker(interval).C,
    });
  }

  schedule(
    at: Time,
    resolve: (at: Time) => void,
    reject?: (error: Error) => void,
  ): () => void {
    if (this.finished) throw new Error("Clock finished");
    const entry = { at, resolve, reject };
    // Earliest deadline last, FIFO for ties.
    let i = this.pending.length;
    while (i > 0 && !this.pending[i - 1].at.After(at)) i--;
    this.pending.splice(i, 0, entry);
    if (!at.After(this.Now())) {
      // Already due, even when the clock is paused or no frame follows.
      void Promise.resolve().then(() => this.advance(this.Now()));
    }
    return () => {
      const index = this.pending.indexOf(entry);
      if (index >= 0) this.pending.splice(index, 1);
    };
  }

  onFinish(close: () => void): () => void {
    this.finishListeners.add(close);
    return () => this.finishListeners.delete(close);
  }

  advance(now: Time): void {
    let next = this.pending.at(-1);
    while (next && !next.at.After(now)) {
      this.pending.pop();
      next.resolve(next.at);
      next = this.pending.at(-1);
    }
  }

  finish(): void {
    this.finished = true;
    for (const wait of this.pending.splice(0))
      wait.reject?.(new Error(this.finishMessage));
    for (const close of this.finishListeners) close();
    this.finishListeners.clear();
  }
}

/** Drive deadlines from a host-owned time source. Call Advance after updating Now. */
export function NewClockDriver(Now: () => Time, finishMessage?: string) {
  const deadlines = new ClockDeadlines(Now, finishMessage);
  return {
    clock: deadlines.clock,
    Advance: () => deadlines.advance(Now()),
    Finish: () => deadlines.finish(),
  };
}

export class ScaledClock implements WaitableClock {
  private current: Time;
  private readonly rate = new RateAccumulator();
  constructor(start: Time) {
    this.current = start.Round(new Duration());
  }
  Now(): Time {
    return this.current;
  }
  private readonly deadlines = NewClockDriver(() => this.Now());
  readonly clock = this.deadlines.clock;
  readonly Since = this.clock.Since;
  readonly Until = this.clock.Until;
  readonly After = this.clock.After;
  readonly Sleep = this.clock.Sleep;
  readonly NewTimer = this.clock.NewTimer;
  readonly AfterFunc = this.clock.AfterFunc;
  readonly NewTicker = this.clock.NewTicker;
  readonly Tick = this.clock.Tick;
  SetScale(scale: number): void {
    this.rate.set(scale);
  }
  Advance(delta: Duration): Duration {
    const ns = delta.Nanoseconds();
    if (ns < 0n) throw new RangeError("Clock delta must be nonnegative");
    return this.rate.apply(ns, (amount) => {
      const elapsed = new Duration(amount);
      this.current = this.current.Add(elapsed);
      this.deadlines.Advance();
      return elapsed;
    });
  }
}
