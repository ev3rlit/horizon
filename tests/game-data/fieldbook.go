// Compiled in an independent module by generated.test.ts. Use the public
// generated getters and the standard Go clock as a second reader.
package main

import (
	"encoding/json"
	"os"
	"time"

	"example.org/everlight/artifacts/game-data/fieldbook"
)

func nanos(value string) int64 {
	span, err := time.ParseDuration(value)
	if err != nil {
		panic(err)
	}
	return span.Nanoseconds()
}
func main() {
	db := fieldbook.NewFieldBook()
	var works, brushes, orders [][]any
	for work := range db.FindWorksByCycle("sunbreak").All() {
		if work != db.Works().MustGet(work.Id()) {
			panic("index lost work identity")
		}
		front, cycle := work.Front(), work.Cycle()
		if front != db.Fronts().MustGet(work.FrontId()) || cycle != db.Cycles().MustGet(work.CycleId()) {
			panic("detached weather relation")
		}
		works = append(works, []any{work.Id(), front.Id(), front.Clouds(), front.Duration(), cycle.Id(), cycle.Probability(), nanos(cycle.Clearing())})
	}
	for brush := range db.Brushes().All() {
		var points [][]any
		for point := range brush.Strokes().All() {
			if point.Brush() != brush || point != db.Strokes().MustGet(point.Id()) {
				panic("detached brush relation")
			}
			points = append(points, []any{point.Id(), point.X(), point.Z()})
		}
		brushes = append(brushes, []any{brush.Id(), brush.Width(), nanos(brush.Dwell()), points})
	}
	origin, err := time.Parse(time.RFC3339Nano, "2026-12-19T08:00:00+09:00")
	if err != nil {
		panic(err)
	}
	for member := range db.Travellers().All() {
		for order := range member.Orders().All() {
			if order.Traveller() != member || order != db.TravelOrders().MustGet(order.Id()) {
				panic("detached traveller order")
			}
			// One world hour per simulation second, or an elapsed duration.
			var at float64
			if instant, err := time.Parse(time.RFC3339Nano, order.At()); err == nil {
				at = instant.Sub(origin).Hours()
			} else {
				at = float64(nanos(order.At())) / float64(time.Second)
			}
			orders = append(orders, []any{order.Entity(), order.Event(), at, at + member.ShelterSeconds()})
		}
	}
	if err := json.NewEncoder(os.Stdout).Encode(map[string]any{"works": works, "brushes": brushes, "orders": orders}); err != nil {
		panic(err)
	}
}
