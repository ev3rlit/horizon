import { Temporal } from "temporal-polyfill";

import tzdb from "./zoneinfo.json" with { type: "json" };

interface ZoneInfo {
  name: string;
  offset: number;
  dst: boolean;
  start?: bigint;
  end?: bigint;
}
const billion = 1_000_000_000n;

export class Location {
  private constructor(
    private readonly name: string,
    /** @internal */ readonly lookup: (instant: Temporal.Instant) => ZoneInfo,
    /** @internal */ readonly resolve: (
      local: Temporal.PlainDateTime,
    ) => Temporal.Instant,
    private readonly zones: readonly ZoneInfo[],
  ) {}
  /** @internal */
  static create(
    name: string,
    lookup: Location["lookup"],
    resolve: Location["resolve"],
    zones: readonly ZoneInfo[],
  ): Location {
    return new Location(name, lookup, resolve, zones);
  }
  /** @internal */
  offsetFor(name: string, wall: Temporal.Instant): number | undefined {
    const matches = this.zones.filter((zone) => zone.name === name);
    for (const zone of matches) {
      if (this.lookup(wall.subtract({ seconds: zone.offset })).name === name)
        return zone.offset;
    }
    return matches[0]?.offset;
  }
  String(): string {
    return this.name;
  }
  toString(): string {
    return this.name;
  }
}

export function FixedZone(name: string, offset: number): Location {
  if (!Number.isSafeInteger(offset))
    throw new RangeError("Invalid zone offset");
  const zone = { name, offset, dst: false };
  return Location.create(
    name,
    () => zone,
    (local) =>
      local.toZonedDateTime("UTC").toInstant().subtract({ seconds: offset }),
    [zone],
  );
}
export const UTC = FixedZone("UTC", 0);

const cache = new Map<string, Location>();
function fromDatabase(name: string, id: string): Location {
  if (!Object.hasOwn(tzdb.zones, id))
    throw new RangeError("Unknown time zone: " + id);
  const index = (tzdb.zones as Record<string, number>)[id];
  const raw = (
    globalThis as typeof globalThis & { atob(s: string): string }
  ).atob(tzdb.data[index]);
  return LoadLocationFromTZData(
    name,
    Uint8Array.from(raw, (c) => c.charCodeAt(0)),
  );
}
const localId = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const Local = Object.hasOwn(tzdb.zones, localId)
  ? fromDatabase("Local", localId)
  : FixedZone("Local", 0);
export function LoadLocation(name: string): Location {
  if (!name || name === "UTC") return UTC;
  if (name === "Local") return Local;
  let loc = cache.get(name);
  if (!loc) {
    loc = fromDatabase(name, name);
    cache.set(name, loc);
  }
  return loc;
}

type Transition = { at: bigint; zone: ZoneInfo };

function posixRule(text: string, year: number): Temporal.PlainDateTime {
  const [rule, clock = "2"] = text.split("/");
  let date = Temporal.PlainDate.from({ year, month: 1, day: 1 });
  if (rule.startsWith("M")) {
    const [month, week, weekday] = rule.slice(1).split(".").map(Number);
    if (month < 1 || month > 12 || week < 1 || week > 5 || weekday > 6)
      throw new RangeError("Invalid TZif transition");
    date = date.with({ month });
    let day = 1 + ((weekday - (date.dayOfWeek % 7) + 7) % 7) + (week - 1) * 7;
    if (day > date.daysInMonth) day -= 7;
    date = date.with({ day });
  } else {
    const julian = rule.startsWith("J");
    let day = Number(julian ? rule.slice(1) : rule);
    if (julian) day = day - 1 + Number(date.inLeapYear && day >= 60);
    date = date.add({ days: day });
  }
  return date.toPlainDateTime().add({ seconds: offsetSeconds(clock) });
}

function offsetSeconds(value: string): number {
  const [h, m = 0, s = 0] = value.replace(/^[+-]/, "").split(":").map(Number);
  return (value.startsWith("-") ? -1 : 1) * (h * 3600 + m * 60 + s);
}

