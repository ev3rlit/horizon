import { execFileSync } from 'node:child_process'
export function checkGpuProcesses(
  processes = execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' }),
) {
  const busy = processes
    .split('\n')
    .find(
      (line) =>
        Number(line.trim().split(/\s/)[0]) !== process.pid &&
        (/^\s*\d+\s+(?:\S*\/)?(?:node|bun)\s+.*(?:graphics\/run\.ts\s+(?:gates|pair|capture|cost)\b|tests\/gpu\/|tools\/render\.ts|\/measure\.ts\s|measure\/gpu\.ts|\/measure\/main\.ts|\/(?:verify|p2-measure|integrated-check|p3-measure)\.ts\s)/.test(
          line,
        ) ||
          /^\s*\d+\s+[^;]*?(?:chrome|chromium|headless[_ -]shell)[^;]*? --headless/i.test(line)),
    )
  if (busy) throw Error('GPU process already running: ' + busy.match(/\d+/)?.[0])
}
