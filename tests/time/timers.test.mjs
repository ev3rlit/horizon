import assert from "node:assert/strict";
import { test } from "node:test";
import * as time from "everlight-engine/time";

test("stopped one-shot timer can be reset and retains a waiting receiver", async () => {
  const timer = time.NewTimer(time.Hour);
  const first = timer.C;
  try {
    assert.equal(timer.Stop(), true);
    assert.equal(timer.Stop(), false);
    assert.equal(timer.Reset(time.Millisecond), false);
    assert.ok((await first) instanceof time.Time);
    assert.equal(timer.Reset(time.Millisecond), false);
    assert.notEqual(timer.C, first);
    assert.ok((await timer.C) instanceof time.Time);
  } finally {
    timer.Stop();
  }
});

test("Sleep, After and AfterFunc use real time", async () => {
  const start = time.Now();
  await time.Sleep(time.Millisecond);
  assert.ok(time.Since(start).Nanoseconds() >= time.Millisecond.Nanoseconds());
  assert.ok((await time.After(time.Millisecond)).After(start));
  const fired = new Promise((resolve) => {
    const timer = time.AfterFunc(time.Hour, resolve);
    assert.equal(timer.C, undefined);
    assert.equal(timer.Reset(time.Millisecond), true);
  });
  await fired;
});

test("ticker stop/reset, async iteration and nonpositive periods", async () => {
  assert.equal(time.Tick(new time.Duration()), undefined);
  assert.throws(() => time.NewTicker(new time.Duration()), RangeError);
  const ticker = time.NewTicker(time.Hour);
  try {
    const next = ticker.C.next();
    ticker.Stop();
    ticker.Reset(time.Millisecond);
    assert.ok((await next).value instanceof time.Time);
    for await (const tick of ticker.C) {
      assert.ok(tick instanceof time.Time);
      break;
    }
  } finally {
    ticker.Stop();
  }
});

test("a 48x clock preserves locations and durations across a UTC day boundary", () => {
  const start = time
    .Parse(time.RFC3339, "2026-03-01T23:59:30Z")
    .In(time.LoadLocation("Asia/Seoul"));
  const clock = new time.ScaledClock(start);
  clock.SetScale(48);
  clock.Advance(time.Second);
  assert.equal(clock.Now().Sub(start).String(), "48s");
  assert.equal(clock.Now().Format(time.RFC3339), "2026-03-02T09:00:18+09:00");
});

test("manual world waits follow scale changes and return their exact deadlines", async () => {
  const start = time.Parse(time.RFC3339, "2026-03-01T00:00:00Z");
  const world = new time.ScaledClock(start);
  const five = time.Second.Mul(5);
  const order = [];
  const later = world.Sleep(five).then(() => order.push("sleep"));
  const same = world.clock.After(five).then((at) => {
    order.push("after");
    return at;
  });
  const early = world.After(time.Second);
  world.SetScale(2);
  world.Advance(time.Second);
  assert.ok((await early).Equal(start.Add(time.Second)));
  assert.deepEqual(order, []);
  world.SetScale(4);
  world.Advance(time.Second);
  assert.ok((await same).Equal(start.Add(five)));
  await later;
  assert.ok(world.Now().Equal(start.Add(time.Second.Mul(6))));
  assert.deepEqual(order.sort(), ["after", "sleep"]);
  assert.ok((await world.After(new time.Duration())).Equal(world.Now()));
});

test("a ticker follows its scaled clock, changes rate mid-period and skips overdue intervals", async () => {
  const start = time.Unix(0, 0);
  const clock = new time.ScaledClock(start);
  const ticker = clock.NewTicker(time.Second.Mul(5));
  const received = [];
  const next = () =>
    ticker.C.next().then(({ value }) =>
      received.push(value.Sub(start).Seconds()),
    );
  const first = next();
  clock.SetScale(2);
  clock.Advance(time.Second); // clock 2
  clock.SetScale(3);
  clock.Advance(time.Millisecond.Mul(999)); // clock 4.997
  await Promise.resolve();
  assert.deepEqual(received, []);
  clock.Advance(time.Millisecond);
  await first;
  assert.deepEqual(received, [5]);
  clock.Advance(time.Second.Mul(6)); // clock 23, one buffered tick from 10
  await next();
  const following = next();
  await Promise.resolve();
  assert.deepEqual(received, [5, 10]);
  clock.Advance(time.Second); // clock 26, next deadline is 25
  await following;
  assert.deepEqual(received, [5, 10, 25]);
  ticker.Stop();
});

