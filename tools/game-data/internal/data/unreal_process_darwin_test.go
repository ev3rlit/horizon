package data

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestUnrealCancellationStopsBuildChildren(t *testing.T) {
	dir := t.TempDir()
	script := filepath.Join(dir, "build.sh")
	marker := filepath.Join(dir, "leaked")
	body := "#!/bin/sh\n(sleep 1; echo leaked > \"$1\") &\nwait\n"
	if err := os.WriteFile(script, []byte(body), 0755); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	_, _, err := runUnrealTool(ctx, 10, script, []string{marker})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	time.Sleep(1100 * time.Millisecond)
	if _, err = os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("child outlived cancelled build", err)
	}
}
