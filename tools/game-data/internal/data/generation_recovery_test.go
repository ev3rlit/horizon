package data

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func recoverySnapshot(t *testing.T, dir string) sqliteOutputSnapshot {
	t.Helper()
	out := sqliteOutputSnapshot{map[string][]byte{}, map[string]time.Time{}}
	err := filepath.WalkDir(dir, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		out.content[path], out.mtime[path] = b, info.ModTime()
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func recoveryPlan(t *testing.T, roots map[string]map[string][]byte) *Prepared {
	t.Helper()
	p := &Prepared{Bytes: map[string][]byte{}, Original: map[string][]byte{}}
	if _, err := p.finish(roots); err != nil {
		t.Fatal(err)
	}
	if !p.IsValid {
		t.Fatalf("invalid plan: %+v", p.Diagnostics)
	}
	return p
}

func TestGenerationInterruptedProcess(t *testing.T) {
	if root := os.Getenv("GAME_DATA_RECOVERY_CHILD"); root != "" {
		release, err := lockOutputRoots([]string{filepath.Join(root, "code"), filepath.Join(root, "code/data")})
		if err != nil {
			t.Fatal(err)
		}
		defer release()
		p := recoveryPlan(t, map[string]map[string][]byte{
			filepath.Join(root, "code"):      {"a.new": []byte("new"), "keep": []byte("updated")},
			filepath.Join(root, "code/data"): {"packet": []byte("new-packet")},
		})
		point := os.Getenv("GAME_DATA_RECOVERY_POINT")
		err = applyWith(p, func(path string, b []byte) error {
			pause := func() {
				if err := os.WriteFile(filepath.Join(root, "ready"), []byte(path), 0600); err != nil {
					t.Fatal(err)
				}
				time.Sleep(time.Minute)
				t.Fatal("parent did not kill child")
			}
			if point == "before-manifest" && filepath.Base(path) == manifestName {
				pause()
			}
			if err := atomicWrite(path, b); err != nil {
				return err
			}
			if point == "first-file" && filepath.Base(path) == "a.new" || point == "after-manifest" && filepath.Base(path) == manifestName {
				pause()
			}
			return nil
		})
		t.Fatalf("child unexpectedly finished: %v", err)
	}
	for _, point := range []string{"first-file", "before-manifest", "after-manifest"} {
		t.Run(point, func(t *testing.T) {
			root := t.TempDir()
			code, data := filepath.Join(root, "code"), filepath.Join(root, "code/data")
			initial := recoveryPlan(t, map[string]map[string][]byte{code: {"old": []byte("old"), "keep": []byte("kept")}, data: {"packet": []byte("old-packet")}})
			if err := Apply(initial); err != nil {
				t.Fatal(err)
			}
			user := writeTest(t, code, "User.cpp", "user owned")
			cmd := exec.Command(os.Args[0], "-test.run=^TestGenerationInterruptedProcess$")
			cmd.Env = append(os.Environ(), "GAME_DATA_RECOVERY_CHILD="+root, "GAME_DATA_RECOVERY_POINT="+point)
			var output bytes.Buffer
			cmd.Stdout, cmd.Stderr = &output, &output
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			defer cmd.Process.Kill()
			deadline := time.Now().Add(10 * time.Second)
			for {
				if _, err := os.Stat(filepath.Join(root, "ready")); err == nil {
					break
				}
				if time.Now().After(deadline) {
					_ = cmd.Process.Kill()
					_ = cmd.Wait()
					t.Fatalf("child did not reach interruption: %s", output.String())
				}
				time.Sleep(10 * time.Millisecond)
			}
			if err := cmd.Process.Kill(); err != nil {
				t.Fatal(err)
			}
			if err := cmd.Wait(); err == nil {
				t.Fatal("child wasn't killed")
			}
			release, err := lockOutputRoots([]string{code, data})
			if err != nil {
				t.Fatalf("killed process retained output lock: %v", err)
			}
			defer release()
			// Retry against a third schema, not merely identical bytes. Orphan
			// additions from the interrupted plan must still be owned/deleted.
			before := recoverySnapshot(t, root)
			retryRoots := map[string]map[string][]byte{code: {"keep": []byte("final")}, data: {"packet": []byte("final-packet")}}
			retry := recoveryPlan(t, retryRoots)
			if retry.IsUpToDate {
				t.Fatal("pending output considered current")
			}
			sqliteAssertSnapshot(t, before, recoverySnapshot(t, root), true)
			if err := Apply(retry); err != nil {
				t.Fatal(err)
			}
			for _, path := range []string{filepath.Join(code, "old"), filepath.Join(code, "a.new"), filepath.Join(code, pendingName), filepath.Join(data, pendingName)} {
				if _, err := os.Stat(path); !os.IsNotExist(err) {
					t.Fatalf("stale output remains %s: %v", path, err)
				}
			}
			if got := mustRead(t, user); got != "user owned" {
				t.Fatal(got)
			}
			if got := mustRead(t, filepath.Join(code, "keep")); got != "final" {
				t.Fatal(got)
			}
			if !recoveryPlan(t, retryRoots).IsUpToDate {
				t.Fatal("retry did not converge")
			}
		})
	}
}

func TestGenerationRecoveryProtectsPostInterruptionEdits(t *testing.T) {
	dir := t.TempDir()
	p := recoveryPlan(t, map[string]map[string][]byte{dir: {"new": []byte("generated")}})
	if _, err := p.publishPending(); err != nil {
		t.Fatal(err)
	}
	writeTest(t, dir, "new", "user edit after interruption")
	before := recoverySnapshot(t, dir)
	next := &Prepared{Bytes: map[string][]byte{}, Original: map[string][]byte{}}
	_, err := next.finish(map[string]map[string][]byte{dir: {"new": []byte("generated")}})
	if err == nil || !strings.Contains(err.Error(), "중단 후") {
		t.Fatal(err)
	}
	sqliteAssertSnapshot(t, before, recoverySnapshot(t, dir), true)
}

func TestGenerationRecoveryJournalRollbackAndNoop(t *testing.T) {
	dir := t.TempDir()
	roots := map[string]map[string][]byte{dir: {"a": []byte("a"), "b": []byte("b")}}
	p := recoveryPlan(t, roots)
	if err := applyWith(p, func(path string, b []byte) error {
		if filepath.Base(path) == "b" {
			return errors.New("injected failure")
		}
		return atomicWrite(path, b)
	}); err == nil {
		t.Fatal("expected failure")
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 0 {
		t.Fatalf("rollback left files: %v %v", entries, err)
	}
	if err := Apply(p); err != nil {
		t.Fatal(err)
	}
	before := recoverySnapshot(t, dir)
	if err := Apply(recoveryPlan(t, roots)); err != nil {
		t.Fatal(err)
	}
	sqliteAssertSnapshot(t, before, recoverySnapshot(t, dir), true)
	// A crash after publication but before journal cleanup must be visible in
	// check mode, even when every final output byte already matches.
	p = recoveryPlan(t, roots)
	p.Overwrite = true
	if _, err := p.publishPending(); err != nil {
		t.Fatal(err)
	}
	before = recoverySnapshot(t, dir)
	p = recoveryPlan(t, roots)
	if p.IsUpToDate {
		t.Fatal("journal cleanup was omitted from plan")
	}
	sqliteAssertSnapshot(t, before, recoverySnapshot(t, dir), true)
	if err := Apply(p); err != nil {
		t.Fatal(err)
	}
	if !recoveryPlan(t, roots).IsUpToDate {
		t.Fatal("cleanup failed")
	}
}
