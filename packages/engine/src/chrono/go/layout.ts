import { Temporal } from "temporal-polyfill";
import type { Time } from "./time.js";
import { FixedZone, UTC, type Location } from "./location.js";

export const Layout = "01/02 03:04:05PM '06 -0700",
  ANSIC = "Mon Jan _2 15:04:05 2006",
  UnixDate = "Mon Jan _2 15:04:05 MST 2006",
  RubyDate = "Mon Jan 02 15:04:05 -0700 2006",
  RFC822 = "02 Jan 06 15:04 MST",
  RFC822Z = "02 Jan 06 15:04 -0700",
  RFC850 = "Monday, 02-Jan-06 15:04:05 MST",
  RFC1123 = "Mon, 02 Jan 2006 15:04:05 MST",
  RFC1123Z = "Mon, 02 Jan 2006 15:04:05 -0700",
  RFC3339 = "2006-01-02T15:04:05Z07:00",
  RFC3339Nano = "2006-01-02T15:04:05.999999999Z07:00",
  Kitchen = "3:04PM",
  Stamp = "Jan _2 15:04:05",
  StampMilli = Stamp + ".000",
  StampMicro = Stamp + ".000000",
  StampNano = Stamp + ".000000000",
  DateTime = "2006-01-02 15:04:05",
  DateOnly = "2006-01-02",
  TimeOnly = "15:04:05";
const months =
  "January February March April May June July August September October November December".split(
    " ",
  );
const days = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(
  " ",
);
// Longest tokens first. Lowercase continuations keep words like "Month" literal.
const tokens =
  /January|Monday|Jan(?![a-z])|Mon(?![a-z])|2006|__2|_2(?!006)|002|01|02|03|04|05|06|15|[12345]|PM|pm|MST|[Z-]07(?::00:00|0000|:00|00)?|[.,](?:0+|9+)(?!\d)/g;
function* parts(layout: string) {
  let start = 0;
  for (const match of layout.matchAll(tokens)) {
    const pos = match.index;
    if (pos > start) yield { literal: true, text: layout.slice(start, pos) };
    yield { literal: false, text: match[0] };
    start = pos + match[0].length;
  }
  if (start < layout.length) yield { literal: true, text: layout.slice(start) };
}
const pad = (n: number, digits: number, fill = "0") =>
  String(n).padStart(digits, fill);
function zoneText(token: string, offset: number) {
  if (token[0] === "Z" && offset === 0) return "Z";
  const abs = Math.abs(offset),
    sep = token.includes(":") ? ":" : "";
  let s = (offset < 0 ? "-" : "+") + pad(Math.floor(abs / 3600), 2);
  if (token.length > 3) s += sep + pad(Math.floor(abs / 60) % 60, 2);
  if (token.replaceAll(":", "").length === 7) s += sep + pad(abs % 60, 2);
  return s;
}
export function formatTime(layout: string, t: Time): string {
  const [year, month, day] = t.Date(),
    [hour, min, sec] = t.Clock();
  const [zone, offset] = t.Zone();
  const h = hour % 12 || 12;
  const fields: Record<string, string> = {
    "2006": (year < 0 ? "-" : "") + pad(Math.abs(year), 4),
    "06": pad(Math.abs(year) % 100, 2),
    January: months[month - 1],
    Jan: months[month - 1].slice(0, 3),
    "01": pad(month, 2),
    "1": String(month),
    Monday: days[t.Weekday()],
    Mon: days[t.Weekday()].slice(0, 3),
    "02": pad(day, 2),
    _2: pad(day, 2, " "),
    "2": String(day),
    "002": pad(t.YearDay(), 3),
    __2: pad(t.YearDay(), 3, " "),
    "15": pad(hour, 2),
    "03": pad(h, 2),
    "3": String(h),
    "04": pad(min, 2),
    "4": String(min),
    "05": pad(sec, 2),
    "5": String(sec),
    PM: hour < 12 ? "AM" : "PM",
    pm: hour < 12 ? "am" : "pm",
    MST: zone || zoneText("-0700", offset),
  };
  let result = "";
  for (const { literal, text } of parts(layout)) {
    if (literal) result += text;
    else if (text[0] === "." || text[0] === ",") {
      let f = pad(t.Nanosecond(), 9).slice(0, text.length - 1);
      if (text[1] === "9") f = f.replace(/0+$/, "");
      if (f) result += text[0] + f;
    } else result += fields[text] ?? zoneText(text, offset);
  }
  return result;
}

export class ParseError extends RangeError {
  constructor(
    readonly layout: string,
    readonly value: string,
    detail: string,
  ) {
    super("Cannot parse " + JSON.stringify(value) + ": " + detail);
    this.name = "ParseError";
  }
}

