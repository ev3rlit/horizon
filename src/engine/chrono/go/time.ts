import { Temporal } from "temporal-polyfill";
import { Duration, bounded, integer, NS_PER_SECOND } from "./duration.js";
import { UTC, Local, FixedZone, type Location } from "./location.js";
import { formatTime, parseLayout, RFC3339Nano } from "./layout.js";

const ZERO = -62135596800n * NS_PER_SECOND;
const platform = globalThis as typeof globalThis & {
  performance?: { now(): number };
};

export type Month = number;
export const January = 1,
  February = 2,
  March = 3,
  April = 4,
  May = 5,
  June = 6,
  July = 7,
  August = 8,
  September = 9,
  October = 10,
  November = 11,
  December = 12;
export type Weekday = number;
export const Sunday = 0,
  Monday = 1,
  Tuesday = 2,
  Wednesday = 3,
  Thursday = 4,
  Friday = 5,
  Saturday = 6;

function floorDiv(n: bigint, d: bigint): bigint {
  return n < 0n ? (n - d + 1n) / d : n / d;
}

export class Time {
  readonly #instant: Temporal.Instant;
  readonly #loc: Location;
  readonly #mono?: bigint;
  constructor();
  /** @internal */
  constructor(ns: bigint, location?: Location, monotonic?: bigint);
  constructor(ns: bigint = ZERO, location: Location = UTC, monotonic?: bigint) {
    this.#instant = Temporal.Instant.fromEpochNanoseconds(ns);
    this.#loc = location;
    this.#mono = monotonic;
  }
  #wall?: Temporal.ZonedDateTime;
  private wall() {
    if (this.#wall) return this.#wall;
    const offset = this.#loc.lookup(this.#instant).offset;
    return (this.#wall = this.#instant
      .add({ seconds: offset })
      .toZonedDateTimeISO("UTC"));
  }
  private difference(other: Time): bigint {
    return this.#mono !== undefined && other.#mono !== undefined
      ? this.#mono - other.#mono
      : this.UnixNano() - other.UnixNano();
  }
  Add(d: Duration): Time {
    const n = d.Nanoseconds();
    return new Time(
      this.UnixNano() + n,
      this.#loc,
      this.#mono === undefined ? undefined : this.#mono + n,
    );
  }
  Sub(other: Time): Duration {
    return new Duration(bounded(this.difference(other)));
  }
  AddDate(years: number, months: number, days: number): Time {
    const w = this.wall();
    return Date(
      w.year + years,
      w.month + months,
      w.day + days,
      w.hour,
      w.minute,
      w.second,
      this.Nanosecond(),
      this.#loc,
    );
  }
  Before(other: Time): boolean {
    return this.difference(other) < 0n;
  }
  After(other: Time): boolean {
    return this.difference(other) > 0n;
  }
  Equal(other: Time): boolean {
    return this.difference(other) === 0n;
  }
  Compare(other: Time): number {
    const d = this.difference(other);
    return d < 0n ? -1 : d > 0n ? 1 : 0;
  }
  UnixNano(): bigint {
    return this.#instant.epochNanoseconds;
  }
  UnixMicro(): bigint {
    return floorDiv(this.UnixNano(), 1000n);
  }
  UnixMilli(): bigint {
    return floorDiv(this.UnixNano(), 1_000_000n);
  }
  Unix(): bigint {
    return floorDiv(this.UnixNano(), NS_PER_SECOND);
  }
  UTC(): Time {
    return this.In(UTC);
  }
  Local(): Time {
    return this.In(Local);
  }
  In(loc: Location): Time {
    return new Time(this.UnixNano(), loc);
  }
  Location(): Location {
    return this.#loc;
  }
  Zone(): [string, number] {
    const z = this.#loc.lookup(this.#instant);
    return [z.name, z.offset];
  }
  ZoneBounds(): [Time, Time] {
    const { start, end } = this.#loc.lookup(this.#instant);
    return [
      new Time(start ?? ZERO, this.#loc),
      new Time(end ?? ZERO, this.#loc),
    ];
  }
  IsDST(): boolean {
    return this.#loc.lookup(this.#instant).dst;
  }
  IsZero(): boolean {
    return this.UnixNano() === ZERO;
  }
  Year(): number {
    return this.wall().year;
  }
  Month(): Month {
    return this.wall().month;
  }
  Day(): number {
    return this.wall().day;
  }
  Hour(): number {
    return this.wall().hour;
  }
  Minute(): number {
    return this.wall().minute;
  }
  Second(): number {
    return this.wall().second;
  }
  Nanosecond(): number {
    return Number(this.UnixNano() - this.Unix() * NS_PER_SECOND);
  }
  Date(): [number, Month, number] {
    const w = this.wall();
    return [w.year, w.month, w.day];
  }
  Clock(): [number, number, number] {
    const w = this.wall();
    return [w.hour, w.minute, w.second];
  }
  Weekday(): Weekday {
    return this.wall().dayOfWeek % 7;
  }
  YearDay(): number {
    return this.wall().dayOfYear;
  }
  ISOWeek(): [number, number] {
    const w = this.wall();
    if (w.yearOfWeek === undefined || w.weekOfYear === undefined)
      throw new RangeError("ISO week unavailable");
    return [w.yearOfWeek, w.weekOfYear];
  }
  private rounded(d: Duration, round: boolean): Time {
    const unit = d.Nanoseconds();
    if (unit <= 0n) return this.In(this.#loc);
    const sinceZero = this.UnixNano() - ZERO;
    return new Time(
      ZERO + floorDiv(sinceZero + (round ? unit / 2n : 0n), unit) * unit,
      this.#loc,
    );
  }
  Round(d: Duration): Time {
    return this.rounded(d, true);
  }
  Truncate(d: Duration): Time {
    return this.rounded(d, false);
  }
  Format(layout: string): string {
    return formatTime(layout, this);
  }
  String(): string {
    return this.Format("2006-01-02 15:04:05.999999999 -0700 MST");
  }
  toString(): string {
    return this.String();
  }
  AppendFormat(prefix: Uint8Array, layout: string): Uint8Array {
    return appendBytes(prefix, encode(this.Format(layout)));
  }
  GoString(): string {
    const [y, m, d] = this.Date(),
      [h, min, sec] = this.Clock();
    const month =
      "January February March April May June July August September October November December".split(
        " ",
      )[m - 1];
    const loc =
      this.#loc === UTC
        ? "time.UTC"
        : this.#loc === Local
          ? "time.Local"
          : "time.Location(" + JSON.stringify(this.#loc.String()) + ")";
    return (
      "time.Date(" +
      [y, "time." + month, d, h, min, sec, this.Nanosecond(), loc].join(", ") +
      ")"
    );
  }
  MarshalText(): Uint8Array {
    return encode(this.toJSON());
  }
  AppendText(prefix: Uint8Array): Uint8Array {
    return appendBytes(prefix, this.MarshalText());
  }
  MarshalJSON(): Uint8Array {
    return encode(JSON.stringify(this.toJSON()));
  }
  static UnmarshalText(data: Uint8Array): Time {
    return Parse(RFC3339Nano, decode(data));
  }
  static UnmarshalJSON(data: Uint8Array): Time {
    const value: unknown = JSON.parse(decode(data));
    if (value === null) return new Time();
    if (typeof value !== "string")
      throw new RangeError("Expected an RFC3339 string");
    return Parse(RFC3339Nano, value);
  }
  MarshalBinary(): Uint8Array {
    const offset = this.#loc === UTC ? 0 : this.Zone()[1];
    const minutes = this.#loc === UTC ? -1 : Math.trunc(offset / 60);
    if (
      minutes < -32768 ||
      minutes > 32767 ||
      (minutes === -1 && this.#loc !== UTC)
    )
      throw new RangeError("Offset outside Go binary time range");
    const tail = offset % 60;
    const data = new Uint8Array(tail === 0 ? 15 : 16),
      view = new DataView(data.buffer);
    data[0] = tail === 0 ? 1 : 2;
    view.setBigInt64(1, this.Unix() - ZERO / NS_PER_SECOND);
    view.setUint32(9, this.Nanosecond());
    view.setInt16(13, minutes);
    if (tail) view.setInt8(15, tail);
    return data;
  }
  AppendBinary(prefix: Uint8Array): Uint8Array {
    return appendBytes(prefix, this.MarshalBinary());
  }
  static UnmarshalBinary(data: Uint8Array): Time {
    if (!(
      (data[0] === 1 && data.length === 15) ||
      (data[0] === 2 && data.length === 16)
    ))
      throw new RangeError("Invalid binary time");
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const nano = view.getUint32(9);
    if (nano >= 1e9) throw new RangeError("Invalid nanoseconds");
    const ns = ZERO + view.getBigInt64(1) * NS_PER_SECOND + BigInt(nano);
    const minutes = view.getInt16(13);
    const offset = minutes * 60 + (data[0] === 2 ? view.getInt8(15) : 0);
    if (minutes === -1) return new Time(ns, UTC);
    const local = new Time(ns, Local);
    return local.Zone()[1] === offset
      ? local
      : new Time(ns, FixedZone("", offset));
  }
  GobEncode(): Uint8Array {
    return this.MarshalBinary();
  }
  static GobDecode(data: Uint8Array): Time {
    return Time.UnmarshalBinary(data);
  }
  toJSON(): string {
    if (
      this.Year() < 0 ||
      this.Year() > 9999 ||
      Math.abs(this.Zone()[1]) >= 86400
    )
      throw new RangeError("Time outside RFC3339 range");
    return this.Format(RFC3339Nano);
  }
}

export function Parse(layout: string, value: string): Time {
  return new Time(...parseLayout(layout, value, UTC, Local));
}
export function ParseInLocation(
  layout: string,
  value: string,
  loc: Location,
): Time {
  return new Time(...parseLayout(layout, value, loc, loc));
}

export function Date(
  year: number,
  month: Month,
  day: number,
  hour: number,
  min: number,
  sec: number,
  nsec: number,
  loc: Location,
): Time {
  for (const n of [year, month, day, hour, min, sec, nsec]) integer(n);
  const y = year + Math.floor((month - 1) / 12);
  const m = ((((month - 1) % 12) + 12) % 12) + 1;
  const local = Temporal.PlainDateTime.from({ year: y, month: m, day: 1 }).add({
    days: day - 1,
    hours: hour,
    minutes: min,
    seconds: sec,
    nanoseconds: nsec,
  });
  return new Time(loc.resolve(local).epochNanoseconds, loc);
}
export function Now(): Time {
  const mono = platform.performance?.now();
  return new Time(
    Temporal.Now.instant().epochNanoseconds,
    Local,
    mono === undefined ? undefined : BigInt(Math.round(mono * 1e6)),
  );
}
export function Since(t: Time): Duration {
  return Now().Sub(t);
}
export function Until(t: Time): Duration {
  return t.Sub(Now());
}
export function Unix(sec: bigint | number, nsec: bigint | number): Time {
  return new Time(integer(sec) * NS_PER_SECOND + integer(nsec), Local);
}
export function UnixMilli(ms: bigint | number): Time {
  return new Time(integer(ms) * 1_000_000n, Local);
}
export function UnixMicro(us: bigint | number): Time {
  return new Time(integer(us) * 1000n, Local);
}

const codecs = globalThis as typeof globalThis & {
  TextEncoder: new () => { encode(text: string): Uint8Array };
  TextDecoder: new () => { decode(input: Uint8Array): string };
};
function encode(text: string): Uint8Array {
  return new codecs.TextEncoder().encode(text);
}
function decode(bytes: Uint8Array): string {
  return new codecs.TextDecoder().decode(bytes);
}
function appendBytes(prefix: Uint8Array, suffix: Uint8Array): Uint8Array {
  const out = new Uint8Array(prefix.length + suffix.length);
  out.set(prefix);
  out.set(suffix, prefix.length);
  return out;
}
