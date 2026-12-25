# 아이슬란드 지형 실습

촬영할 곳을 고르는 데에는 카메라를 돌릴 수 있는 구면 이미지가, 표면을 다듬는 데에는 같은 구도에서 한 값씩만 바꾼 화면이 유용하다. 지형 실습 폴더는 이 두 작업을 **같은 월드 파일**에 연결한다. 내려받은 자료가 있다면 폴더 전체를 풀고 `index.html`을 데스크톱 브라우저에서 연다.

## 한 번에 한 가지 비교하기

| 살펴볼 곳 | 기준이 되는 사진 | 한 가지만 바꿔 보기 | 움직이는 화면에서 확인할 것 |
|---|---|---|---|
| 강둑 | LAVA-01 | 이끼 피복을 줄이고 바위 위와 옆면 비교 | 걸을 때 전경의 돌과 먼 산의 이동 차이 |
| 검은 모래 해안 | SHORE-07 | 관찰실에서 Z를 누르고 물가의 전이 깊이를 0과 6 cm로 바꿔 보기 | 어느 시점까지 젖은 모래가 반사에 가려지는지 |
| 화산 고원 | FOLD-08 | 유문암 경사면에서 줄무늬의 강도만 변경 | 방향을 돌릴 때 골과 능선에 광물층이 이어지는지 |

## 사진의 빛을 지형에서 보기

**같은 계곡, 두 가지 날씨**에서 흰 원의 중앙은 사진을 원래 크기로 읽은 좌표다. 화면에 보이는 작은 그림을 다시 샘플링하지 않는다. 원을 누르면 사진 자료집에서 원본 페이지와 저작자를 찾을 수 있다. 옆의 엔진 이미지를 누르면 같은 사진으로 작업한 월드를 2,592×1,080으로 확인할 수 있다.

- [비구름 아래 이끼밭](../../references/worlds/rainline.json)에서 현무암의 옆면과 위를 번갈아 본다. 밝은 이끼색을 바꿔도 구름 그림자와 돌의 방향에 따라 밝기가 달라진다.
- [황새풀 습지](../../references/worlds/cottongrass.json)에서 가까운 흰 꽃, 수면의 반사와 그 뒤편의 안개를 비교한다. 이끼에 쓴 색은 주변 지표의 밝은 식생에 적용된다. 흰 꽃의 색은 잎과 꽃을 그리는 별도 셰이더가 결정한다.

[두 장면](photo-worlds.ko.md)은 같은 표고에서 서로 다른 지점을 골라 조명과 식생도 바꿨다. 사진 아래의 **이끼색 한 가지만 바꾼 전후 비교**를 펼쳐 분할선을 움직인다. `-before.json` 월드의 지형, 물, 구름과 카메라를 유지한 채 `terrain.high`를 바꿨다. 옆의 흑백 그림에는 어느 부분이 얼마나 달라지는지 나타냈다. **여름빛과 가을빛 강둑**에서는 같은 이끼 사진에서 붉은 부분을 골랐을 때의 결과도 볼 수 있다.

그 아래의 **빛을 받는 사면 찾기**에서는 지형과 카메라, 대기와 재질을 고정하고 태양이 있는 방향만 바꿨다. [구름 사이의 빛](../../references/worlds/cloudbreak.json)은 방위각 238°와 고도 20°를 쓴다. `cloudbreak-side.json`은 같은 위치에서 [직사광 예제](../../../examples/cloud-light.mjs)가 찾은 12°와 23°를 Studio에서 적용해 저장한 파일이다.

### 이끼색을 바꿨는데 얼마나 보일까

각 월드의 전후 PNG를 같은 위치에서 비교했다. 한 픽셀의 변화량 Δ는 각 채널에서 절대 차이를 구한 뒤 그중 최댓값을 고른 것이다. [차이 그림](../../../examples/studio/scripts/fieldkit/changes.mjs)은 어두운 영역의 작은 변화도 보이도록 밝기를 `255 × log₂(1 + Δ) / 8`로 정한다. 두 그림 모두 같은 눈금을 쓴다.

