package gamedata

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

type row struct {
	id   string
	tags List[string]
}

func TestCatalog(t *testing.T) {
	a, b := &row{id: "a"}, &row{id: "b", tags: ListOf("x")}
	c := NewCatalog("rows", []*row{a, b}, func(r *row) string { return r.id })
	if c.Len() != 2 || c.Name() != "rows" || c.MustGet("b") != b || !c.Contains("a") {
		t.Fatal("lookup")
	}
	if _, ok := c.Get("missing"); ok {
		t.Fatal("missing key found")
	}
	if got := slices.Collect(c.All()); !slices.Equal(got, []*row{a, b}) {
		t.Fatal("order")
	}
	if c.Where(func(r *row) bool { return r.tags.Len() > 0 }).At(0) != b {
		t.Fatal("where")
	}
	if first, ok := c.First(func(r *row) bool { return r.id == "a" }); !ok || first != a {
		t.Fatal("first")
	}
	func() {
		defer func() {
			if r := recover(); r == nil || !strings.Contains(r.(string), "rows: key missing") {
				t.Fatalf("panic: %v", r)
			}
		}()
		c.MustGet("missing")
	}()
	func() {
		defer func() {
			if recover() == nil {
				t.Fatal("duplicate accepted")
			}
		}()
		NewCatalog("rows", []*row{a, a}, func(r *row) string { return r.id })
	}()
}

func TestListIsReadOnlyView(t *testing.T) {
	l := ListOf(1, 2, 3)
	s := l.Slice()
	s[0] = 9
	if l.At(0) != 1 || l.Len() != 3 || l.Count(func(v int) bool { return v > 1 }) != 2 || !l.Any(func(v int) bool { return v == 3 }) {
		t.Fatal("list")
	}
	var empty List[int]
	if empty.Len() != 0 || slices.Collect(empty.All()) != nil {
		t.Fatal("zero list")
	}
	for i, v := range l.Indexed() {
		if v != i+1 {
			t.Fatal("indexed")
		}
	}
}

func TestMapKeepsSourceOrder(t *testing.T) {
	m := NewMap(Entry[string]{"ko", "달걀"}, Entry[string]{"en", "Egg"})
	if m.Len() != 2 || m.Value("ko") != "달걀" || !slices.Equal(m.Keys().Slice(), []string{"ko", "en"}) {
		t.Fatal("map")
	}
	keys := []string{}
	for k := range m.All() {
		keys = append(keys, k)
	}
	if !slices.Equal(keys, []string{"ko", "en"}) {
		t.Fatal("order")
	}
	var zero Map[int]
	if _, ok := zero.Get("x"); ok || zero.Len() != 0 {
		t.Fatal("zero map")
	}
}

func TestOptionalAndDecimal(t *testing.T) {
	var none Optional[int32]
	if none.IsSet() || none.Or(7) != 7 || Some[int32](3).Or(7) != 3 {
		t.Fatal("optional")
	}
	d := MustDecimal("12.50"[:4])
	if d.String() != "12.5" || d.Scale() != 1 || d.Cmp(MustDecimal("12.25")) != 1 || d.Float64() != 12.5 {
		t.Fatal("decimal")
	}
	if (Decimal{}) != MustDecimal("0") || (Decimal{}).String() != "0" {
		t.Fatal("zero decimal")
	}
	for _, bad := range []string{"1.50", "01", "-0", "1e3", "", ".5"} {
		if _, e := ParseDecimal(bad); e == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
	keys := map[Decimal]int{MustDecimal("-0.25"): 1}
	if keys[MustDecimal("-0.25")] != 1 {
		t.Fatal("decimal key")
	}
}

func TestDecimalSQLAndJSON(t *testing.T) {
	d := MustDecimal("-12.25")
	if v, _ := d.Value(); v != "-12.25" {
		t.Fatal(v)
	}
	for _, tc := range []struct {
		src  any
		want string
	}{{"1.50", "1.5"}, {[]byte("0.000"), "0"}, {int64(-3), "-3"}, {float64(0.5), "0.5"}, {"1e2", "100"}} {
		src, want := tc.src, tc.want
		var x Decimal
		if e := x.Scan(src); e != nil || x.String() != want {
			t.Fatalf("%v: %v %s", src, e, x)
		}
	}
	var bad Decimal
	if bad.Scan(true) == nil || bad.Scan("x") == nil {
		t.Fatal("invalid scan accepted")
	}
	b, _ := json.Marshal(struct{ P Decimal }{d})
	if string(b) != `{"P":"-12.25"}` {
		t.Fatal(string(b))
	}
	var back struct{ P, Q Decimal }
	if e := json.Unmarshal([]byte(`{"P":"-12.25","Q":7.5}`), &back); e != nil || back.P != d || back.Q.String() != "7.5" {
		t.Fatalf("%v %+v", e, back)
	}
}
