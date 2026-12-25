// Rates are decimal multipliers. Keep the fractional nanosecond (or tick credit)
// between calls, including when a caller changes the rate mid-run.
export class RateAccumulator {
  private numerator = 1n;
  private precision = 1n;
  private remainder = 0n;

  constructor(private readonly divisor = 1n) {}

  set(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0)
      throw new RangeError("Scale must be positive and finite");
    const [mantissa, exponent = "0"] = String(scale).split("e");
    const [integer, fraction = ""] = mantissa.split(".");
    const places = fraction.length - Number(exponent);
    const denominator = 10n ** BigInt(Math.max(0, places));
    const numerator =
      BigInt(integer + fraction) * 10n ** BigInt(Math.max(0, -places));
    if (denominator > this.precision) {
      this.remainder *= denominator / this.precision;
      this.precision = denominator;
    }
    this.numerator = numerator * (this.precision / denominator);
  }

  // Commit the remainder only after a consumer accepts its next time point.
  apply<T>(units: bigint, accept: (whole: bigint) => T): T {
    const denominator = this.divisor * this.precision;
    const total = units * this.numerator + this.remainder;
    const result = accept(total / denominator);
    this.remainder = total % denominator;
    return result;
  }
}