| 1,152×480, 8비트 sRGB | Δ가 4 이상인 픽셀 수 | 화면 비율 | 최대 Δ | 전체 RGB의 평균 절대 차이 |
|---|---:|---:|---:|---:|
| 비구름 아래 이끼밭 | 278,738 | 50.4% | 69 | 10.50 |
| 황새풀 습지 | 10,753 | 1.9% | 12 | 0.11 |

비구름 장면에서 바위 옆면은 어둡고 바위 윗면과 멀리 있는 언덕은 밝게 나타난다. 습지의 꽃과 수면은 대부분 검게 남는다. 사진에서 고른 색과 기준색 사이의 거리, 화면을 차지하는 재질과 조명이 모두 다르다. 이 수치는 조명과 톤 매핑까지 거친 **최종 화면에 나타난 변화**다. 화면의 이끼 피복률을 재거나 사람의 시각 역치를 예측하는 용도로 쓰지 않는다.

## 지역별로 살펴보기

상단에서는 지역을 선택한다. 기본 문서 다섯 개와 확장 문서 두 개는 각자 필요한 이미지와 데이터를 내장한다. 개별 문서만 다른 폴더로 가져가도 동작한다. 외부 출처 링크를 열 때는 인터넷 연결이 필요하다.

- [현장 사진](../../references/README.md)에서 촬영 조건과 저자, 라이선스를 확인한다. 두 장의 사진을 함께 띄워 비교할 수 있다. [사진의 색을 가져오는 방법](pigments.ko.md)으로 계절 차이도 시험할 수 있다.
- [지형 관찰실](terrain.ko.md)은 여덟 쌍의 고정 카메라 렌더를 분할선으로 비교한다. 각각의 A와 B를 월드로 저장하면 다시 직접 렌더링할 수 있다.
- [촬영 지도](scouting.ko.md)는 세 월드의 31개 구도를 제공한다. `worlds`에서 이름이 `-detail.json`으로 끝나는 세 파일은 지역마다 여섯 개의 추가 북마크와 세부 중심을 담고 있다. 원래 월드와 같은 구도라도 삼각형 분포가 달라져 표면에 작은 차이가 생긴다.
- [구면 카메라](panorama.ko.md)에서는 다섯 지점에서 시선을 돌려 보고 S로 새로운 카메라 구도를 저장한다. 위치를 이동하려면 저장한 JSON을 Studio로 가져간다.
- [시차 관찰실](motion.ko.md)은 연속 384프레임의 MP4와 지형 좌표를 연결한다. C가 화면에서 A보다 빠르게 움직이는 유문암 능선에서 **위치만 바꿀 때** 열을 비교한다.

확장 문서 [지형 단면](sections.ko.md)은 위 실습에서 나온 월드 15개와 구면 카메라에서 저장한 파일 다섯 개, 시차 관찰실에서 저장한 파일 네 개를 사용한다. 원하는 구도에서 시선과 수면, 산등성이가 만나는 위치를 잴 수 있다. 사진 모음이나 영상 없이도 단면 문서만 단독으로 열 수 있다.

**원경**에서는 선택한 지역의 32 km 지형에 바깥 산줄기를 더할 때 무엇이 바뀌는지 분할선으로 살핀다. [원경 월드](../studies/rendering/surround.ko.md)에서 `outer` 북마크를 열고 원경을 끄면 같은 카메라로 직접 비교할 수 있다.

[설산 횡단](crossing.ko.md)은 한 지역에서 21.12 km를 이동한다. 출발, 중간, 도착 사진을 눌러 해당 지점에서 비교를 시작할 수 있다. 시각, 시선과 조명이 같은 두 장을 겹쳐 놓고 지형에 배분된 삼각형이 화면에 주는 영향을 본다. 확대해서 볼 때는 왼쪽과 오른쪽의 능선, 협곡 바닥 경계에 주목한다. 흐릿한 원경이나 물 뒤에 가려진 부분은 계산상 오차가 큰 곳도 화면에서 거의 차이가 없을 수 있다.

