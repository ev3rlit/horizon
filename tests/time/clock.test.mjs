import assert from "node:assert/strict";
import { test } from "node:test";
import * as time from "everlight-engine/time";

const start = time.Parse(time.RFC3339, "2026-02-28T23:59:59.999999999Z");
const ns = (nanoseconds) => new time.Duration(nanoseconds);

test("time.Now returns a time.Time through the package entry point", () => {
  assert.ok(time.Now() instanceof time.Time);
});

test("instants and signed durations compose across midnight at nanosecond precision", () => {
  const later = start.Add(ns(1));
  assert.equal(later.Format(time.RFC3339Nano), "2026-03-01T00:00:00Z");
  assert.ok(later.Add(ns(-1)).Equal(start));
  assert.equal(later.Sub(start).String(), "1ns");
  assert.equal(start.Sub(later).Nanoseconds(), -1n);
  assert.equal(start.Compare(later), -1);
  assert.equal(
    time.ParseDuration("1m").Nanoseconds(),
    time.Second.Mul(60).Nanoseconds(),
  );
});

test("clocks keep independent time and preserve fractional nanoseconds across scale changes", () => {
  const a = new time.ScaledClock(start),
    b = new time.ScaledClock(start);
  a.SetScale(0.1);
  a.Advance(ns(5));
  assert.ok(a.clock.Now().Equal(start));
  a.SetScale(0.5);
  assert.equal(a.Advance(ns(1)).Nanoseconds(), 1n);
  assert.ok(a.clock.Now().Equal(start.Add(ns(1))));
  assert.ok(b.clock.Now().Equal(start));
  a.SetScale(48);
  assert.equal(a.Advance(time.ParseDuration("1m15s")).Hours(), 1);
});

test("large intervals keep their final nanosecond", () => {
  const clock = new time.ScaledClock(start);
  const duration = time.Hour.Mul(24000).Add(ns(1));
  clock.Advance(duration);
  assert.ok(clock.clock.Now().Equal(start.Add(duration)));
});

test("invalid input and instant overflow preserve state", () => {
  const last = time.Unix(8640000000000n, 0);
  const clock = new time.ScaledClock(last);
  for (const scale of [0, -1, NaN, Infinity])
    assert.throws(() => clock.SetScale(scale), RangeError);
  for (const delta of [ns(-1), ns(1)])
    assert.throws(() => clock.Advance(delta), RangeError);
  assert.ok(clock.clock.Now().Equal(last));
  assert.throws(() => clock.Advance(1));
});
