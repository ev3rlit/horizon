import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const { packages } = JSON.parse(await readFile('package-lock.json', 'utf8'))
const root = packages['']
const entries = new Map()
for (const [path, pkg] of Object.entries(packages)) {
  if (!path) continue
  assert.ok(pkg.version && pkg.integrity && pkg.license && pkg.resolved, path)
  const name = path.split('node_modules/').pop()
  assert.equal(new URL(pkg.resolved).host, 'registry.npmjs.org')
  const role =
    name in root.dependencies
      ? '런타임'
      : name in root.devDependencies
        ? '개발·빌드'
        : pkg.dev
          ? '간접 개발'
          : '간접'
  const license = name === 'lucide-react' ? 'ISC, 일부 Feather 아이콘 MIT' : pkg.license
  entries.set(
    name + '@' + pkg.version,
    '| [' +
      name +
      '](https://www.npmjs.com/package/' +
      name +
      '/v/' +
      pkg.version +
      ') | ' +
      pkg.version +
      ' | ' +
      role +
      ' | ' +
      license +
      ' |',
  )
}
const electron = packages['node_modules/electron'].version
const header = `# 외부 에셋과 의존성 · v${root.version}

모든 지형과 인공 구조물, 구름·암석 무늬, 예제 월드의 배치는 엔진과 JSON에서 생성합니다. 기존 영화의 코드, 모델, 음원과 렌더 결과를 배포물에 넣지 않습니다. Studio에 포함된 글꼴은 Inter Variable과 IBM Plex Mono입니다. 한글은 운영체제의 글꼴을 사용합니다. 아이콘은 Lucide React의 배포본이며 일부는 Feather에서 왔습니다.

- [잠금 파일](../package-lock.json)에 npm 아카이브 주소, 무결성 해시와 플랫폼별 선택 패키지가 있습니다. 아래는 설치 대상의 합집합입니다. 같은 이름과 버전은 한 줄로 합칩니다.
- [Electron ${electron}](https://github.com/electron/electron/releases/tag/v${electron})의 공식 호스트용 바이너리, MIT 고지와 Chromium의 개별 라이선스 문서를 유지합니다. 독립 실행 폴더와 ASAR에는 [번들에 들어가는 패키지의 원문 고지](../scripts/notices.mjs)가 들어갑니다. 코어 tarball에는 Zod와 jsonc-parser의 고지를 넣습니다.
- 브라우저 테스트에는 [Chromium](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) 156.0.8078.79를 사용했습니다. BSD 계열 라이선스와 구성요소별 고지가 적용됩니다.
- 선택적인 카메라 검사에는 시스템에 설치된 [FFmpeg와 ffprobe](https://ffmpeg.org/legal.html) 7.1.5의 GPL 2.0 이상 빌드와 [libx264](https://www.videolan.org/developers/x264.html) 0.164.3108을 사용했습니다. 별도 테스트 브라우저와 영상 인코더를 엔진 패키지에 넣지 않습니다.
- 이 문서는 \`npm run dependencies\`로 다시 만듭니다. 엔진 자체는 사설 프로젝트이며 공개 배포 라이선스를 부여하지 않았습니다.

| 패키지와 출처 | 고정 버전 | 용도 | 라이선스 |
|---|---|---|---|`
await writeFile(
  'docs/dependencies.ko.md',
  header +
    '\n' +
    Array.from(entries)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, v]) => v)
      .join('\n') +
    '\n',
)