사진은 Wikimedia Commons의 960픽셀 파생 JPEG다. `CREDITS.txt`와 각 사진 화면에 원본 링크와 사용 조건이 있다. 엔진으로 그린 장면에는 가공한 Copernicus 지표 표고와 Poly Haven 재질을 썼다. `NOTICE.txt`에 출처와 가공 방법이 있다. 지형은 실제 장소와 부분적으로 다르고 항법이나 측량에 쓸 수 없다.

## 엔진에서 열기

실습 폴더는 엔진 실행 파일과 별도로 제공된다. 저장소에서 빌드했다면 저장소 루트 아래에 `Everlight-Terrain` 폴더를 두고 다음처럼 연다.

```sh
npm run player -- --open=./Everlight-Terrain/worlds/03-krossa.json --frame=0 --gate
npm start -- --open=./Everlight-Terrain/worlds/rainline.json --bookmark=field --gate
npm run player -- --open=./Everlight-Terrain/worlds/cottongrass.json --bookmark=wind --gate
npm start -- --open=./Everlight-Terrain/worlds/04-stokksnes-detail.json --bookmark=vista-3 --gate
npm start -- --open=./Everlight-Terrain/worlds/riverbank-autumn.json --bookmark=view-1 --gate
npm start -- --open=./Everlight-Terrain/worlds/surround-krossa.json --bookmark=outer --gate
npm run player -- --open=./Everlight-Terrain/worlds/crossing-detail.json --frame=1056 --gate
```

독립 앱을 쓰면 Studio 창에 월드 JSON을 끌어 놓아도 된다. 강둑에서 조명과 안개를 바꾼 `riverbank-light.json`과 모래 해안에서 물가의 전이 깊이와 지형의 세부 중심을 바꾼 `black-sand.json`을 함께 넣었다. Player에서 **B**를 누르면 저장된 시점을 순회한다. Studio의 같은 단축키는 새 북마크를 추가한다. `SHA256SUMS.txt`에는 기본판 45개 또는 확장판 61개 파일의 해시가 있다. 확장판에서 월드는 15개에서 20개로 늘어난다.

## 같은 장면을 다시 그리는 순서

`rainline`과 `cottongrass`는 [사진 실습](../../../examples/studio/tests/photo-worlds.mjs)에서 스포이트로 측정한 색을 적용해 저장한다. `cloudbreak`의 두 번째 방향은 [조명 실습](../../../examples/studio/tests/light-desktop.mjs)에서 환경 패널의 방위각과 고도를 바꿔 저장한다. 기본 비교 해상도는 1,152×480이다. 두 실습 모두 실행 파일을 닫고 같은 JSON으로 독립 Player를 띄워 PNG를 비교한다.

[기준 출력 검사](../../../examples/studio/tests/field-reference.mjs)는 위에서 확인한 네 월드를 Chromium의 엔진 런타임에 전달한다. `field`를 불러서 같은 1,152×480 구도를 데스크톱과 비교한 다음 `Runtime.capture`의 `reference` 모드로 2,592×1,080을 새로 렌더링한다. 이후 같은 미리보기가 복원되는지 검사한다. 실습 폴더에는 이 고해상도 PNG가 들어간다. 실습 폴더를 조립할 때 월드, 미리보기와 기준 출력의 SHA-256을 함께 확인한다.

