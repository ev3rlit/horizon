package main

import (
	"context"
	"everfense/game-data/internal/everlight"
	"os"
	"os/signal"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	code := everlight.Run(ctx, os.Args[1:], os.Stdout)
	stop()
	os.Exit(code)
}
