import assert from "node:assert/strict";
import { test } from "node:test";
import * as time from "everlight-engine/time";

test("calendar arithmetic follows local dates across DST; elapsed arithmetic follows instants", () => {
  const ny = time.LoadLocation("America/New_York");
  const start = time.Date(2025, time.March, 8, 12, 0, 0, 0, ny);
  const tomorrow = start.AddDate(0, 0, 1);
  assert.equal(tomorrow.Sub(start).Hours(), 23);
  assert.equal(start.Add(time.Hour.Mul(24)).Hour(), 13);
  const [begin, end] = tomorrow.ZoneBounds();
  assert.equal(begin.UTC().Format(time.RFC3339), "2025-03-09T07:00:00Z");
  assert.equal(end.UTC().Format(time.RFC3339), "2025-11-02T06:00:00Z");
  assert.equal(tomorrow.IsDST(), true);
  assert.ok(start.Before(tomorrow));
  assert.equal(time.Until(time.Now().Add(time.Hour)).Hours() > 0.99, true);
});

test("Unix conversions floor negative fractions; round and truncate use the year-one origin", () => {
  const instant = time.Unix(0, -1);
  assert.deepEqual(
    [
      instant.Unix(),
      instant.UnixMilli(),
      instant.UnixMicro(),
      instant.UnixNano(),
    ],
    [-1n, -1n, -1n, -1n],
  );
  assert.ok(time.UnixMicro(-1000).Equal(time.UnixMilli(-1)));
  assert.ok(instant.Round(time.Second).Equal(time.Unix(0, 0)));
  assert.ok(instant.Truncate(time.Second).Equal(time.Unix(-1, 0)));
  assert.ok(new time.Time().IsZero());
  assert.ok(
    time
      .Date(2026, 0, 32, 0, 0, 0, 0, time.UTC)
      .Equal(time.Parse(time.DateOnly, "2026-01-01")),
  );
});

test("wire encodings preserve nanoseconds and the local offset", () => {
  const instant = time.Parse(
    time.RFC3339,
    "2026-03-01T12:34:56.000000001+09:00",
  );
  const stamp = instant.Format(time.RFC3339Nano);
  const json = instant.MarshalJSON();
  assert.equal(JSON.stringify(instant), JSON.stringify(stamp));
  for (const decoded of [
    time.Time.UnmarshalJSON(json),
    time.Time.UnmarshalText(instant.MarshalText()),
    time.Time.GobDecode(instant.GobEncode()),
  ]) {
    assert.equal(decoded.Format(time.RFC3339Nano), stamp);
  }
  assert.throws(
    () => time.Time.UnmarshalBinary(new Uint8Array([1])),
    RangeError,
  );
  assert.throws(
    () => time.LoadLocationFromTZData("bad", new Uint8Array(44)),
    RangeError,
  );
  assert.throws(
    () => time.Parse(time.RFC3339, "2026-03-01T00:00:00"),
    time.ParseError,
  );
});
