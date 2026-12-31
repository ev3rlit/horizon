# 외부 에셋과 의존성 · v0.2.0

산맥과 내륙 사구의 큰 윤곽은 [Copernicus WorldDEM-30](../../../examples/studio/worlds/relief/NOTICE.txt)의 일부를 중앙 32 km 격자와 선택형 80 km 원경 격자로 재투영해 사용합니다. 고산 월드에서는 국가 표고 모형과 암석·지면 스캔도 함께 씁니다. 국부 굴곡과 물길, 바위의 분포, 식생, 구름과 구조물은 월드와 엔진에서 만듭니다. 기존 영화의 코드, 모델, 음원과 렌더 결과를 배포물에 넣지 않습니다. Studio에 포함된 글꼴은 Inter Variable과 IBM Plex Mono입니다. 한글은 운영체제의 글꼴을 사용합니다. 아이콘은 Lucide React의 배포본이며 일부는 Feather에서 왔습니다.

- [툰드라 재질](../../../examples/studio/assets/tundra/NOTICE.txt)은 Poly Haven의 CC0 1.0 자료 5종을 가공했습니다. [원본 목록](../../../examples/studio/assets/tundra/sources.json)에 1k JPEG 15장의 출처와 SHA-256을 기록합니다. 변환 도구는 ImageMagick 7.1.1-43과 GDAL 3.10.3입니다. 실행 파일에는 변환 도구가 들어가지 않습니다.
- [내륙 사막 재질](../../../examples/studio/assets/desert/NOTICE.txt)은 Poly Haven의 [건조한 모래](https://polyhaven.com/a/sand_03)와 [갈라진 하상](https://polyhaven.com/a/mud_cracked_dry_riverbed_002) CC0 자료를 사용합니다. [원본 6장과 해시](../../../examples/studio/assets/desert/sources.json)를 고정하고 FFmpeg 8.0.1로 가공했습니다. Namib 표고는 GDAL 3.12.2로 재투영했습니다.
- [융프라우 자료](../../../examples/studio/assets/alpine/swiss.json)는 swissALTI3D ©swisstopo, [롬스달렌 자료](../../../examples/studio/assets/alpine/nhm.json)는 [© Kartverket](https://www.kartverket.no/)의 NHM DTM([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))에서 가져왔습니다. 2 m 간격의 표고를 재투영하고 기울기와 곡률을 계산해 Copernicus 자료와 결합했습니다.
- [고산 자연물과 이용 조건](../../../examples/studio/assets/alpine/NOTICE.txt)에는 Poly Haven과 ambientCG의 CC0 자료가 들어갑니다. [암석](../../../examples/studio/assets/alpine/crags.json)은 단순화해서 네 단계로 저장했고 [이끼·토양](../../../examples/studio/assets/alpine/heath.json)은 높이와 생장 조건을 계산해 저장했습니다. 소스와 배포본에 출처와 변경 내용을 싣습니다.
- [바람과 계류 녹음](../../../examples/studio/assets/field-audio/NOTICE.txt)은 Jacob Job의 [미국 로키산맥 국립공원 현장 녹음](https://www.nps.gov/romo/learn/photosmultimedia/sounds-ambient-soundscapes.htm)입니다. [미 국립공원청의 공개 조건](https://www.nps.gov/romo/learn/photosmultimedia/soundlibrary.htm)에 따라 퍼블릭 도메인으로 제공됩니다. [원본과 가공본의 해시](../../../examples/studio/assets/field-audio/sources.json), 발췌 구간과 처리 내역을 함께 둡니다.
- [Studio 사진 156장](../../references/README.md)은 주제별로 분류한 참고용 자료입니다. Wikimedia Commons에서 받은 960px JPEG를 그대로 보존하며 [사진별 이용 조건](../../references/terrain.json)을 따릅니다. CC BY와 CC BY-SA는 해당 사진에 적용됩니다. 원본과 가공 표고 자료의 출처, 면책과 재전달 의무는 [자료 고지](../../../examples/studio/worlds/relief/NOTICE.txt)에 있습니다.
- [잠금 파일](../../../package-lock.json)에 npm 아카이브 주소, 무결성 해시와 플랫폼별 선택 패키지가 있습니다. 아래는 설치 대상의 합집합입니다. 같은 이름과 버전은 한 줄로 합칩니다.
- [Electron 45.7.0](https://github.com/electron/electron/releases/tag/v45.7.0)의 공식 호스트용 바이너리, MIT 고지와 Chromium의 개별 라이선스 문서를 유지합니다. 독립 실행 폴더와 ASAR에는 [번들에 들어가는 패키지의 원문 고지](../../../scripts/notices.mjs)가 들어갑니다. 코어 tarball에는 표고 자료, Zod, jsonc-parser, temporal-polyfill과 그 의존성의 고지를 넣습니다.
- [언어 서버](../tools/language-server.ko.md)는 Microsoft의 vscode-languageserver와 문서·프로토콜 처리 모듈을 실행 파일에 묶습니다. 해당 패키지의 MIT 라이선스와 제3자 고지는 코어 tarball의 THIRD-PARTY-NOTICES.txt에 들어갑니다.
- [시간 모듈과 게임 데이터](../language/time-and-data.ko.md)는 Everfense의 TypeScript 시간 구현과 Go 도구, SDK를 사용합니다. 시간대는 Go 1.26.3의 IANA tzdata 2025c를 따릅니다. 게임 데이터의 Go 의존성은 [모듈 정의](../../../tools/game-data/go.mod)와 [체크섬](../../../tools/game-data/go.sum)에 고정합니다.
- 기존 브라우저 테스트에는 [Chromium](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) 156.0.8078.79를 사용했습니다. BSD 계열 라이선스와 구성요소별 고지가 적용됩니다.
- 기존 카메라 검사에는 시스템에 설치된 [FFmpeg와 ffprobe](https://ffmpeg.org/legal.html) 7.1.5의 GPL 2.0 이상 빌드와 [libx264](https://www.videolan.org/developers/x264.html) 0.164.3108을 사용했습니다. 별도 테스트 브라우저와 영상 인코더를 엔진 패키지에 넣지 않습니다.
- [고산 초지 검사](../../features/ta/alpine-guide.ko.md)에서는 기기에 설치된 Google Chrome 157.0.8103.81과 FFmpeg 및 ffprobe 8.0.1을 사용했습니다. [현장 사진 3장](../../references/alpine/README.md)은 별도 비교용이며 앱의 재질로 쓰이지 않습니다.
- 이 문서는 `npm run dependencies`로 다시 만듭니다. 엔진 자체는 사설 프로젝트이며 공개 배포 라이선스를 부여하지 않았습니다.

| 패키지와 출처 | 고정 버전 | 용도 | 라이선스 |
|---|---|---|---|
| [@dimforge/rapier3d-compat](https://www.npmjs.com/package/@dimforge/rapier3d-compat/v/0.12.0) | 0.12.0 | 개발·빌드 | Apache-2.0 |
| [@electron-internal/extract-zip](https://www.npmjs.com/package/@electron-internal/extract-zip/v/1.0.11) | 1.0.11 | 간접 개발 | MIT |
| [@electron/asar](https://www.npmjs.com/package/@electron/asar/v/4.3.4) | 4.3.4 | 개발·빌드 | MIT |
| [@electron/get](https://www.npmjs.com/package/@electron/get/v/5.1.0) | 5.1.0 | 간접 개발 | MIT |
| [@esbuild/aix-ppc64](https://www.npmjs.com/package/@esbuild/aix-ppc64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/android-arm64](https://www.npmjs.com/package/@esbuild/android-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/android-arm](https://www.npmjs.com/package/@esbuild/android-arm/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/android-x64](https://www.npmjs.com/package/@esbuild/android-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/darwin-arm64](https://www.npmjs.com/package/@esbuild/darwin-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/darwin-x64](https://www.npmjs.com/package/@esbuild/darwin-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/freebsd-arm64](https://www.npmjs.com/package/@esbuild/freebsd-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/freebsd-x64](https://www.npmjs.com/package/@esbuild/freebsd-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-arm64](https://www.npmjs.com/package/@esbuild/linux-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-arm](https://www.npmjs.com/package/@esbuild/linux-arm/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-ia32](https://www.npmjs.com/package/@esbuild/linux-ia32/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-loong64](https://www.npmjs.com/package/@esbuild/linux-loong64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-mips64el](https://www.npmjs.com/package/@esbuild/linux-mips64el/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-ppc64](https://www.npmjs.com/package/@esbuild/linux-ppc64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-riscv64](https://www.npmjs.com/package/@esbuild/linux-riscv64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-s390x](https://www.npmjs.com/package/@esbuild/linux-s390x/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/linux-x64](https://www.npmjs.com/package/@esbuild/linux-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/netbsd-arm64](https://www.npmjs.com/package/@esbuild/netbsd-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/netbsd-x64](https://www.npmjs.com/package/@esbuild/netbsd-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/openbsd-arm64](https://www.npmjs.com/package/@esbuild/openbsd-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/openbsd-x64](https://www.npmjs.com/package/@esbuild/openbsd-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/openharmony-arm64](https://www.npmjs.com/package/@esbuild/openharmony-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/sunos-x64](https://www.npmjs.com/package/@esbuild/sunos-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/win32-arm64](https://www.npmjs.com/package/@esbuild/win32-arm64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/win32-ia32](https://www.npmjs.com/package/@esbuild/win32-ia32/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@esbuild/win32-x64](https://www.npmjs.com/package/@esbuild/win32-x64/v/0.28.2) | 0.28.2 | 간접 개발 | MIT |
| [@fontsource-variable/inter](https://www.npmjs.com/package/@fontsource-variable/inter/v/5.3.1) | 5.3.1 | 런타임 | OFL-1.1 |
| [@fontsource/ibm-plex-mono](https://www.npmjs.com/package/@fontsource/ibm-plex-mono/v/5.3.2) | 5.3.2 | 런타임 | OFL-1.1 |
| [@isaacs/nonrecursive-glob-match](https://www.npmjs.com/package/@isaacs/nonrecursive-glob-match/v/1.1.0) | 1.1.0 | 간접 개발 | BlueOak-1.0.0 |
| [@noble/hashes](https://www.npmjs.com/package/@noble/hashes/v/2.5.1) | 2.5.1 | 런타임 | MIT |
| [@oxc-project/types](https://www.npmjs.com/package/@oxc-project/types/v/0.161.0) | 0.161.0 | 간접 개발 | MIT |
| [@rolldown/binding-android-arm-eabi](https://www.npmjs.com/package/@rolldown/binding-android-arm-eabi/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-android-arm64](https://www.npmjs.com/package/@rolldown/binding-android-arm64/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-darwin-arm64](https://www.npmjs.com/package/@rolldown/binding-darwin-arm64/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-darwin-x64](https://www.npmjs.com/package/@rolldown/binding-darwin-x64/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-freebsd-x64](https://www.npmjs.com/package/@rolldown/binding-freebsd-x64/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-linux-arm-gnueabihf](https://www.npmjs.com/package/@rolldown/binding-linux-arm-gnueabihf/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-linux-arm64-gnu](https://www.npmjs.com/package/@rolldown/binding-linux-arm64-gnu/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-linux-arm64-musl](https://www.npmjs.com/package/@rolldown/binding-linux-arm64-musl/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-linux-ppc64-gnu](https://www.npmjs.com/package/@rolldown/binding-linux-ppc64-gnu/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-linux-s390x-gnu](https://www.npmjs.com/package/@rolldown/binding-linux-s390x-gnu/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-linux-x64-gnu](https://www.npmjs.com/package/@rolldown/binding-linux-x64-gnu/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-linux-x64-musl](https://www.npmjs.com/package/@rolldown/binding-linux-x64-musl/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-openharmony-arm64](https://www.npmjs.com/package/@rolldown/binding-openharmony-arm64/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-wasm32-wasi](https://www.npmjs.com/package/@rolldown/binding-wasm32-wasi/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-win32-arm64-msvc](https://www.npmjs.com/package/@rolldown/binding-win32-arm64-msvc/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/binding-win32-x64-msvc](https://www.npmjs.com/package/@rolldown/binding-win32-x64-msvc/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [@rolldown/pluginutils](https://www.npmjs.com/package/@rolldown/pluginutils/v/1.1.2) | 1.1.2 | 간접 개발 | MIT |
| [@tweenjs/tween.js](https://www.npmjs.com/package/@tweenjs/tween.js/v/23.1.3) | 23.1.3 | 간접 개발 | MIT |
| [@types/node](https://www.npmjs.com/package/@types/node/v/24.19.5) | 24.19.5 | 개발·빌드 | MIT |
| [@types/node](https://www.npmjs.com/package/@types/node/v/26.6.12) | 26.6.12 | 개발·빌드 | MIT |
| [@types/pngjs](https://www.npmjs.com/package/@types/pngjs/v/6.0.5) | 6.0.5 | 개발·빌드 | MIT |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom/v/19.3.0) | 19.3.0 | 개발·빌드 | MIT |
| [@types/react-reconciler](https://www.npmjs.com/package/@types/react-reconciler/v/0.34.1) | 0.34.1 | 개발·빌드 | MIT |
| [@types/react](https://www.npmjs.com/package/@types/react/v/19.3.3) | 19.3.3 | 개발·빌드 | MIT |
| [@types/stats.js](https://www.npmjs.com/package/@types/stats.js/v/0.17.4) | 0.17.4 | 간접 개발 | MIT |
| [@types/three](https://www.npmjs.com/package/@types/three/v/0.187.0) | 0.187.0 | 개발·빌드 | MIT |
| [@types/webxr](https://www.npmjs.com/package/@types/webxr/v/0.5.24) | 0.5.24 | 간접 개발 | MIT |
| [@typescript/typescript-aix-ppc64](https://www.npmjs.com/package/@typescript/typescript-aix-ppc64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-darwin-arm64](https://www.npmjs.com/package/@typescript/typescript-darwin-arm64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-darwin-x64](https://www.npmjs.com/package/@typescript/typescript-darwin-x64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-freebsd-arm64](https://www.npmjs.com/package/@typescript/typescript-freebsd-arm64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-freebsd-x64](https://www.npmjs.com/package/@typescript/typescript-freebsd-x64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-arm64](https://www.npmjs.com/package/@typescript/typescript-linux-arm64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-arm](https://www.npmjs.com/package/@typescript/typescript-linux-arm/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-loong64](https://www.npmjs.com/package/@typescript/typescript-linux-loong64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-mips64el](https://www.npmjs.com/package/@typescript/typescript-linux-mips64el/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-ppc64](https://www.npmjs.com/package/@typescript/typescript-linux-ppc64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-riscv64](https://www.npmjs.com/package/@typescript/typescript-linux-riscv64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-s390x](https://www.npmjs.com/package/@typescript/typescript-linux-s390x/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-linux-x64](https://www.npmjs.com/package/@typescript/typescript-linux-x64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-netbsd-arm64](https://www.npmjs.com/package/@typescript/typescript-netbsd-arm64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-netbsd-x64](https://www.npmjs.com/package/@typescript/typescript-netbsd-x64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-openbsd-arm64](https://www.npmjs.com/package/@typescript/typescript-openbsd-arm64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-openbsd-x64](https://www.npmjs.com/package/@typescript/typescript-openbsd-x64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-sunos-x64](https://www.npmjs.com/package/@typescript/typescript-sunos-x64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-win32-arm64](https://www.npmjs.com/package/@typescript/typescript-win32-arm64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@typescript/typescript-win32-x64](https://www.npmjs.com/package/@typescript/typescript-win32-x64/v/7.0.2) | 7.0.2 | 간접 개발 | Apache-2.0 |
| [@vitejs/plugin-react](https://www.npmjs.com/package/@vitejs/plugin-react/v/6.3.1) | 6.3.1 | 개발·빌드 | MIT |
| [ajv](https://www.npmjs.com/package/ajv/v/8.17.1) | 8.17.1 | 개발·빌드 | MIT |
| [balanced-match](https://www.npmjs.com/package/balanced-match/v/4.0.4) | 4.0.4 | 간접 개발 | MIT |
| [brace-expansion](https://www.npmjs.com/package/brace-expansion/v/5.1.4) | 5.1.4 | 간접 개발 | MIT |
| [csstype](https://www.npmjs.com/package/csstype/v/3.2.4) | 3.2.4 | 간접 | MIT |
| [debug](https://www.npmjs.com/package/debug/v/4.4.3) | 4.4.3 | 간접 개발 | MIT |
| [detect-libc](https://www.npmjs.com/package/detect-libc/v/2.1.2) | 2.1.2 | 간접 개발 | Apache-2.0 |
| [electron](https://www.npmjs.com/package/electron/v/45.7.0) | 45.7.0 | 개발·빌드 | MIT |
| [env-paths](https://www.npmjs.com/package/env-paths/v/3.0.0) | 3.0.0 | 간접 개발 | MIT |
| [esbuild](https://www.npmjs.com/package/esbuild/v/0.28.2) | 0.28.2 | 개발·빌드 | MIT |
| [fast-deep-equal](https://www.npmjs.com/package/fast-deep-equal/v/3.1.3) | 3.1.3 | 간접 개발 | MIT |
| [fast-uri](https://www.npmjs.com/package/fast-uri/v/3.1.9) | 3.1.9 | 간접 개발 | BSD-3-Clause |
| [fdir](https://www.npmjs.com/package/fdir/v/6.5.0) | 6.5.0 | 간접 개발 | MIT |
| [fflate](https://www.npmjs.com/package/fflate/v/0.8.4) | 0.8.4 | 간접 개발 | MIT |
| [fsevents](https://www.npmjs.com/package/fsevents/v/2.3.3) | 2.3.3 | 간접 개발 | MIT |
| [glob](https://www.npmjs.com/package/glob/v/14.0.9) | 14.0.9 | 간접 개발 | BlueOak-1.0.0 |
| [graceful-fs](https://www.npmjs.com/package/graceful-fs/v/4.2.12) | 4.2.12 | 간접 개발 | BlueOak-1.0.0 |
| [json-schema-traverse](https://www.npmjs.com/package/json-schema-traverse/v/1.0.0) | 1.0.0 | 간접 개발 | MIT |
| [jsonc-parser](https://www.npmjs.com/package/jsonc-parser/v/3.3.1) | 3.3.1 | 런타임 | MIT |
| [lightningcss-android-arm64](https://www.npmjs.com/package/lightningcss-android-arm64/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-darwin-arm64](https://www.npmjs.com/package/lightningcss-darwin-arm64/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-darwin-x64](https://www.npmjs.com/package/lightningcss-darwin-x64/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-freebsd-x64](https://www.npmjs.com/package/lightningcss-freebsd-x64/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-linux-arm-gnueabihf](https://www.npmjs.com/package/lightningcss-linux-arm-gnueabihf/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-linux-arm64-gnu](https://www.npmjs.com/package/lightningcss-linux-arm64-gnu/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-linux-arm64-musl](https://www.npmjs.com/package/lightningcss-linux-arm64-musl/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-linux-x64-gnu](https://www.npmjs.com/package/lightningcss-linux-x64-gnu/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-linux-x64-musl](https://www.npmjs.com/package/lightningcss-linux-x64-musl/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-win32-arm64-msvc](https://www.npmjs.com/package/lightningcss-win32-arm64-msvc/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss-win32-x64-msvc](https://www.npmjs.com/package/lightningcss-win32-x64-msvc/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lightningcss](https://www.npmjs.com/package/lightningcss/v/1.33.0) | 1.33.0 | 간접 개발 | MPL-2.0 |
| [lru-cache](https://www.npmjs.com/package/lru-cache/v/11.6.0) | 11.6.0 | 간접 개발 | BlueOak-1.0.0 |
| [lucide-react](https://www.npmjs.com/package/lucide-react/v/1.91.0) | 1.91.0 | 런타임 | ISC, 일부 Feather 아이콘 MIT |
| [meshoptimizer](https://www.npmjs.com/package/meshoptimizer/v/1.1.1) | 1.1.1 | 개발·빌드 | MIT |
| [minimatch](https://www.npmjs.com/package/minimatch/v/11.0.12) | 11.0.12 | 간접 개발 | BlueOak-1.0.0 |
| [minipass](https://www.npmjs.com/package/minipass/v/7.1.3) | 7.1.3 | 간접 개발 | BlueOak-1.0.0 |
| [ms](https://www.npmjs.com/package/ms/v/2.1.3) | 2.1.3 | 간접 개발 | MIT |
| [nanoid](https://www.npmjs.com/package/nanoid/v/3.3.20) | 3.3.20 | 간접 개발 | MIT |
| [napi-windows-process-start-time](https://www.npmjs.com/package/napi-windows-process-start-time/v/0.1.0) | 0.1.0 | 간접 개발 | MIT |
| [path-scurry](https://www.npmjs.com/package/path-scurry/v/3.0.3) | 3.0.3 | 간접 개발 | BlueOak-1.0.0 |
| [picocolors](https://www.npmjs.com/package/picocolors/v/1.1.1) | 1.1.1 | 간접 개발 | ISC |
| [picomatch](https://www.npmjs.com/package/picomatch/v/4.0.7) | 4.0.7 | 간접 개발 | MIT |
| [playwright-core](https://www.npmjs.com/package/playwright-core/v/1.66.0) | 1.66.0 | 간접 개발 | Apache-2.0 |
| [playwright](https://www.npmjs.com/package/playwright/v/1.66.0) | 1.66.0 | 개발·빌드 | Apache-2.0 |
| [pngjs](https://www.npmjs.com/package/pngjs/v/7.0.0) | 7.0.0 | 개발·빌드 | MIT |
| [postcss](https://www.npmjs.com/package/postcss/v/8.5.35) | 8.5.35 | 간접 개발 | MIT |
| [prettier](https://www.npmjs.com/package/prettier/v/3.10.2) | 3.10.2 | 개발·빌드 | MIT |
| [progress](https://www.npmjs.com/package/progress/v/2.0.3) | 2.0.3 | 간접 개발 | MIT |
| [react-dom](https://www.npmjs.com/package/react-dom/v/19.3.1) | 19.3.1 | 런타임 | MIT |
| [react-reconciler](https://www.npmjs.com/package/react-reconciler/v/0.34.0) | 0.34.0 | 런타임 | MIT |
| [react](https://www.npmjs.com/package/react/v/19.3.1) | 19.3.1 | 런타임 | MIT |
| [require-from-string](https://www.npmjs.com/package/require-from-string/v/2.0.2) | 2.0.2 | 간접 개발 | MIT |
| [rolldown](https://www.npmjs.com/package/rolldown/v/1.4.0) | 1.4.0 | 간접 개발 | MIT |
| [scheduler](https://www.npmjs.com/package/scheduler/v/0.28.0) | 0.28.0 | 간접 | MIT |
| [semver](https://www.npmjs.com/package/semver/v/7.8.6) | 7.8.6 | 간접 개발 | ISC |
| [source-map-js](https://www.npmjs.com/package/source-map-js/v/1.3.0) | 1.3.0 | 간접 개발 | BSD-3-Clause |
| [sumchecker](https://www.npmjs.com/package/sumchecker/v/3.0.1) | 3.0.1 | 간접 개발 | Apache-2.0 |
| [temporal-polyfill](https://www.npmjs.com/package/temporal-polyfill/v/1.0.8) | 1.0.8 | 런타임 | MIT |
| [temporal-spec](https://www.npmjs.com/package/temporal-spec/v/1.0.1) | 1.0.1 | 간접 | Apache-2.0 |
| [temporal-utils](https://www.npmjs.com/package/temporal-utils/v/1.0.4) | 1.0.4 | 간접 | MIT |
| [three](https://www.npmjs.com/package/three/v/0.187.0) | 0.187.0 | 런타임 | MIT |
| [tinyglobby](https://www.npmjs.com/package/tinyglobby/v/0.2.17) | 0.2.17 | 간접 개발 | MIT |
| [tsx](https://www.npmjs.com/package/tsx/v/4.23.15) | 4.23.15 | 개발·빌드 | MIT |
| [typescript](https://www.npmjs.com/package/typescript/v/7.0.2) | 7.0.2 | 개발·빌드 | Apache-2.0 |
| [undici-types](https://www.npmjs.com/package/undici-types/v/7.24.6) | 7.24.6 | 간접 개발 | MIT |
| [undici-types](https://www.npmjs.com/package/undici-types/v/8.9.0) | 8.9.0 | 간접 개발 | MIT |
| [undici](https://www.npmjs.com/package/undici/v/7.30.5) | 7.30.5 | 간접 개발 | MIT |
| [vite](https://www.npmjs.com/package/vite/v/8.4.2) | 8.4.2 | 개발·빌드 | MIT |
| [vscode-jsonrpc](https://www.npmjs.com/package/vscode-jsonrpc/v/10.0.2) | 10.0.2 | 간접 개발 | MIT |
| [vscode-languageserver-protocol](https://www.npmjs.com/package/vscode-languageserver-protocol/v/3.18.7) | 3.18.7 | 간접 개발 | MIT |
| [vscode-languageserver-textdocument](https://www.npmjs.com/package/vscode-languageserver-textdocument/v/1.0.16) | 1.0.16 | 개발·빌드 | MIT |
| [vscode-languageserver-types](https://www.npmjs.com/package/vscode-languageserver-types/v/3.18.6) | 3.18.6 | 간접 개발 | MIT |
| [vscode-languageserver](https://www.npmjs.com/package/vscode-languageserver/v/11.0.2) | 11.0.2 | 개발·빌드 | MIT |
| [ws](https://www.npmjs.com/package/ws/v/8.23.4) | 8.23.4 | 개발·빌드 | MIT |
| [yaml](https://www.npmjs.com/package/yaml/v/2.9.1) | 2.9.1 | 런타임 | ISC |
| [zod](https://www.npmjs.com/package/zod/v/4.6.7) | 4.6.7 | 런타임 | MIT |
