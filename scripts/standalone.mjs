import { execFileSync } from 'node:child_process'
import { access, cp, readFile, rename, rm, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'
import { extractFile } from '@electron/asar'
import electron from 'electron'
import assert from 'node:assert/strict'

const { platform, arch } = process
assert.ok(['linux', 'win32', 'darwin'].includes(platform), '지원하지 않는 데스크톱 플랫폼입니다.')
const { version, name } = JSON.parse(await readFile('package.json', 'utf8'))
const desktop = resolve('artifacts', name + '-' + version + '-' + platform + '-' + arch)
const runtime = dirname(fileURLToPath(import.meta.resolve('electron')))
const dist = join(runtime, 'dist')
const { version: electronVersion } = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'))
const archive = resolve('artifacts', name + '-' + version + '.asar')
await access(electron)
await access(archive)
assert.equal((await readFile(join(dist, 'version'), 'utf8')).trim(), electronVersion)
assert.equal(JSON.parse(extractFile(archive, 'package.json')).version, version)
const mac = platform === 'darwin'
const product = 'Everlight Engine'
const executable = platform === 'win32' ? 'EverlightEngine.exe' : 'everlight-engine'
const bundle = join(desktop, product + '.app')
const resources = mac ? join(bundle, 'Contents', 'Resources') : join(desktop, 'resources')
const app = join(resources, 'app.asar')
const binary = mac ? join(bundle, 'Contents', 'MacOS', product) : join(desktop, executable)

await rm(desktop, { recursive: true, force: true })
await mkdir(desktop, { recursive: true })
// Copy the official runtime for this host. Keep its Chromium notices, codecs,
// locales, helpers and sandbox intact. Preserve framework-relative symlinks.
await cp(dist, desktop, { recursive: true, verbatimSymlinks: true })
if (mac) await rename(join(desktop, 'Electron.app'), bundle)
else await rename(join(desktop, platform === 'win32' ? 'electron.exe' : 'electron'), binary)
await rm(join(resources, 'default_app.asar'), { force: true })
await cp(archive, app)
await writeFile(
  join(desktop, 'THIRD-PARTY-NOTICES.txt'),
  extractFile(archive, 'THIRD-PARTY-NOTICES.txt'),
)
if (mac) {
  // Electron checks the executable basename when it reports isPackaged.
  // Finder also needs the new name in the signed bundle's Info.plist.
  await rename(join(bundle, 'Contents', 'MacOS', 'Electron'), binary)
  const info = join(bundle, 'Contents', 'Info.plist')
  for (const [key, value] of Object.entries({
    CFBundleExecutable: product,
    CFBundleIdentifier: 'dev.ev3rlit.everlight-engine',
    CFBundleName: product,
    CFBundleDisplayName: product,
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
  })) {
    execFileSync('/usr/bin/plutil', ['-replace', key, '-string', value, info])
  }
  // Local development signature only. Public signing and notarization are
  // intentionally outside this build. The command fails on verification errors.
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' })
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' })
  // Put local launchers next to the signed bundle so the tools open
  // directly, including when the folder is moved or its path has spaces.
  const editor = join(desktop, 'Editor.command')
  await writeFile(
    editor,
    '#!/bin/zsh\nexec "${0:A:h}/Everlight Engine.app/Contents/MacOS/Everlight Engine" --editor "$@"\n',
    { mode: 0o755 },
  )
  execFileSync('/bin/zsh', ['-n', editor])
  for (const [title, world, bookmark] of [
    ['Jungfrau', '07-jungfrau'],
    ['Romsdalen', '08-romsdalen'],
    ['Underleaf', '07-jungfrau', 'cushion'],
  ]) {
    const launcher = join(desktop, title + '.command')
    await writeFile(
      launcher,
      '#!/bin/zsh\nexec "${0:A:h}/Everlight Engine.app/Contents/MacOS/Everlight Engine" --player --world=' +
        world +
        '.json --gate' +
        (bookmark ? ' --bookmark=' + bookmark : '') +
        ' "$@"\n',
      { mode: 0o755 },
    )
    execFileSync('/bin/zsh', ['-n', launcher])
  }
}
await access(binary)
const meta = {
  platform,
  arch,
  version,
  electronVersion,
  binary: relative(process.cwd(), binary),
  archive: relative(process.cwd(), app),
}
await writeFile('artifacts/desktop.json', JSON.stringify(meta, null, 2) + '\n')
console.log('실행 파일', meta.binary)
