package data

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"github.com/gofrs/flock"
)

// Resolve existing ancestors, including symlinks, without creating output directories.
func canonicalOutputRoot(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	cursor := abs
	tail := []string{}
	for {
		resolved, e := filepath.EvalSymlinks(cursor)
		if e == nil {
			for i := len(tail) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, tail[i])
			}
			if runtime.GOOS == "darwin" || runtime.GOOS == "windows" {
				resolved = strings.ToLower(resolved)
			}
			return resolved, nil
		}
		if !os.IsNotExist(e) {
			return "", e
		}
		parent := filepath.Dir(cursor)
		if parent == cursor {
			return "", e
		}
		tail = append(tail, filepath.Base(cursor))
		cursor = parent
	}
}
func outputRoots(p *Project, target string) ([]string, error) {
	c := p.Config.Output
	roots := []string{}
	add := func(s string) {
		if s != "" {
			roots = append(roots, s)
		}
	}
	switch target {
	case "all", "csharp", "unity", "go", "unreal":
	default:
		return nil, fmt.Errorf("알 수 없는 대상: %s", target)
	}
	if target == "go" || target == "all" {
		add(c.Go)
		add(c.Gorm)
	}
	if target == "csharp" || target == "unity" || target == "all" {
		add(c.CSharp)
		if c.SQLite != "" {
			add(filepath.Dir(c.SQLite))
		}
	}
	if target == "unity" || target == "all" {
		add(c.Unity)
	}
	if target == "unreal" || target == "all" {
		if c.Unreal != nil {
			add(c.Unreal.Code)
			add(c.Unreal.Data)
		}
	}
	if len(roots) == 0 {
		return nil, fmt.Errorf("%s 대상의 출력 경로가 필요합니다", target)
	}
	canonical := []string{}
	for _, r := range roots {
		q, e := canonicalOutputRoot(r)
		if e != nil {
			return nil, e
		}
		canonical = append(canonical, q)
	}
	sort.Strings(canonical)
	for i := 1; i < len(canonical); i++ {
		if canonical[i] == canonical[i-1] {
			return nil, fmt.Errorf("출력 루트가 겹칩니다: %s / %s", canonical[i-1], canonical[i])
		}
	}
	return canonical, nil
}

// A sorted, non-blocking lock set avoids deadlock; partial acquisitions are released.
// OS locks are released on process exit, so stale lock files do not block recovery.
func lockOutputRoots(roots []string) (func(), error) {
	gates := []*flock.Flock{}
	closeAll := func() {
		for i := len(gates) - 1; i >= 0; i-- {
			_ = gates[i].Close()
		}
	}
	// Ancestors use shared locks. This also prevents two independently configured
	// invocations from racing when one owns an ancestor of the other's output.
	locks := map[string]bool{}
	for _, root := range roots {
		locks[root] = true
		for parent := filepath.Dir(root); ; parent = filepath.Dir(parent) {
			if _, exists := locks[parent]; !exists {
				locks[parent] = false
			}
			if filepath.Dir(parent) == parent {
				break
			}
		}
	}
	for _, r := range sortedKeys(locks) {
		gate := flock.New(filepath.Join(os.TempDir(), "game-data-"+stableID(r)+".lock"))
		gates = append(gates, gate)
		var ok bool
		var err error
		if locks[r] {
			ok, err = gate.TryLock()
		} else {
			ok, err = gate.TryRLock()
		}
		if err != nil {
			closeAll()
			return nil, err
		}
		if !ok {
			closeAll()
			return nil, fmt.Errorf("다른 생성 작업이 출력을 사용 중입니다: %s", r)
		}
	}
	return closeAll, nil
}
