package data

import (
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"
	"unicode/utf16"
)

type enumValue struct{ Name, Number string }

func (v enumValue) MarshalJSON() ([]byte, error) { return []byte(v.Number), nil }
func number(v any) (float64, bool) {
	switch n := v.(type) {
	case json.Number:
		f, e := n.Float64()
		return f, e == nil && !math.IsInf(f, 0) && !math.IsNaN(f)
	case float32:
		return float64(n), true
	case float64:
		return n, !math.IsInf(n, 0) && !math.IsNaN(n)
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case uint64:
		return float64(n), true
	}
	return 0, false
}
func rational(v any) (*big.Rat, bool) {
	switch v.(type) {
	case bool, string, nil, enumValue:
		return nil, false
	}
	s := fmt.Sprint(v)
	r, ok := new(big.Rat).SetString(s)
	return r, ok
}
func equal(a, b any) bool {
	if x, ok := a.(enumValue); ok {
		a = x.Name
	}
	if x, ok := b.(enumValue); ok {
		b = x.Name
	}
	if x, ok := rational(a); ok {
		if y, ok := rational(b); ok {
			return x.Cmp(y) == 0
		}
	}
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return fmt.Sprintf("%T:%v", a, a) == fmt.Sprintf("%T:%v", b, b)
}
func compare(a, b any) int {
	if a == nil {
		if b == nil {
			return 0
		}
		return -1
	}
	if b == nil {
		return 1
	}
	if x, ok := a.(enumValue); ok {
		a = json.Number(x.Number)
	}
	if x, ok := b.(enumValue); ok {
		b = json.Number(x.Number)
	}
	if x, ok := rational(a); ok {
		if y, ok := rational(b); ok {
			return x.Cmp(y)
		}
	}
	return strings.Compare(fmt.Sprint(a), fmt.Sprint(b))
}
func stringList(v any) ([]string, bool) {
	switch a := v.(type) {
	case []string:
		return a, true
	case []any:
		r := make([]string, len(a))
		for i, v := range a {
			s, ok := v.(string)
			if !ok {
				return nil, false
			}
			r[i] = s
		}
		return r, true
	}
	return nil, false
}
func normalizeNumber(s string) string {
	s = strings.TrimPrefix(s, "+")
	sign := ""
	if strings.HasPrefix(s, "-") {
		sign = "-"
		s = s[1:]
	}
	exponent := ""
	if i := strings.IndexAny(s, "eE"); i >= 0 {
		exponent = s[i:]
		s = s[:i]
	}
	pieces := strings.SplitN(s, ".", 2)
	whole := strings.TrimLeft(pieces[0], "0")
	if whole == "" {
		whole = "0"
	}
	if len(pieces) == 2 {
		fraction := pieces[1]
		if fraction == "" {
			fraction = "0"
		}
		whole += "." + fraction
	}
	return sign + whole + exponent
}

