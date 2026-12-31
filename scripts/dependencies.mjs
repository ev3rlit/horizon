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
const studio = '../../../examples/studio'
const header = `# 외부 에셋과 의존성 · v${root.version}

산맥과 내륙 사구의 큰 윤곽은 [Copernicus WorldDEM-30](${studio}/worlds/relief/NOTICE.txt)의 일부를 중앙 32 km 격자와 선택형 80 km 원경 격자로 재투영해 사용합니다. 고산 월드에서는 국가 표고 모형과 암석·지면 스캔도 함께 씁니다. 국부 굴곡과 물길, 바위의 분포, 식생, 구름과 구조물은 월드와 엔진에서 만듭니다. 기존 영화의 코드, 모델, 음원과 렌더 결과를 배포물에 넣지 않습니다. Studio에 포함된 글꼴은 Inter Variable과 IBM Plex Mono입니다. 한글은 운영체제의 글꼴을 사용합니다. 아이콘은 Lucide React의 배포본이며 일부는 Feather에서 왔습니다.

- [툰드라 재질](${studio}/assets/tundra/NOTICE.txt)은 Poly Haven의 CC0 1.0 자료 5종을 가공했습니다. [원본 목록](${studio}/assets/tundra/sources.json)에 1k JPEG 15장의 출처와 SHA-256을 기록합니다. 변환 도구는 ImageMagick 7.1.1-43과 GDAL 3.10.3입니다. 실행 파일에는 변환 도구가 들어가지 않습니다.
- [내륙 사막 재질](${studio}/assets/desert/NOTICE.txt)은 Poly Haven의 [건조한 모래](https://polyhaven.com/a/sand_03)와 [갈라진 하상](https://polyhaven.com/a/mud_cracked_dry_riverbed_002) CC0 자료를 사용합니다. [원본 6장과 해시](${studio}/assets/desert/sources.json)를 고정하고 FFmpeg 8.0.1로 가공했습니다. Namib 표고는 GDAL 3.12.2로 재투영했습니다.
- [융프라우 자료](${studio}/assets/alpine/swiss.json)는 swissALTI3D ©swisstopo, [롬스달렌 자료](${studio}/assets/alpine/nhm.json)는 [© Kartverket](https://www.kartverket.no/)의 NHM DTM([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))에서 가져왔습니다. 2 m 간격의 표고를 재투영하고 기울기와 곡률을 계산해 Copernicus 자료와 결합했습니다.
- [고산 자연물과 이용 조건](${studio}/assets/alpine/NOTICE.txt)에는 Poly Haven과 ambientCG의 CC0 자료가 들어갑니다. [암석](${studio}/assets/alpine/crags.json)은 단순화해서 네 단계로 저장했고 [이끼·토양](${studio}/assets/alpine/heath.json)은 높이와 생장 조건을 계산해 저장했습니다. 소스와 배포본에 출처와 변경 내용을 싣습니다.
- [바람과 계류 녹음](${studio}/assets/field-audio/NOTICE.txt)은 Jacob Job의 [미국 로키산맥 국립공원 현장 녹음](https://www.nps.gov/romo/learn/photosmultimedia/sounds-ambient-soundscapes.htm)입니다. [미 국립공원청의 공개 조건](https://www.nps.gov/romo/learn/photosmultimedia/soundlibrary.htm)에 따라 퍼블릭 도메인으로 제공됩니다. [원본과 가공본의 해시](${studio}/assets/field-audio/sources.json), 발췌 구간과 처리 내역을 함께 둡니다.
- [Studio 사진 156장](../../references/README.md)은 주제별로 분류한 참고용 자료입니다. Wikimedia Commons에서 받은 960px JPEG를 그대로 보존하며 [사진별 이용 조건](../../references/terrain.json)을 따릅니다. CC BY와 CC BY-SA는 해당 사진에 적용됩니다. 원본과 가공 표고 자료의 출처, 면책과 재전달 의무는 [자료 고지](${studio}/worlds/relief/NOTICE.txt)에 있습니다.
- [잠금 파일](../../../package-lock.json)에 npm 아카이브 주소, 무결성 해시와 플랫폼별 선택 패키지가 있습니다. 아래는 설치 대상의 합집합입니다. 같은 이름과 버전은 한 줄로 합칩니다.
- [Electron ${electron}](https://github.com/electron/electron/releases/tag/v${electron})의 공식 호스트용 바이너리, MIT 고지와 Chromium의 개별 라이선스 문서를 유지합니다. 독립 실행 폴더와 ASAR에는 [번들에 들어가는 패키지의 원문 고지](../../../scripts/notices.mjs)가 들어갑니다. 코어 tarball에는 표고 자료, Zod, jsonc-parser, temporal-polyfill과 그 의존성의 고지를 넣습니다.
- [언어 서버](../tools/language-server.ko.md)는 Microsoft의 vscode-languageserver와 문서·프로토콜 처리 모듈을 실행 파일에 묶습니다. 해당 패키지의 MIT 라이선스와 제3자 고지는 코어 tarball의 THIRD-PARTY-NOTICES.txt에 들어갑니다.
- [시간 모듈과 게임 데이터](../language/time-and-data.ko.md)는 Everfense의 TypeScript 시간 구현과 Go 도구, SDK를 사용합니다. 시간대는 Go 1.26.3의 IANA tzdata 2025c를 따릅니다. 게임 데이터의 Go 의존성은 [모듈 정의](../../../tools/game-data/go.mod)와 [체크섬](../../../tools/game-data/go.sum)에 고정합니다.
- 기존 브라우저 테스트에는 [Chromium](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) 156.0.8078.79를 사용했습니다. BSD 계열 라이선스와 구성요소별 고지가 적용됩니다.
- 기존 카메라 검사에는 시스템에 설치된 [FFmpeg와 ffprobe](https://ffmpeg.org/legal.html) 7.1.5의 GPL 2.0 이상 빌드와 [libx264](https://www.videolan.org/developers/x264.html) 0.164.3108을 사용했습니다. 별도 테스트 브라우저와 영상 인코더를 엔진 패키지에 넣지 않습니다.
- [고산 초지 검사](../../features/ta/alpine-guide.ko.md)에서는 기기에 설치된 Google Chrome 157.0.8103.81과 FFmpeg 및 ffprobe 8.0.1을 사용했습니다. [현장 사진 3장](../../references/alpine/README.md)은 별도 비교용이며 앱의 재질로 쓰이지 않습니다.
- 이 문서는 \`npm run dependencies\`로 다시 만듭니다. 엔진 자체는 사설 프로젝트이며 공개 배포 라이선스를 부여하지 않았습니다.

| 패키지와 출처 | 고정 버전 | 용도 | 라이선스 |
|---|---|---|---|`
await writeFile(
  'docs/guides/architecture/dependencies.ko.md',
  header +
    '\n' +
    Array.from(entries)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, v]) => v)
      .join('\n') +
    '\n',
)
