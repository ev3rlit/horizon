export const NS_PER_SECOND = 1_000_000_000n;
const LIMIT = 1n << 63n;

export function integer(value: number | bigint): bigint {
  if (typeof value === "bigint") return value;
  if (!Number.isSafeInteger(value))
    throw new RangeError("Expected a safe integer or bigint");
  return BigInt(value);
}

export function bounded(value: bigint): bigint {
  return value < -LIMIT ? -LIMIT : value >= LIMIT ? LIMIT - 1n : value;
}

/** A signed 64-bit count of nanoseconds. */
export class Duration {
  readonly #ns: bigint;
  constructor(nanoseconds: number | bigint = 0n) {
    const n = integer(nanoseconds);
    if (bounded(n) !== n) throw new RangeError("Duration exceeds int64");
    this.#ns = n;
  }
  Nanoseconds(): bigint {
    return this.#ns;
  }
  Microseconds(): bigint {
    return this.#ns / 1000n;
  }
  Milliseconds(): bigint {
    return this.#ns / 1_000_000n;
  }
  Seconds(): number {
    return (
      Number(this.#ns / NS_PER_SECOND) + Number(this.#ns % NS_PER_SECOND) / 1e9
    );
  }
  Minutes(): number {
    return this.Seconds() / 60;
  }
  Hours(): number {
    return this.Seconds() / 3600;
  }
  Abs(): Duration {
    return this.#ns < 0n ? new Duration(bounded(-this.#ns)) : this;
  }
  Mul(n: number | bigint): Duration {
    return new Duration(this.#ns * integer(n));
  }
  Add(other: Duration): Duration {
    return new Duration(this.#ns + other.#ns);
  }
  Sub(other: Duration): Duration {
    return new Duration(this.#ns - other.#ns);
  }
  Truncate(m: Duration): Duration {
    return m.#ns <= 0n ? this : new Duration(this.#ns - (this.#ns % m.#ns));
  }
  Round(m: Duration): Duration {
    if (m.#ns <= 0n) return this;
    const sign = this.#ns < 0n ? -1n : 1n;
    return new Duration(
      bounded(sign * ((sign * this.#ns + m.#ns / 2n) / m.#ns) * m.#ns),
    );
  }
  String(): string {
    const n = this.#ns < 0n ? -this.#ns : this.#ns;
    const sign = this.#ns < 0n ? "-" : "";
    if (n === 0n) return "0s";
    const fraction = (value: bigint, digits: number) => {
      const part = value.toString().padStart(digits, "0").replace(/0+$/, "");
      return part ? "." + part : "";
    };
    if (n < 1000n) return sign + n + "ns";
    if (n < 1_000_000n) return sign + n / 1000n + fraction(n % 1000n, 3) + "µs";
    if (n < NS_PER_SECOND)
      return sign + n / 1_000_000n + fraction(n % 1_000_000n, 6) + "ms";
    const sec = n / NS_PER_SECOND;
    let result = "";
    if (sec >= 3600n) result += sec / 3600n + "h";
    if (sec >= 60n) result += ((sec / 60n) % 60n) + "m";
    return sign + result + (sec % 60n) + fraction(n % NS_PER_SECOND, 9) + "s";
  }
  toString(): string {
    return this.String();
  }
}

export const Nanosecond = new Duration(1),
  Microsecond = new Duration(1000),
  Millisecond = new Duration(1_000_000),
  Second = new Duration(NS_PER_SECOND),
  Minute = Second.Mul(60),
  Hour = Minute.Mul(60);
const units: Record<string, bigint> = {
  ns: 1n,
  us: 1000n,
  µs: 1000n,
  μs: 1000n,
  ms: 1_000_000n,
  s: NS_PER_SECOND,
  m: Minute.Nanoseconds(),
  h: Hour.Nanoseconds(),
};

export function ParseDuration(input: string): Duration {
  const negative = input.startsWith("-");
  const body = /^[+-]/.test(input) ? input.slice(1) : input;
  if (body === "0") return new Duration();
  const token = /(\d+(?:\.\d*)?|\.\d+)(ns|us|µs|μs|ms|s|m|h)/y;
  let total = 0n,
    position = 0;
  if (!body) throw new RangeError("Empty duration");
  while (position < body.length) {
    const match = token.exec(body);
    if (!match) throw new RangeError("Invalid duration: " + input);
    const [whole, fraction = ""] = match[1].split(".");
    const unit = units[match[2]];
    total += BigInt(whole || "0") * unit;
    // Fold decimal digits from right to left; the intermediate stays below one unit.
    let fractionalNs = 0n;
    for (let i = fraction.length - 1; i >= 0; i--) {
      fractionalNs = (BigInt(fraction[i]) * unit + fractionalNs) / 10n;
    }
    total += fractionalNs;
    if (total > LIMIT) throw new RangeError("Duration exceeds int64");
    position = token.lastIndex;
  }
  return new Duration(negative ? -total : total);
}
