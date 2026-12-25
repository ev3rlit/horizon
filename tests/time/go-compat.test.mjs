import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import tzdb from "../../packages/engine/src/chrono/go/zoneinfo.json" with { type: "json" };
import * as time from "everlight-engine/time";

const durations = [
  "0",
  "1m30s",
  "-1h2m3.004005006s",
  ".5us",
  "1.s",
  "2μs",
  "0.0000000001s",
  "9223372036854775807ns",
  "-9223372036854775808ns",
  "9223372036854775808ns",
  "1d",
  "",
  "1.01h30.2m",
];
const parses = [
  [time.RFC3339, "2026-01-03T08:09:10.123456789+09:00", "Asia/Seoul"],
  [time.RFC3339, "2026-02-29T08:09:10Z", "UTC"],
  [time.RFC3339, "2016-12-31T23:59:60Z", "UTC"],
  [time.RFC3339Nano, "2024-02-29T00:00:00.123450000Z", "UTC"],
  [time.RFC1123, "Sun, 09 Mar 2025 01:30:00 EST", "America/New_York"],
  [time.DateTime, "2025-03-09 02:30:00", "America/New_York"],
  [time.DateTime, "2025-10-26 02:30:00", "Europe/Berlin"],
  ["06/002 3:04PM", "69/032 1:05PM", "UTC"],
  [time.Kitchen, "12:03AM", "UTC"],
  ["Jan _2, 2006", "Feb 29, 2024", "UTC"],
  ["2006-01-02", "2026-01-32", "UTC"],
  ["15:04:05,000 -07:00:00", "23:59:58,999 +01:02:03", "UTC"],
].map(([layout, value, zone]) => ({ layout, value, zone }));
const times = [
  ["1969-12-31T23:59:59.999999999Z", "UTC"],
  ["2024-02-29T15:00:00Z", "Asia/Seoul"],
  ["2025-03-09T07:00:00Z", "America/New_York"],
  ["2025-11-02T06:00:00Z", "America/New_York"],
  ["2025-08-31T15:04:05Z", "Asia/Kathmandu"],
  ["2050-12-01T08:03:04Z", "Australia/Sydney"],
  ["2050-07-01T08:03:04Z", "Europe/Dublin"],
].map(([value, zone]) => ({ value, zone }));
const layouts = [
  time.Layout,
  time.ANSIC,
  time.UnixDate,
  time.RubyDate,
  time.RFC822,
  time.RFC822Z,
  time.RFC850,
  time.RFC1123,
  time.RFC1123Z,
  time.RFC3339,
  time.RFC3339Nano,
  time.Kitchen,
  time.Stamp,
  time.StampMilli,
  time.StampMicro,
  time.StampNano,
  time.DateTime,
  time.DateOnly,
  time.TimeOnly,
  "Monday __2 002 3:4:5pm -070000 Z07:00:00",
];
const go = spawnSync("go", ["version"], { encoding: "utf8" });
test(
  "duration, parsing, formatting, zone transitions and binary encoding agree with Go",
  { skip: go.error?.code === "ENOENT" && "Go toolchain unavailable" },
  () => {
    const reference = spawnSync(
      "go",
      ["run", fileURLToPath(new URL("./reference.go", import.meta.url))],
      {
        input: JSON.stringify({
          durations,
          parses,
          times,
          layouts,
          zones: Object.fromEntries(
            [...times, ...parses].map(({ zone }) => [
              zone,
              tzdb.data[tzdb.zones[zone]],
            ]),
          ),
        }),
        encoding: "utf8",
      },
    );
    assert.equal(
      reference.status,
      0,
      reference.stderr || reference.error?.message,
    );
    const expected = JSON.parse(reference.stdout);
    const actual = [];
    for (const v of durations) {
      try {
        const d = time.ParseDuration(v);
        actual.push([
          d.String(),
          String(d.Nanoseconds()),
          d.Abs().String(),
          d.Round(time.Millisecond.Mul(10)).String(),
          d.Truncate(time.Microsecond).String(),
        ]);
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        actual.push(["error"]);
      }
    }
    for (const { layout, value, zone } of parses) {
      try {
        const t = time.ParseInLocation(layout, value, time.LoadLocation(zone));
        actual.push([t.Format(time.RFC3339Nano), t.Format("MST")]);
      } catch (e) {
        if (!(e instanceof time.ParseError)) throw e;
        actual.push(["error"]);
      }
    }
    for (const { value, zone } of times) {
      const t = time.Parse(time.RFC3339Nano, value).In(time.LoadLocation(zone));
      const bytes = t.MarshalBinary();
      assert.ok(time.Time.UnmarshalBinary(bytes).Equal(t));
      actual.push([
        String(t.Unix()),
        String(t.UnixMilli()),
        String(t.UnixMicro()),
        String(t.IsDST()),
        t.ISOWeek().join(" "),
        Buffer.from(bytes).toString("hex"),
        t.AddDate(0, 1, 0).Format(time.RFC3339Nano),
        ...layouts.map((l) => t.Format(l)),
      ]);
    }
    assert.deepEqual(actual, expected);
  },
);
