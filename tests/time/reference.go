// Run by the JavaScript conformance test when the Go toolchain is installed.
package main

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"time"
)

type Input struct {
	Zones     map[string][]byte
	Durations []string
	Times     []struct{ Value, Zone string }
	Layouts   []string
	Parses    []struct{ Layout, Value, Zone string }
}

func main() {
	var in Input
	if err := json.NewDecoder(os.Stdin).Decode(&in); err != nil {
		panic(err)
	}
	rows := [][]string{}
	for _, v := range in.Durations {
		d, e := time.ParseDuration(v)
		if e != nil {
			rows = append(rows, []string{"error"})
			continue
		}
		rows = append(rows, []string{d.String(), fmt.Sprint(d.Nanoseconds()), d.Abs().String(), d.Round(10 * time.Millisecond).String(), d.Truncate(time.Microsecond).String()})
	}
	for _, p := range in.Parses {
		loc, e := load(p.Zone, in.Zones)
		if e != nil {
			panic(e)
		}
		t, e := time.ParseInLocation(p.Layout, p.Value, loc)
		if e != nil {
			rows = append(rows, []string{"error"})
			continue
		}
		rows = append(rows, []string{t.Format(time.RFC3339Nano), t.Format("MST")})
	}
	for _, v := range in.Times {
		t, e := time.Parse(time.RFC3339Nano, v.Value)
		if e != nil {
			panic(e)
		}
		loc, e := load(v.Zone, in.Zones)
		if e != nil {
			panic(e)
		}
		t = t.In(loc)
		b, e := t.MarshalBinary()
		if e != nil {
			panic(e)
		}
		y, w := t.ISOWeek()
		row := []string{fmt.Sprint(t.Unix()), fmt.Sprint(t.UnixMilli()), fmt.Sprint(t.UnixMicro()), fmt.Sprint(t.IsDST()), fmt.Sprint(y, w), hex.EncodeToString(b), t.AddDate(0, 1, 0).Format(time.RFC3339Nano)}
		for _, layout := range in.Layouts {
			row = append(row, t.Format(layout))
		}
		rows = append(rows, row)
	}
	if e := json.NewEncoder(os.Stdout).Encode(rows); e != nil {
		panic(e)
	}
}

func load(name string, zones map[string][]byte) (*time.Location, error) {
	if name == "UTC" {
		return time.UTC, nil
	}
	return time.LoadLocationFromTZData(name, zones[name])
}
