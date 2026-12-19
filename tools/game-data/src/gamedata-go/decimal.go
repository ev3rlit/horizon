package gamedata

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"math/big"
	"regexp"
	"strconv"
	"strings"
)

var decimalPattern = regexp.MustCompile(`^-?(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$`)

// Decimal is an exact decimal value in canonical text form (no exponent, no
// trailing zeros), matching the C# decimal values emitted by game-data.
// It is comparable, so it can be used as a key. The zero value is 0.
type Decimal struct{ text string }

// ParseDecimal parses a canonical decimal such as "12.5" or "-0.25".
func ParseDecimal(s string) (Decimal, error) {
	if !decimalPattern.MatchString(s) || s == "-0" {
		return Decimal{}, fmt.Errorf("gamedata: invalid canonical decimal %q", s)
	}
	if s == "0" {
		return Decimal{}, nil
	}
	return Decimal{text: s}, nil
}

// MustDecimal is called by generated code with validated literals.
func MustDecimal(s string) Decimal {
	d, e := ParseDecimal(s)
	if e != nil {
		panic(e)
	}
	return d
}

// String returns the canonical text.
func (d Decimal) String() string {
	if d.text == "" {
		return "0"
	}
	return d.text
}

// Rat returns the exact value.
func (d Decimal) Rat() *big.Rat {
	r, _ := new(big.Rat).SetString(d.String())
	return r
}

// Float64 returns the nearest float64.
func (d Decimal) Float64() float64 { f, _ := d.Rat().Float64(); return f }

// Cmp compares two decimals: -1, 0 or +1.
func (d Decimal) Cmp(o Decimal) int { return d.Rat().Cmp(o.Rat()) }

// Scale returns the number of fractional digits.
func (d Decimal) Scale() int {
	_, frac, ok := strings.Cut(d.String(), ".")
	if !ok {
		return 0
	}
	return len(frac)
}

// Value stores the exact canonical text (database/sql/driver.Valuer).
func (d Decimal) Value() (driver.Value, error) { return d.String(), nil }

// Scan reads text, integer or float columns (database/sql.Scanner).
func (d *Decimal) Scan(src any) error {
	var text string
	switch v := src.(type) {
	case string:
		text = v
	case []byte:
		text = string(v)
	case int64:
		text = strconv.FormatInt(v, 10)
	case float64:
		text = strconv.FormatFloat(v, 'f', -1, 64)
	default:
		return fmt.Errorf("gamedata: cannot scan %T into Decimal", src)
	}
	r, ok := new(big.Rat).SetString(text)
	if !ok {
		return fmt.Errorf("gamedata: invalid decimal %q", text)
	}
	parsed, e := ParseDecimal(canonicalRat(r))
	if e != nil {
		return e
	}
	*d = parsed
	return nil
}

// MarshalJSON writes the exact value as a JSON string.
func (d Decimal) MarshalJSON() ([]byte, error) { return json.Marshal(d.String()) }

// UnmarshalJSON accepts a JSON string or number.
func (d *Decimal) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) == nil {
		return d.Scan(s)
	}
	return d.Scan(string(b))
}

func canonicalRat(r *big.Rat) string {
	if r.IsInt() {
		return r.Num().String()
	}
	// Terminating decimals have a denominator of 2^a·5^b; digits = max(a, b).
	den := new(big.Int).Set(r.Denom())
	digits := 0
	for _, p := range []int64{2, 5} {
		n, q, m := 0, new(big.Int), new(big.Int)
		for {
			q.QuoRem(den, big.NewInt(p), m)
			if m.Sign() != 0 {
				break
			}
			den.Set(q)
			n++
		}
		digits = max(digits, n)
	}
	if den.Cmp(big.NewInt(1)) != 0 {
		return r.FloatString(28)
	}
	return strings.TrimRight(strings.TrimRight(r.FloatString(digits), "0"), ".")
}