func convertScalar(t *Type, raw *Node) (any, error) {
	v := raw.Value
	if t.Enum != nil {
		if ev, ok := v.(enumValue); ok {
			return ev, nil
		}
		if name, ok := v.(string); ok {
			if n, found := t.Enum.Members[name]; found {
				return enumValue{name, n}, nil
			}
		}
		return nil, fmt.Errorf("정의된 enum 멤버 이름 필요")
	}
	switch t.Scalar {
	case "System.String":
		if _, ok := v.(string); !ok {
			return nil, fmt.Errorf("문자열 필요")
		}
		return v, nil
	case "System.Char":
		s, ok := v.(string)
		if !ok || len(utf16.Encode([]rune(s))) != 1 {
			return nil, fmt.Errorf("문자 하나 필요")
		}
		return s, nil
	case "System.Boolean":
		if b, ok := v.(bool); ok {
			return b, nil
		}
		if raw.TextCell {
			if s, ok := v.(string); ok && (s == "true" || s == "false") {
				return s == "true", nil
			}
			if n, ok := v.(json.Number); ok && (n == "0" || n == "1") {
				return n == "1", nil
			}
		}
		return nil, fmt.Errorf("bool 필요")
	}
	if _, ok := v.(bool); ok {
		return nil, fmt.Errorf("숫자 타입 필요")
	}
	if _, ok := v.(string); ok && !raw.TextCell {
		return nil, fmt.Errorf("숫자 타입 필요")
	}
	text := fmt.Sprint(v)
	if !decimalToken.MatchString(text) {
		return nil, fmt.Errorf("유한 숫자 필요")
	}
	if t.Scalar == "System.Single" || t.Scalar == "System.Double" {
		bits := 64
		if t.Scalar == "System.Single" {
			bits = 32
		}
		f, e := strconv.ParseFloat(text, bits)
		if e != nil || math.IsInf(f, 0) || math.IsNaN(f) {
			return nil, fmt.Errorf("%s 범위 초과", t.Scalar)
		}
		if bits == 32 {
			return float32(f), nil
		}
		return f, nil
	}
	rat, ok := new(big.Rat).SetString(text)
	if !ok {
		return nil, fmt.Errorf("숫자 타입 필요")
	}
	if t.Scalar == "System.Decimal" {
		max, _ := new(big.Int).SetString("79228162514264337593543950335", 10)
		abs := new(big.Rat).Abs(rat)
		if abs.Cmp(new(big.Rat).SetInt(max)) > 0 {
			return nil, fmt.Errorf("decimal 범위 초과")
		}
		// Decimal stores a 96-bit coefficient and a scale of 0..28. Round to nearest
		// even at the largest representable scale, matching CLR decimal semantics.
		for scale := 28; scale >= 0; scale-- {
			factor := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(scale)), nil)
			num := new(big.Int).Mul(abs.Num(), factor)
			q, rem := new(big.Int), new(big.Int)
			q.QuoRem(num, abs.Denom(), rem)
			cmp := new(big.Int).Lsh(rem, 1).Cmp(abs.Denom())
			if cmp > 0 || cmp == 0 && q.Bit(0) == 1 {
				q.Add(q, big.NewInt(1))
			}
			if q.Cmp(max) > 0 {
				continue
			}
			s := q.String()
			if scale > 0 {
				for len(s) <= scale {
					s = "0" + s
				}
				s = s[:len(s)-scale] + "." + s[len(s)-scale:]
				s = strings.TrimRight(strings.TrimRight(s, "0"), ".")
			}
			if rat.Sign() < 0 && q.Sign() != 0 {
				s = "-" + s
			}
			return json.Number(s), nil
		}
		return nil, fmt.Errorf("decimal 범위 초과")
	}
	if !rat.IsInt() {
		return nil, fmt.Errorf("정수 필요")
	}
	n := rat.Num()
	bits, signed := 0, true
	switch t.Scalar {
	case "System.SByte":
		bits = 8
	case "System.Byte":
		bits = 8
		signed = false
	case "System.Int16":
		bits = 16
	case "System.UInt16":
		bits = 16
		signed = false
	case "System.Int32":
		bits = 32
	case "System.UInt32":
		bits = 32
		signed = false
	case "System.Int64":
		bits = 64
	case "System.UInt64":
		bits = 64
		signed = false
	default:
		return nil, fmt.Errorf("지원하지 않는 숫자 타입: %s", t.Scalar)
	}
	if signed {
		min := new(big.Int).Neg(new(big.Int).Lsh(big.NewInt(1), uint(bits-1)))
		max := new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), uint(bits-1)), big.NewInt(1))
		if n.Cmp(min) < 0 || n.Cmp(max) > 0 {
			return nil, fmt.Errorf("%s 범위 초과", t.Scalar)
		}
	} else if n.Sign() < 0 || n.BitLen() > bits {
		return nil, fmt.Errorf("%s 범위 초과", t.Scalar)
	}
	return json.Number(n.String()), nil
}
func zero(t *Type) any {
	if t.Nullable {
		return nil
	}
	switch t.Shape {
	case "List":
		return []*Node{}
	case "Map":
		return map[string]*Node{}
	case "Object":
		return nil
	}
	if t.Enum != nil {
		for _, name := range sortedKeys(t.Enum.Members) {
			if t.Enum.Members[name] == "0" {
				return enumValue{name, "0"}
			}
		}
		return enumValue{"", "0"}
	}
	switch t.Scalar {
	case "System.String":
		return nil
	case "System.Boolean":
		return false
	case "System.Char":
		return "\x00"
	default:
		return json.Number("0")
	}
}
func plainNode(v any, src *Source) *Node {
	n := &Node{Source: src, Value: v}
	switch x := v.(type) {
	case map[string]any:
		m := map[string]*Node{}
		for k, v := range x {
			m[k] = plainNode(v, childSource(src, k))
		}
		n.Value = m
	case []any:
		a := make([]*Node, len(x))
		for i, v := range x {
			a[i] = plainNode(v, childSource(src, fmt.Sprintf("[%d]", i)))
		}
		n.Value = a
	}
	return n
}
func relocate(n *Node, src *Source) *Node {
	r := &Node{Source: src, Value: n.Value, Order: n.Order}
	if m := n.Object(); m != nil {
		v := map[string]*Node{}
		for k, c := range m {
			v[k] = relocate(c, childSource(src, k))
		}
		r.Value = v
	} else if a := n.List(); a != nil {
		v := make([]*Node, len(a))
		for i, c := range a {
			v[i] = relocate(c, childSource(src, fmt.Sprintf("[%d]", i)))
		}
		r.Value = v
	}
	return r
}
