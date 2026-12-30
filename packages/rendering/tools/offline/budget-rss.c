// Darwin observer for one fresh CPU trial. Only the spawned process tree counts.
// Direct worker threads share their Node process. The monitor itself is excluded.
#include <errno.h>
#include <inttypes.h>
#include <libproc.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;
static uint64_t now(void) { return clock_gettime_nsec_np(CLOCK_MONOTONIC); }

typedef struct {
  uint64_t parent, descendants;
  int children, missed;
} sample;

static void read_tree(pid_t pid, sample *s, int depth) {
  struct proc_taskinfo info;
  if (proc_pidinfo(pid, PROC_PIDTASKINFO, 0, &info, sizeof(info)) != sizeof(info)) {
    if (errno != ESRCH && kill(pid, 0) == 0) s->missed++;
    return;
  }
  if (depth) {
    s->children++;
    s->descendants += info.pti_resident_size;
  } else s->parent = info.pti_resident_size;
  pid_t children[64] = {0};
  int n = proc_listchildpids(pid, children, sizeof(children));
  if (n < 0 || n >= 64 || depth > 8) {
    s->missed++;
    return;
  }
  for (int i = 0; i < n; i++)
    if (children[i] > 0 && pid != children[i]) read_tree(children[i], s, depth + 1);
}

int main(int argc, char **argv) {
  // monitor seconds file.csv executable [arg...]
  if (argc < 4 || atoi(argv[1]) < 1) return 2;
  FILE *dst = fopen(argv[2], "wx");
  if (!dst) { perror("open RSS log"); return 2; }
  posix_spawnattr_t attr;
  if (posix_spawnattr_init(&attr) ||
      posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT) ||
      posix_spawnattr_setpgroup(&attr, 0)) return 2;
  posix_spawn_file_actions_t keep;
  if (posix_spawn_file_actions_init(&keep) ||
      posix_spawn_file_actions_addinherit_np(&keep, STDIN_FILENO) ||
      posix_spawn_file_actions_addinherit_np(&keep, STDOUT_FILENO) ||
      posix_spawn_file_actions_addinherit_np(&keep, STDERR_FILENO)) return 2;
  pid_t pid;
  const uint64_t start = now(), limit = start + (uint64_t)atoi(argv[1]) * 1000000000;
  int rc = posix_spawnp(&pid, argv[3], &keep, &attr, argv + 3, environ);
  if (rc) { errno = rc; perror("spawn trial"); return 2; }
  uint64_t next = start;
  fprintf(dst, "us,mainBytes,childBytes,childCount,missed\n");
  int status, failed = 0;
  for (;;) {
    pid_t exited = waitpid(pid, &status, WNOHANG);
    if (exited == pid) break;
    if (exited < 0) { if (errno == EINTR) continue; return 2; }
    const uint64_t tick = now();
    sample s = {0};
    read_tree(pid, &s, 0);
    if (s.parent) {
      if (fprintf(dst, "%" PRIu64 ",%" PRIu64 ",%" PRIu64 ",%d,%d\n",
                  (tick - start) / 1000, s.parent, s.descendants, s.children, s.missed) < 0) failed = 1;
    }
    if (tick >= limit || failed) {
      kill(-pid, SIGKILL);
      waitpid(pid, &status, 0);
      fclose(dst);
      return failed ? 2 : 124;
    }
    next += 50000000;
    const uint64_t current = now();
    if (next > current) usleep((useconds_t)((next - current) / 1000));
    else next = current;
  }
  if (fclose(dst)) return 2;
  return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
}