function posixLookup(
  text: string,
): ((t: Temporal.Instant) => ZoneInfo) | undefined {
  if (!text) return;
  const token =
    /^(<[^>]+>|[a-zA-Z]{3,})([-+]?\d+(?::\d+(?::\d+)?)?)(?:(<[^>]+>|[a-zA-Z]{3,})([-+]?\d+(?::\d+(?::\d+)?)?)?(?:,([^,]+),([^,]+))?)?$/;
  const m = token.exec(text);
  if (!m) throw new RangeError("Invalid TZif footer");
  const std = {
    name: m[1].replace(/[<>]/g, ""),
    offset: -offsetSeconds(m[2]),
    dst: false,
  };
  if (!m[3]) return () => std;
  const dst = {
    name: m[3].replace(/[<>]/g, ""),
    offset: m[4] ? -offsetSeconds(m[4]) : std.offset + 3600,
    dst: true,
  };
  const transition = (rule: string, year: number, offset: number) =>
    posixRule(rule, year).toZonedDateTime("UTC").epochNanoseconds -
    BigInt(offset) * billion;
  return (instant) => {
    const year = instant
      .add({ seconds: std.offset })
      .toZonedDateTimeISO("UTC").year;
    const start = transition(m[5] ?? "M3.2.0", year, std.offset);
    const end = transition(m[6] ?? "M11.1.0", year, dst.offset);
    const ns = instant.epochNanoseconds;
    // The interval containing this instant may straddle New Year.
    const summer =
      start < end ? ns >= start && ns < end : ns >= start || ns < end;
    if (ns < start && ns < end) {
      const previous = year - 1;
      const prevStart = transition(m[5] ?? "M3.2.0", previous, std.offset);
      const prevEnd = transition(m[6] ?? "M11.1.0", previous, dst.offset);
      return {
        ...(summer ? dst : std),
        start: prevStart > prevEnd ? prevStart : prevEnd,
        end: start < end ? start : end,
      };
    }
    if (ns >= start && ns >= end) {
      const nextStart = transition(m[5] ?? "M3.2.0", year + 1, std.offset);
      const nextEnd = transition(m[6] ?? "M11.1.0", year + 1, dst.offset);
      return {
        ...(summer ? dst : std),
        start: start > end ? start : end,
        end: nextStart < nextEnd ? nextStart : nextEnd,
      };
    }
    return {
      ...(summer ? dst : std),
      start: start < end ? start : end,
      end: start > end ? start : end,
    };
  };
}

/** Read the TZif table supplied by the caller, independently of the host tzdb. */
export function LoadLocationFromTZData(
  name: string,
  bytes: Uint8Array,
): Location {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (p: number, n: number) =>
    Array.from(bytes.subarray(p, p + n), (b) => String.fromCharCode(b)).join(
      "",
    );
  function header(p: number) {
    if (ascii(p, 4) !== "TZif") throw new RangeError("Invalid TZif signature");
    const [ut, std, leap, count, types, chars] = Array.from(
      { length: 6 },
      (_, i) => view.getUint32(p + 20 + 4 * i),
    );
    return { ut, std, leap, count, types, chars };
  }
  let h = header(0),
    p = 44,
    width = 4;
  const size = () =>
    h.count * (width + 1) +
    h.types * 6 +
    h.chars +
    h.leap * (width + 4) +
    h.std +
    h.ut;
  const version = view.getUint8(4);
  if (version !== 0) {
    if (version < 50 || version > 52)
      throw new RangeError("Unsupported TZif version");
    p += size();
    h = header(p);
    p += 44;
    width = 8;
  }
  if (!h.types || h.types > 256 || p + size() > bytes.length)
    throw new RangeError("Truncated TZif table");
  const index = p + h.count * width,
    infos = index + h.count,
    names = infos + h.types * 6;
  const zones = Array.from({ length: h.types }, (_, i) => {
    const q = infos + i * 6,
      label = view.getUint8(q + 5);
    if (label >= h.chars) throw new RangeError("Invalid TZif abbreviation");
    return {
      offset: view.getInt32(q),
      dst: !!view.getUint8(q + 4),
      name: ascii(names + label, h.chars - label).split("\0")[0],
    };
  });
  const transitions: Transition[] = [];
  for (let i = 0; i < h.count; i++) {
    const zone = zones[view.getUint8(index + i)];
    const at =
      (width === 8
        ? view.getBigInt64(p + i * 8)
        : BigInt(view.getInt32(p + i * 4))) * billion;
    if (!zone || (i && at <= transitions[i - 1].at))
      throw new RangeError("Invalid TZif transition");
    transitions.push({ at, zone });
  }
  const future =
    width === 8
      ? posixLookup(ascii(p + size(), bytes.length - p - size()).trim())
      : undefined;
  let initial = zones[0];
  if (transitions.some((t) => t.zone === zones[0])) {
    const first = transitions[0].zone;
    const preceding = first.dst
      ? zones
          .slice(0, zones.indexOf(first))
          .reverse()
          .find((z) => !z.dst)
      : undefined;
    initial = preceding ?? zones.find((z) => !z.dst) ?? zones[0];
  }
  const lookup = (instant: Temporal.Instant) => {
    const ns = instant.epochNanoseconds;
    let lo = 0,
      hi = transitions.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (transitions[mid].at <= ns) lo = mid + 1;
      else hi = mid;
    }
    if (lo === transitions.length && future) {
      const zone = future(instant);
      const last = transitions[lo - 1]?.at;
      return last !== undefined &&
        (zone.start === undefined || zone.start < last)
        ? { ...zone, start: last }
        : zone;
    }
    return {
      ...(lo ? transitions[lo - 1].zone : initial),
      start: transitions[lo - 1]?.at,
      end: transitions[lo]?.at,
    };
  };
  return Location.create(
    name,
    lookup,
    (local) => {
      const wall = local.toZonedDateTime("UTC").toInstant();
      const first = lookup(wall).offset;
      const candidate = wall.subtract({ seconds: first });
      const actual = lookup(candidate).offset;
      return actual === first ? candidate : wall.subtract({ seconds: actual });
    },
    zones,
  );
}
