package data

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"syscall"
	"time"
)

// Build.sh starts UBT as a child. Cancelling only the shell would leave UBT
// holding the global engine mutex and writing into a removed staging project.
func runUnrealTool(ctx context.Context, seconds int, executable string, args []string) ([]byte, int, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Duration(seconds)*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, executable, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return os.ErrProcessDone
		}
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if errors.Is(err, syscall.ESRCH) {
			return os.ErrProcessDone
		}
		return err
	}
	cmd.WaitDelay = time.Second
	bytes, err := cmd.CombinedOutput()
	if ctx.Err() != nil {
		return bytes, 2, ctx.Err()
	}
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			return bytes, exit.ExitCode(), nil
		}
		return bytes, 2, err
	}
	return bytes, 0, nil
}
