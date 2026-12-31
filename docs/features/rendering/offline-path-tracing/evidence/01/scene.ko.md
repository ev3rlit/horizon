# 01 · 공간 스캔의 세 구도와 F 전환

[측정 코드](scene.mjs) · [원시 결과](scene.json) · [기준 촬영과 시험 A~J](../../../offline-path-tracing.ko.md#acceptance)

**F를 누르면 장면 원본도 바뀐다.** 세 구도 모두 형상과 표면 프로그램, 카메라 노출, 그림자와 표시 처리가 함께 바뀐다. 기존의 두 결과로는 경로 추적만으로 얻은 차이를 측정할 수 없다.

## 재현

저장소 루트, `489a4c71` 작업 폴더, Node.js 22.16.0에서 실행했다. 앞의 두 명령은 공개 호스트 사용법과 타 예제의 호출 위치를 찾는다. 마지막 명령은 현재 예제 소스와 공개 호스트에서 계측한 결과를 보존본과 비교한다.

```sh
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/host#createRenderer'
node --import tsx packages/cli/src/main.ts describe example basalt-reach@default --json --read-only |
  node skills/everlight/scripts/brief.mjs --api '@everlight/rendering/host#createRenderer'
set -o pipefail
dir=docs/features/rendering/offline-path-tracing/evidence/01
node --import tsx "$dir/scene.mjs" | diff -u "$dir/scene.json" -
```

`scene.json`의 `sourceSha256`은 예제 원본 8개, `inventoryRows`는 두 장면의 일반·고화질 월드와 문서, `captures`는 각 촬영의 크기·쿼리·위치·회전·화각·노출과 언어별 패스 목록이다. 파일·배열의 바이트 차이는 실행 조건과 함께 해석한다. 해시는 작업 재개에 필요한 모든 외부 입력을 포함하지 않는다.

## 입력과 카메라 · A·H·I

[독립 실행본](../../../../../../examples/rendering/spatial-scan/main.tsx)과 [에디터](../../../../../../packages/editor/src/main.tsx#L163)가 같은 [SpatialScan](../../../../../../examples/rendering/spatial-scan/project.tsx#L10)을 연다. `view`와 `detail`로 [scans](../../../../../../examples/rendering/spatial-scan/scans.ts)에서 구도를 고른다. 아래 표는 위상 0.64, 7.68초, 정지, 이동과 회전 조작 0, 줌·신호 강도·밀도·태양 방향 1이다. F를 전환해도 위치·회전·화각은 같은 크기에서 유지된다.

| view / detail | 크기 | 정지 카메라 위치(m) | 세로 화각(rad) / near(m) | 위상과 이동을 0에서 재생한 7.68초의 위치(m) |
| --- | --- | --- | --- | --- |
| 1 / 0 구조물 | 1024×1536 | (0, 0, 0) | 1.3065 / 0.08 | (0, 2.578757, 0) |
| 2 / 0 사막 | 1939×811 | (0, 4.15, 62) | 0.6 / 0.1 | (0, 4.15, 60.887063) |
| 2 / 1 사막 근접 | 950×1330 | (4.815902, 10.9, 25.041108) | 0.94 / 0.1 | (4.815902, 10.9, 24.136281) |

[재생 루프](../../../../../../examples/rendering/spatial-scan/project.tsx#L166)는 `phase`와 `travel`을 각각 1과 2를 주기로 진행하고, 카메라에 `sin(π × travel)`을 넘긴다. 정지 촬영에서 위상만 0.64로 열면 이동값은 0이다. 마지막 열은 같은 경과 시간을 식에 넣어 실제 카메라 함수로 계산한 대조값이다. 역순 탐색 시에도 시각과 카메라를 함께 고정해야 한다. 화면 크기는 실제 캔버스 출력 픽셀 값이며, [브라우저의 픽셀 비율과 면적 상한](../../../../../../examples/rendering/spatial-scan/project.tsx#L178)도 확인해야 한다.

## 월드와 문서 · A·B·C·G·J

[F 입력](../../../../../../examples/rendering/spatial-scan/project.tsx#L46)은 재생을 멈추고 모드를 바꾼다. [모드별 뷰 갱신](../../../../../../examples/rendering/spatial-scan/project.tsx#L195)은 같은 장치에 `world(film)`과 `document` 또는 `film`을 함께 넘긴다. 각 월드의 `revision`은 1 → 2로 바뀐다. 아래 수량은 배치 전 메시 목록과 인스턴스가 참조하는 전체 삼각형 수다. 가시성 판정과 GPU 제출 후 수량은 별도다.

| 일반 → 고화질 | 메시 | 인스턴스 | 메시당 한 번씩 더한 삼각형 | 배치 후 삼각형 | 표면 행 / 광원 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [구조물](../../../../../../examples/rendering/spatial-scan/structure.ts#L86) | 18 → 18 | 2,503 → 3,947 | 9,350 → 16,014 | 39,504 → 87,168 | 양쪽 15 / 0 |
| [사막](../../../../../../examples/rendering/spatial-scan/desert.ts#L165) | 9 → 11 | 194 → 1,594 | 263,534 → 1,158,362 | 453,558 → 1,980,498 | 양쪽 8 / 0 |

- 구조물의 `pipe`는 56 → 144개 삼각형이다. 사막은 모래 높이 함수와 표면 격자, 외장 양쪽(144 → 1,328개), 중앙 틈(box → arcLamp)이 바뀌고 파편 1,400개가 추가된다. 기존 월드에는 하늘·대기 대용 인스턴스도 한 개씩 있다. 제안서 §5.6의 이관 예시는 이를 제외한다.
- 네 문서는 `render.serialize → parse` 후 각각 해시가 같다. 모든 표면이 한 [survey 프로그램](../../../../../../examples/rendering/spatial-scan/render.ts#L184)을 가리키고 재질 그래프는 없다. [material.surface](../../../../../../examples/rendering/spatial-scan/render.ts#L80)의 출력은 HDR 색과 알파다. 음수 알파는 버리며 고화질에서 양수 알파는 접촉 음영 적용 여부로 쓰인다. 저장한 셰이더에서 반사율·거칠기·발광을 독립 채널로 읽을 수 없다.
- [부유체](../../../../../../examples/rendering/spatial-scan/filmSurfaces.ts#L250)는 UV에 저장한 모서리·마감 정보와 월드 위치, 화면 미분을 조합하고 태양·보조광·하늘·틈 주변의 금빛을 색에 더한다. `reflected`는 [지면에서 계산한 거리 기반 항](../../../../../../examples/rendering/spatial-scan/filmSurfaces.ts#L243)이다. 틈의 기하를 가린 뒤 이웃 면의 간접광이 줄어드는지는 이 항으로 판정할 수 없다.
- [철망 구멍](../../../../../../examples/rendering/spatial-scan/filmSurfaces.ts#L79)은 화면 조각을 버려 만든다. [태양 깊이 패스](../../../../../../examples/rendering/spatial-scan/film.ts#L57)는 위치와 종류만 읽어 철망 종류 3을 통과시킨다. 그 구멍을 같은 식으로 검사하지 않는다. P2에서 1차·그림자·반사 광선의 피복을 대조할 반례다.

## 표본과 신호 · D·E·F·I

[호스트 입력](../../../../../../examples/rendering/spatial-scan/render.ts#L24)은 시각에서 이미 계산한 위상과 표본 번호를 따로 받는다. 표본 0 → 1에서 위상은 0.64로 고정되고 픽셀 오프셋은 (0, −1/6) → (−1/4, 1/6)로 바뀐다. 태양 원판의 표본 위치도 달라진다. 생성한 입력과 실제 소비를 구분해야 한다. 일반 모드에서는 `scan.geometry`가 이 오프셋을 사용하지 않는다.

- [구조물](../../../../../../examples/rendering/spatial-scan/filmSurfaces.ts#L50)은 (0, 72, −60)을 중심으로 y 차이에 0.66을 곱한 뒤 길이를 108로 나눈다. [사막](../../../../../../examples/rendering/spatial-scan/filmSurfaces.ts#L202)은 수평 거리를 64로 나눈다. 반경 80 m와 세로 가중치 1의 `analyticalDistancesM`는 제안서의 식으로 구한 기대값이다. 현행 UI에서 이 변형의 화면을 출력한 결과는 없다.
- [눈금 세 개](../../../../../../examples/rendering/spatial-scan/desert.ts#L270)는 제작할 때 수평 거리 / 64를 `extra.y`에 저장해 [파동 입력](../../../../../../examples/rendering/spatial-scan/filmSurfaces.ts#L282)으로 쓴다. mark0·1·2 순서로 중심선이 도달하는 시각은 4.838599·2.160892·6.284635초다. 지면 반경만 80으로 바꾸고 눈금 행을 재사용하면 기대값 3.870879·1.728713·5.027708초와 달라진다. 중심선 도착과 화면에서 부드럽게 켜지는 임계 시각을 구분해야 한다.
- [일반 표시](../../../../../../examples/rendering/spatial-scan/render.ts#L131)는 밝은 부분과 렌즈 효과를 직접 합친다. [고화질](../../../../../../examples/rendering/spatial-scan/film.ts#L108)은 그림자·접촉 음영을 적용한 색을 `rgba16float`에 누적하고 128배와 그레인, 블룸·렌즈·AgX를 적용한다. [기본 노출](../../../../../../packages/rendering/src/scene/camera.ts#L6)은 f/16·ISO 100·1/125초, 고화질은 f/2·ISO 120·1/32초다. 고화질 [노출 배수](../../../../../../packages/rendering/src/features/post/tone.ts#L184)는 1/128이다. 일반 표시 셰이더는 기본 노출 배수를 직접 곱하지 않는다.
- 일반 → 고화질 표본 0·1 → 일반으로 갱신했을 때 세 촬영 모두 WGSL·GLSL 기록 장치에서 래스터 명령이 **3 → 18 → 18 → 3**개였다. 첫 일반 목록과 마지막 목록이 같았다. 화면 정지 때 기본 32회, 재생 때 1회인 [예제 누적](../../../../../../examples/rendering/spatial-scan/project.tsx#L176)과 경로 표본 수는 별개다. 저장·재개와 선형 광량 분해는 이번 기록으로 검증할 수 없다.

**02에서 결정할 항목**은 공통으로 고정할 형상과 표시 단계, 위상과 독립적인 카메라 이동의 저장 방식, 스캔 선의 광원 기여, 피복·변위와 미분의 표본 폭, 눈금의 좌표와 갱신 조건이다. 실제 WebGPU·WebGL 2의 픽셀·성능, 브라우저 키 입력, CPU 제품용 영상과 관객 시험은 이 CPU 검사 범위 밖이다.