[배포용 앱의 검사](../studies/rendering/capture.ko.md#배포한-앱과-두-번째-렌더링-환경에서-같은-장면-얻기)에서 위 네 파일을 각각 Studio와 Player로 열고 **Shift+P**로 저장했다. 각 PNG는 실습 폴더의 기준 출력과 바이트 단위로 일치했다. [고해상도 출력 검증](../studies/rendering/capture.ko.md#재현-순서)에는 소프트웨어 백엔드에서 연결이 끊기던 사례를 고친 후 비교한 순서를 기록했다.

## 처음부터 실습 폴더 만들기

이 단계는 전체 회귀 검사와 추가 촬영을 함께 한다. 실습 파일을 쓰기 위해 이 작업을 다시 할 필요는 없다. 실제 GPU를 장착한 Apple Silicon Mac의 예시는 다음과 같다. Node.js 24 arm64, FFmpeg의 libx264와 ffprobe를 준비한다. 브라우저 검사는 개발 서버 포트를 공유하므로 명령을 순서대로 실행한다.

```sh
npm ci
npx playwright install chromium
npm --prefix examples/studio run verify:mac
export NATIVE_GPU=1
npm --prefix examples/studio run study
npm --prefix examples/studio run test:study
npm --prefix examples/studio run locations -- --scout --detail --ceiling=820
npm --prefix examples/studio run test:locations
npm --prefix examples/studio run test:visits
npm --prefix examples/studio run panorama -- --size=2048
npm --prefix examples/studio run test:panorama
npm --prefix examples/studio run test:panorama:desktop
npm --prefix examples/studio run reel -- --terrain
node examples/studio/scripts/motion.mjs
node examples/studio/tests/motion-images.mjs
node examples/studio/tests/motion.mjs
node examples/studio/tests/motion-player.mjs
node examples/studio/tests/photo-worlds.mjs
node examples/studio/tests/light-desktop.mjs
node examples/studio/tests/field-reference.mjs
node examples/studio/scripts/fieldkit.mjs
node examples/studio/tests/fieldkit.mjs
```

- `verify:mac`은 Mac 실기용 명령이다. 그 명령 안에서 설정한 환경 변수는 종료되면 사라진다. `export NATIVE_GPU=1`로 이어지는 브라우저 렌더링도 창을 열어 실행한다. 각 결과의 `device`에 실제로 선택된 장치와 API가 있다.
- 이 저장소에서 기록한 [검증 환경](../../records/terrain-verification.ko.md)은 Linux x64다. GPU가 없는 Linux에서는 X 서버를 준비하고 위의 `npm --prefix examples/studio run verify:mac`과 `export NATIVE_GPU=1` 두 줄을 차례로 `export SOFTWARE_GPU=1 GL=1`, `npm --prefix examples/studio run verify:software`로 바꾼다.
- H.264 디코더가 없는 Chromium 빌드에서는 시차 관찰실 재생 검사가 실패한다. 해당 코덱이 있는 Chrome을 설치했다면 macOS에서 `export CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`처럼 실행 파일 경로를 지정할 수 있다. 브라우저 버전이 바뀌면 측정 조건에도 기록한다.
- `verify` 단계에서 이미 단독 앱, 사진 자료집, 세 월드의 기준 캡처와 편집 결과를 만든다. 다른 앱을 켜서 시험 중인 파일을 함께 변경하지 않는다. 측정 중인 월드와 렌더링 경로를 동일하게 유지한다.
- [빌드 스크립트](../../../examples/studio/scripts/fieldkit.mjs)는 각 단계의 결과에서 월드 해시, 북마크와 경로를 확인하고 `artifacts/Everlight-Terrain`을 만든다. [오프라인 검사](../../../examples/studio/tests/fieldkit.mjs)는 파일을 로컬 출처로 공급하고 다른 출처의 네트워크 요청을 차단한다. 세 지역에서 다섯 문서를 차례로 열고 뒤로 돌아와 지역 선택이 복구되는지 검사한다.
- `artifacts/Everlight-Terrain` 폴더에서 macOS의 `shasum -a 256 -c SHA256SUMS.txt` 또는 Linux의 `sha256sum -c SHA256SUMS.txt`로 폴더 안의 파일을 대조한다. 브라우저와 GPU가 다른 컴퓨터에서 다시 렌더하면 새 해시가 생긴다.

### 현장 실습에 지형 단면과 설산 횡단 추가

위 단계가 끝난 뒤 기본판 월드로 [지형 단면](sections.ko.md)을 측정한다. [설산 횡단의 61쌍](crossing.ko.md#두-가지-지형-겹쳐-보기)을 먼저 그려 두고 다음을 실행한다.

```sh
node examples/studio/tests/section-player.mjs
node examples/studio/scripts/sections.mjs
node examples/studio/tests/sections.mjs
node examples/studio/tests/surround-views.mjs
node examples/studio/scripts/crossing-study.mjs
node examples/studio/tests/crossing-study.mjs
node examples/studio/scripts/fieldkit.mjs --highlands
node examples/studio/tests/fieldkit.mjs
```

비행의 모든 프레임을 그린 경우 `examples/studio/scripts/crossing-study.mjs`, `examples/studio/tests/crossing-study.mjs`, `examples/studio/scripts/fieldkit.mjs --highlands` 세 명령에 각각 `--movie`를 덧붙인다. 같은 폴더에 두 판을 번갈아 만들 때는 검사 목록에 적힌 파일만 배포한다.

Linux에서 기본판은 7개 창 너비와 18개 폴더 내 링크를 확인했다. 두 사진 위에 표시한 원의 위치가 실제 색을 고른 좌표와 일치하는지 검사하고 분할선 네 개를 옮겼다. 차이 그림 두 장은 원본 PNG로 다시 계산한 값과 픽셀별로 비교했다. 압축을 푼 뒤에도 검사 목록에 있는 45개 파일의 해시가 일치했다.

### 사진에서 직접 구도 고르기

[사진으로 구도 찾기](finder.ko.md)의 `node examples/studio/scripts/finder.mjs` 또는 `node examples/studio/scripts/finder.mjs --extended`가 끝난 뒤, 실습 폴더를 만들 때 `--finder`를 추가하면 **사진과 월드**에 구도 검색 링크가 생긴다. 사진 번호로 찾아가거나 직접 고른 사진으로 비슷한 명암의 3D 시점을 탐색할 수 있다. 사진을 검색한 뒤 저장한 월드는 첫 북마크 `finder`로 연다. `--finder`는 `--highlands`와 별개로 켤 수 있다.

```sh
node examples/studio/scripts/fieldkit.mjs --highlands --finder
node examples/studio/tests/fieldkit.mjs
```


`--highlands --finder` 구성에서 `index.html`의 링크 24개를 누르고 화면 너비 일곱 가지에서 레이아웃을 확인했다. 사진의 색 표본 두 곳과 분할선 다섯 개, 두 전후 차이 이미지, 검사 목록 62개 항목을 검증했다. `--movie`를 더할 때에도 같은 검사 목록 구조를 쓴다. `pages` 아래에 있는 설산 횡단 문서만 영상 재생이 포함된 판으로 바꾼다.

### 사진에 표시한 봉우리로 렌즈 찾기

[능선 맞추기](ridge.ko.md) 문서를 만든 뒤 패키지에 `--ridge`를 추가할 수 있다. `--finder`와 독립적으로 작동한다. 같은 지역의 3D 지형을 약 0.044° 간격으로 측정한 결과를 쓴다. 명암과 색으로 구도를 찾는 쪽에서는 꽃과 풀의 분포를 보고, 능선을 기준으로 찾는 쪽에서는 구름 사이로 보이는 봉우리의 모양과 각도를 살펴본다.

```sh
node examples/studio/scripts/ridge.mjs
node examples/studio/scripts/fieldkit.mjs --highlands --finder --ridge
node examples/studio/tests/fieldkit.mjs
```

세 예제의 실제 Player 캡처도 보고 싶다면 [패키지 검증 절차](ridge.ko.md#직접-빌드하고-검증하기)를 먼저 따른다. 그 후에 실습 폴더를 다시 만든다. `--movie`는 설산 횡단의 연속 재생을 별도로 넣는다.

능선 검색을 포함한 정지 비교판에서 25개 로컬 링크, 색 표본 2개, 비교 슬라이더 5개, 차이 이미지 2개와 파일 63개의 해시를 확인했다. 7가지 창 너비에서 문서 배치를 검사했다.