test("Tick and NewTicker share interval validation, stopping and reset behavior", async () => {
  const start = time.Unix(0, 0);
  const clock = new time.ScaledClock(start);
  const zero = new time.Duration();
  assert.equal(clock.clock.Tick(zero), undefined);
  assert.throws(() => clock.NewTicker(zero), RangeError);
  const ticks = clock.Tick(time.Second);
  const ticker = clock.clock.NewTicker(time.Second);
  const pending = ticker.C.next();
  ticker.Stop();
  clock.Advance(time.Second.Mul(3));
  assert.ok((await ticks.next()).value.Equal(start.Add(time.Second)));
  await ticks.return();
  assert.ok((await ticks.next()).done);
  ticker.Reset(time.Second.Mul(2));
  clock.Advance(time.Second.Mul(2));
  assert.ok((await pending).value.Equal(start.Add(time.Second.Mul(5))));
  ticker.Stop();
});

test("scaled one-shot timers keep their receiver through stop and reset on their own clock", async () => {
  const start = time.Unix(0, 0);
  const clock = new time.ScaledClock(start);
  const other = new time.ScaledClock(start);
  const timer = clock.NewTimer(time.Second);
  const first = timer.C;
  const calls = [];
  const alarm = clock.clock.AfterFunc(time.Second, () => calls.push("alarm"));
  assert.equal(alarm.C, undefined);
  assert.equal(timer.Reset(time.Second.Mul(2)), true);
  assert.equal(alarm.Stop(), true);
  other.Advance(time.Hour);
  clock.Advance(time.Second);
  assert.equal(timer.Stop(), true);
  clock.Advance(time.Hour);
  assert.equal(timer.Reset(time.Second), false);
  assert.equal(alarm.Reset(time.Second), false);
  assert.equal(timer.C, first);
  const target = clock.Now().Add(time.Second);
  clock.SetScale(4);
  clock.Advance(time.Second);
  assert.ok((await first).Equal(target));
  assert.deepEqual(calls, ["alarm"]);
  assert.equal(alarm.Stop(), false);
  assert.equal(timer.Reset(time.Second), false);
  assert.notEqual(timer.C, first);
  clock.Advance(time.Second);
  assert.ok((await timer.C).Equal(target.Add(time.Second.Mul(4))));
  assert.deepEqual(calls, ["alarm"]);
});

test("nonpositive scaled timers run asynchronously without a frame and can be cancelled", async () => {
  const clock = new time.ScaledClock(time.Unix(0, 0));
  const calls = [];
  const stopped = clock.AfterFunc(new time.Duration(), () =>
    calls.push("stopped"),
  );
  assert.equal(stopped.Stop(), true);
  clock.AfterFunc(time.Second.Mul(-1), () => calls.push("due"));
  const timer = clock.clock.NewTimer(new time.Duration());
  assert.deepEqual(calls, []);
  assert.ok((await timer.C).Equal(clock.Now()));
  assert.deepEqual(calls, ["due"]);
});

test("Since and Until measure signed durations on the scaled clock and its read-only view", () => {
  const start = time.Unix(0, 0);
  const clock = new time.ScaledClock(start);
  const deadline = start.Add(time.Second);
  clock.SetScale(3);
  clock.Advance(time.Second);
  for (const view of [clock, clock.clock]) {
    assert.equal(view.Since(start).Seconds(), 3);
    assert.equal(view.Until(deadline).Seconds(), -2);
    assert.equal(view.Since(view.Now()).Nanoseconds(), 0n);
  }
});
