//go:build !darwin

package data

import "context"

func runUnrealTool(ctx context.Context, seconds int, executable string, args []string) ([]byte, int, error) {
	return run(ctx, seconds, executable, args)
}