export function parseLayout(
  layout: string,
  value: string,
  defaultLoc: Location,
  zoneLoc: Location,
): [bigint, Location] {
  const fail = (msg: string): never => {
    throw new ParseError(layout, value, msg);
  };
  let input = value,
    year = 0,
    month = 1,
    day = 1,
    hour = 0,
    min = 0,
    sec = 0,
    ns = 0;
  let hasMonth = false,
    hasDay = false,
    yday: number | undefined,
    meridiem: string | undefined;
  let offset: number | undefined,
    abbreviation: string | undefined,
    explicitUTC = false;
  const take = (pattern: RegExp) => {
    const match = pattern.exec(input);
    if (!match) return fail("expected " + pattern.source);
    input = input.slice(match[0].length);
    return match[0];
  };
  const list = [...parts(layout)];
  for (let i = 0; i < list.length; i++) {
    const { literal, text } = list[i];
    if (literal) {
      for (const piece of text.split(/( +)/).filter(Boolean)) {
        if (piece[0] === " ") take(/^ +/);
        else if (input.startsWith(piece)) input = input.slice(piece.length);
        else fail("expected " + piece);
      }
      continue;
    }
    if (text[0] === "." || text[0] === ",") {
      if (text[1] === "9" && !/^[.,]\d/.test(input)) continue;
      const pattern =
        text[1] === "9"
          ? /^[.,]\d+/
          : new RegExp("^[.,]\\d{" + (text.length - 1) + "}");
      ns = Number(take(pattern).slice(1, 10).padEnd(9, "0"));
      continue;
    }
    if (text[0] === "Z" || text[0] === "-") {
      if (text[0] === "Z" && input.startsWith("Z")) {
        input = input.slice(1);
        explicitUTC = true;
        continue;
      }
      const raw = take(
        new RegExp("^" + "[+-]" + text.slice(1).replace(/07|00/g, "\\d{2}")),
      ).replaceAll(":", "");
      const h = Number(raw.slice(1, 3)),
        m = Number(raw.slice(3, 5)),
        s = Number(raw.slice(5, 7));
      if (h > 24 || m > 60 || s > 60) fail("invalid zone offset");
      offset = (raw[0] === "-" ? -1 : 1) * (h * 3600 + m * 60 + s);
      continue;
    }
    switch (text) {
      case "January":
      case "Jan":
      case "Monday":
      case "Mon": {
        const isMonth = text.startsWith("J");
        const names = (isMonth ? months : days).map((n) =>
          text.length === 3 ? n.slice(0, 3) : n,
        );
        const v = take(new RegExp("^(" + names.join("|") + ")", "i"));
        if (isMonth) {
          month =
            names.findIndex((n) => n.toLowerCase() === v.toLowerCase()) + 1;
          hasMonth = true;
        }
        break;
      }
      case "MST":
        abbreviation = take(
          /^(?:UTC|GMT[+-]\d{1,2}|GMT|ChST|MeST|[A-Z]{3,5}|[+-]\d{2})/,
        );
        break;
      case "PM":
        meridiem = take(/^(?:AM|PM)/);
        break;
      case "pm":
        meridiem = take(/^(?:am|pm)/).toUpperCase();
        break;
      default: {
        const pattern =
          text === "2006"
            ? /^\d{4}/
            : text === "002"
              ? /^\d{3}/
              : text === "__2"
                ? /^ {0,2}\d{1,3}/
                : text === "_2"
                  ? /^ ?\d{1,2}/
                  : text.length === 2 && text !== "15"
                    ? /^\d{2}/
                    : /^\d{1,2}/;
        const n = Number(take(pattern));
        switch (text) {
          case "2006":
            year = n;
            break;
          case "06":
            year = n + (n >= 69 ? 1900 : 2000);
            break;
          case "1":
          case "01":
            month = n;
            hasMonth = true;
            break;
          case "2":
          case "02":
          case "_2":
            day = n;
            hasDay = true;
            break;
          case "__2":
          case "002":
            yday = n;
            break;
          case "15":
            hour = n;
            break;
          case "3":
          case "03":
            if (n > 12) fail("invalid 12-hour clock");
            hour = n;
            break;
          case "4":
          case "04":
            min = n;
            break;
          case "5":
          case "05": {
            sec = n;
            if (
              /^[.,]\d/.test(input) &&
              !(
                /^[.,][09]/.test(list[i + 1]?.text ?? "") &&
                !list[i + 1].literal
              )
            )
              ns = Number(
                take(/^[.,]\d+/)
                  .slice(1, 10)
                  .padEnd(9, "0"),
              );
            break;
          }
        }
      }
    }
  }
  if (input) fail("trailing input");
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  if (yday !== undefined) {
    const date = Temporal.PlainDate.from({ year, month: 1, day: 1 }).add({
      days: yday - 1,
    });
    if (
      date.year !== year ||
      (hasMonth && date.month !== month) ||
      (hasDay && date.day !== day)
    )
      fail("invalid day of year");
    month = date.month;
    day = date.day;
  }
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > Temporal.PlainDate.from({ year, month, day: 1 }).daysInMonth ||
    hour >= 24 ||
    min >= 60 ||
    sec >= 60
  )
    fail("date or time out of range");
  const wall = Temporal.PlainDateTime.from({
    year,
    month,
    day,
    hour,
    minute: min,
    second: sec,
    millisecond: Math.floor(ns / 1e6),
    microsecond: Math.floor(ns / 1e3) % 1000,
    nanosecond: ns % 1000,
  });
  const utc = wall.toZonedDateTime("UTC").toInstant();
  if (explicitUTC || abbreviation === "UTC") return [utc.epochNanoseconds, UTC];
  if (offset !== undefined) {
    const instant = utc.subtract({ seconds: offset });
    const zone = zoneLoc.lookup(instant);
    const loc =
      zone.offset === offset && (!abbreviation || zone.name === abbreviation)
        ? zoneLoc
        : FixedZone(abbreviation ?? "", offset);
    return [instant.epochNanoseconds, loc];
  }
  if (abbreviation) {
    const known = zoneLoc.offsetFor(abbreviation, utc);
    if (known !== undefined)
      return [utc.subtract({ seconds: known }).epochNanoseconds, zoneLoc];
    const gmt = /^GMT([+-]\d+)$/.exec(abbreviation);
    return [
      utc.epochNanoseconds,
      FixedZone(abbreviation, gmt ? Number(gmt[1]) * 3600 : 0),
    ];
  }
  return [defaultLoc.resolve(wall).epochNanoseconds, defaultLoc];
}
