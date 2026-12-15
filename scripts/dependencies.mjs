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

산악의 큰 윤곽은 [Copernicus WorldDEM-30](../worlds/relief/NOTICE.txt)의 일부를 중앙 32 km 격자와 선택형 80 km 원경 격자로 재투영해 사용합니다. 지형의 작은 굴곡과 물길, 바위 배치, 식생, 구름과 인공 구조물은 엔진과 월드 문서에서 생성합니다. 모든 기본 월드에서 절차적 바위와 로컬 스캔을 선택할 수 있습니다. 기존 영화의 코드, 모델, 음원과 렌더 결과를 배포물에 넣지 않습니다. Studio에 포함된 글꼴은 Inter Variable과 IBM Plex Mono입니다. 한글은 운영체제의 글꼴을 사용합니다. 아이콘은 Lucide React의 배포본이며 일부는 Feather에서 왔습니다.

- [툰드라 재질](../assets/tundra/NOTICE.txt)은 Poly Haven의 CC0 1.0 자료 5종을 가공했습니다. [원본 목록](../assets/tundra/sources.json)에 1k JPEG 15장의 출처와 SHA-256을 기록합니다. 변환 도구는 ImageMagick 7.1.1-43과 GDAL 3.10.3입니다. 실행 파일에는 변환 도구가 들어가지 않습니다.
- [내륙 사막](../assets/desert/NOTICE.txt)은 Poly Haven의 CC0 모래와 마른 하상 자료를 씁니다. [입력과 SHA-256](../assets/desert/sources.json)을 확인한 뒤 FFmpeg로 기울기와 명암을 묶습니다.
- Quixel Megascans [사막 10종](../scripts/megascans/sources.json)과 [산악 12종](../scripts/megascans/highlands.json)은 사용자 Fab 라이브러리에서 받은 ZIP을 로컬에서 변환합니다. [사막 절벽](desert-lighting.ko.md)과 [산악 월드](highland-scans.ko.md) 작업 안내에 변환과 검증 방법이 있습니다. 원본과 변환 파일은 Git 및 코어 패키지에서 제외합니다. 변환 폴더가 존재할 때 만든 Studio와 Player에는 메시와 텍스처가 포함됩니다. 외부 전달 전 취득한 항목별 이용 조건과 [Fab의 라이선스 안내](https://www.fab.com/eula)를 확인하세요.
- [Studio 사진 156장](references/README.md)은 주제별로 분류한 참고용 자료입니다. Wikimedia Commons에서 받은 960px JPEG를 그대로 보존하며 [사진별 이용 조건](references/terrain.json)을 따릅니다. CC BY와 CC BY-SA는 해당 사진에 적용됩니다. 원본과 가공 표고 자료의 출처, 면책과 재전달 의무는 [자료 고지](../worlds/relief/NOTICE.txt)에 있습니다.
- [잠금 파일](../package-lock.json)에 npm 아카이브 주소, 무결성 해시와 플랫폼별 선택 패키지가 있습니다. 아래는 설치 대상의 합집합입니다. 같은 이름과 버전은 한 줄로 합칩니다.
- [Electron ${electron}](https://github.com/electron/electron/releases/tag/v${electron})의 공식 호스트용 바이너리, MIT 고지와 Chromium의 개별 라이선스 문서를 유지합니다. 독립 실행 폴더와 ASAR에는 [번들에 들어가는 패키지의 원문 고지](../scripts/notices.mjs)가 들어갑니다. 코어 tarball에는 표고 자료와 Zod, jsonc-parser의 고지를 넣습니다.
- 브라우저 테스트에는 [Chromium](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) 156.0.8078.79를 사용했습니다. 사막 조명과 산악 스캔의 하드웨어 검증은 Chrome for Testing 159.0.8154.6에서 진행했습니다. BSD 계열 라이선스와 구성요소별 고지가 적용됩니다.
- 기존 카메라 검사에는 시스템에 설치된 [FFmpeg와 ffprobe](https://ffmpeg.org/legal.html) 7.1.5의 GPL 2.0 이상 빌드와 [libx264](https://www.videolan.org/developers/x264.html) 0.164.3108을 사용했습니다. 사막과 산악의 스캔 변환과 조명 영상에서는 FFmpeg·ffprobe 8.0.1과 x264 core 165 r3222를 썼습니다. 별도 테스트 브라우저와 영상 인코더를 엔진 패키지에 넣지 않습니다.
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
