# Krossá의 설산까지 한 번에 날아가기

[지형 단면](sections.ko.md)의 **설산 너머의 골짜기**에서 화면 중앙선을 따라 보이는 가장 먼 곳은 수평 거리로 21,123.37 m 앞이다. 카메라를 그 지점까지 보냈다. 강둑에서 이끼를 관찰한 것과 같은 32 km 정사각형 지형이다. 바깥에는 [폭 80 km의 원경](../studies/rendering/surround.ko.md)을 연결했다. [구름 밑면 높이](../studies/rendering/altitude.ko.md)는 1,320 m다. 두 월드의 촬영 조건이 같다.

## 같은 엔진으로 열기

```sh
npm ci
npm --prefix examples/studio run build
npm run player -- --open=./docs/references/worlds/crossing-detail.json --gate
```

2분의 비행을 담은 월드다. **Space**로 재생한다. **B**로 다음 북마크를 고르고 **F**로 경로에 돌아간다. 자유롭게 비행하다가 원하는 프레임으로 이동하려면 **J**를 누른다. Studio에서는 **참고 사진**을 열고 각 시점에 연결한 자료를 살펴본다.

```sh
npm start -- --open=./docs/references/worlds/crossing-detail.json --bookmark=crown --gate
npm run player -- --open=./docs/references/worlds/crossing.json --bookmark=arrival --gate
```

각 명령을 마치고 창을 닫은 뒤 다음 명령을 실행한다. 두 문서에 같은 카메라 경로와 북마크, 고도 함수, 바람, 태양과 안개를 저장했다. **삼각형을 더 촘촘하게 배치하는 위치**가 다르다.

| 시각 | 프레임 | 북마크 | 출발점에서의 수평 거리 | 참고 사진 |
|---|---:|---|---:|---|
| 0초 | 0 | `departure` | 0 m | MASS-01 |
| 24초 | 576 | `saddle` | 2,957 m | RIDGE-01 |
| 44초 | 1,056 | `crown` | 7,182 m | MASS-04 |
| 60초 | 1,440 | `lowland` | 10,562 m | RIVER-08 |
| 80초 | 1,920 | `ascent` | 14,786 m | GLACIER-01 |
| 100초 | 2,400 | `east` | 19,011 m | MIST-02 |
| 120초 | 2,880 | `arrival` | 21,123 m | GLACIER-04 |

[원래 배치](../../references/worlds/crossing.json)는 촬영 지도에서 저장한 여섯 전망의 지형을 쓴다. 중앙 지형에서 이 문서의 시작 카메라로 측정해야 단면의 195번 행과 일치한다. 끝점의 X, Z는 그 교점과 같고 눈의 높이는 그 지표보다 180 m 높다. [비행용 배치](../../references/worlds/crossing-detail.json)는 [경로를 고려해 정밀 지점을 다시 고른 결과](../studies/rendering/fit-terrain.ko.md)다. 같은 끝점에서 눈과 지표의 간격은 187.93 m다. 첫 구도에서 195번 행은 21.15 km, 가장 멀리 보이는 교점은 194번 행의 21.21 km로 바뀐다. 두 문서 모두 카메라 자체는 **21.12 km의 동일한 수평 경로**를 따른다.

## 카메라를 만드는 계산

[생성 예제](../../../examples/studio/scripts/crossing.mjs)는 `03-krossa.json`에서 출발해 [전망 탐색](scouting.ko.md)을 같은 후보 수와 범위로 다시 실행한다. 여섯 번째 전망을 고르고 원래 지표 메시와 중앙선 광선의 교점을 구한다. 가장 먼 교점까지 수평으로 직선을 따라가되 지나갈 산과 드러낼 경관을 보고 높이, 방위, 고도각과 수직 화각을 정했다.

출발과 도착에서 약 20초씩 속도를 바꾼다. 구간 안의 시간 비율이 u이면 목표 속도 비율을 `3u² − 2u³`로 놓는다. 양 끝에서 도함수가 0이고 적분은 `u³ − u⁴/2`다. 가속과 감속을 합한 40초는 순항 속도로 20초 이동한 거리와 같다.

```text
T = 120 s, R = 20 s, D = 21123.36962 m
V = D / (T − R)
전반부 거리 s(t) = V R (u³ − u⁴ / 2)       u = t / R
순항 거리   s(t) = V (t − R / 2)
후반부 거리 s(t) = D − s(T − t)
```

거리 함수를 2초마다 표본화하고 총 61개의 카메라 키를 저장한다. 시선의 방위는 회전 방향으로 연속된 각도로 보간한 뒤 주시점으로 바꿔 넣는다. 359°에서 1°로 갈 때 중간에 반대쪽을 보는 문제를 피할 수 있다. 실제 재생은 [엔진의 Hermite 곡선](../../../packages/engine/src/time.ts)을 거치므로 매 순간 위 식과 정확하게 일치하지 않는다. [실제 키에서 구한 수평 속도](../../measurements/v0.2.0/crossing-trajectory.json)는 약 0.14~211.57 m/s다. 눈 위치를 24 Hz로 뽑아 이은 3차원 경로는 21.25 km다. 항공 촬영을 염두에 두고 만든 가상의 경로다.

## 두 프레임 사이에 능선이 있을 때

초속 210 m라면 한 프레임에 8.75 m 전진한다. 24 Hz로만 검사할 때는 두 표본의 사이에 얇은 절벽이 들어올 수 있다. 이 비행은 XZ 평면 위에서 한 직선을 따르므로 [삼각형을 자른 단면](../../../examples/studio/tests/section-geometry.mjs)과 카메라의 곡선을 같은 수직 평면 안에서 다룰 수 있다.

[검사 코드](../../../examples/studio/tests/crossing.mjs)에서 카메라 키 한 구간의 시간을 0~1로 바꾼다. 수평 거리 s(u)와 높이 y(u)는 3차 다항식이다. 먼저 수평 속도의 최소가 양수인지 확인한다. 그다음 각 지형 선분과 겹치는 시간의 양 끝을 이분법으로 구한다. 지표가 `h = a s + b`일 때 높이 차이는 다음과 같다.

```text
g(u) = y(u) − a s(u) − b
```

g도 3차다. 구간의 양 끝과 그 안에서 도함수가 0이 되는 지점만 살피면 최소를 찾을 수 있다. 수면은 a = 0인 별도 선분으로 본다. [전망용 메시](../../measurements/v0.2.0/crossing-base.json)에서는 1,010개, [촬영용 메시](../../measurements/v0.2.0/crossing-trajectory.json)에서는 6,308개의 겹치는 구간을 검사했다. 두 경우 모두 가장 작은 연직 간격은 출발점의 28 m다.

이 검사는 발밑 지표와 수면을 대상으로 한다. 수직 절벽까지의 최단 3차원 거리나 식생·돌과의 접촉, 굽은 수평 경로의 연속 충돌을 판정하는 방법은 아니다.

## 회전 구간과 중앙 지형의 경계

북서쪽 설산에 가까워지면 32 km 지도 끝까지 남은 거리가 짧아진다. 처음에는 카메라를 돌리기 전에 화면에 절단면이 드러날 위험이 있었다. 원경을 추가한 뒤 이 경계는 중앙의 적응형 지형이 바깥의 고리와 만나는 지점이다. [경계 검사](../../../examples/studio/tests/crossing-edge.mjs)는 80~120초에서 1초 간격으로 시선을 잡는다. 시선 앞쪽의 수평 180°를 576개 방향으로 나눠 지도 끝에서 1 mm 안쪽의 지표나 수면을 투영한다. 화각 안에 있고 앞쪽 지표가 막지 않은 경우를 센다. 288개 방향으로도 검사해 표본 밀도에 따른 차이를 남겼다.

[촬영용 메시의 계산](../../measurements/v0.2.0/crossing-edge.json)에서 동쪽으로 늦게 회전하는 안은 가장 가까운 경계가 5.05 km까지 들어왔다. 동쪽으로 먼저 돌기 시작하면 7.96 km, 서쪽으로 돌아가면 19.23 km였다. 이 값들은 특정 시각과 방향에 보이는 **중앙 32 km 경계**까지의 거리다. 외곽 80 km 정사각형까지는 광선을 연장하지 않았다. 택한 경로는 동쪽으로 일찍 돌아간다. 지나온 골짜기와 설산의 밝은 면이 한 화면에 들어오도록 한 선택이다. 구름과 안개는 이음새가 눈에 띄는 정도를 바꾸므로 실제 프레임도 따로 확인한다.

## 렌더 원점이 바뀌는 순간

[좌표 정책](../../../packages/engine/src/policy.ts)은 각 축의 카메라 좌표를 8,192 m로 나누고 가장 가까운 정수로 반올림해 원점을 정한다. 큰 수에서 가까운 두 위치를 단정밀도로 뺄 때 소실되는 유효 자릿수를 줄이려는 선택이다. CPU는 원래의 월드 좌표를 평가하고 그리기 직전에 공통 원점을 뺀다. 경계의 양쪽에서 새로 반올림한 결과가 달라지면 풍경이 튈 수 있다.

통과 직전과 직후는 카메라가 초당 200 m 가까이 움직일 때도 있다. 이 두 프레임의 단순 차이로는 원점 변경의 영향을 분리하기 어렵다. [경계 검사](../../../examples/studio/tests/crossing-origin.mjs)는 두 프레임 사이에서 경계에 도달하는 시각을 이분법으로 구한다. 그 시각과 눈 위치를 고정한 상태에서 이전 원점, 다음 원점, 이전 원점 순으로 렌더링한다. 원점을 직접 지정하는 실험은 테스트가 열어 둔 렌더러에만 적용한다.

| 직후 프레임 | 통과한 평면 | 시각 s | 직전과 직후 평균 절대 차이 | 고정 구도의 평균 절대 차이 | 4 이상인 픽셀 | 최대 차이 |
|---:|---|---:|---:|---:|---:|---:|
| 146 | Z = 4,096 m | 6.075 | 8.38 | 0.0093 | 115 | 23 |
| 1,165 | X = 4,096 m | 48.517 | 9.45 | 0.0048 | 80 | 39 |
| 1,327 | Z = −4,096 m | 55.257 | 9.22 | 0.0058 | 78 | 28 |
| 2,401 | Z = −12,288 m | 100.038 | 13.83 | 0.0077 | 138 | 32 |

[평균](../../measurements/v0.2.0/crossing-origins.json)은 Linux x64의 SwiftShader WebGL 2에서 1,920×800, 8비트 RGB 채널 전체로 구했다. [차이가 두드러진 픽셀 수](../../measurements/v0.2.0/crossing-seams.json)는 한 픽셀의 세 채널 중 하나라도 4 이상인 경우를 센 값이다. 최대 138개는 1,536,000개 중 약 0.009%다. 네 구도 모두 고정 구도의 채널 차이 p99는 0이었고 원점을 되돌렸을 때 최대 차이도 0이었다. 평균이 작더라도 특정 픽셀은 바뀐다. 시간적으로 이어지는 영상의 경계 전후도 함께 봐야 한다.

## 재현하기

위 명령으로 빌드한 뒤 원본과 촬영용 경로를 새 파일로 만들려면 다음과 같이 실행한다. 파일이 이미 있으면 새 이름을 쓴다.

```sh
node examples/studio/scripts/crossing.mjs flight-route.json
node examples/studio/scripts/fit-terrain.mjs flight-route.json flight-detail.json --line
node examples/studio/tests/crossing.mjs flight-detail.json flight-route.json
node examples/studio/tests/fit-terrain.mjs flight-route.json flight-detail.json
node examples/studio/tests/crossing-edge.mjs flight-route.json flight-detail.json
```

두 파일 모두 중앙 지면과 바깥 산맥을 그린다. [원래 배치의 표본](../../measurements/v0.2.0/crossing-base.json)은 중앙 664,752면과 원경 77,070면, [촬영용](../../measurements/v0.2.0/crossing-trajectory.json)은 중앙 662,900면과 원경 77,048면이다. 지면 높이와 오차 측정에 쓰는 범위는 중앙이다.

촬영에는 Chromium, FFmpeg의 libx264와 ffprobe가 필요하다. [시퀀스 설명](sequence.ko.md)에서 소프트웨어와 실기 설정, 중단과 재개, 출력 크기를 확인한다. 아래는 저장소에 둔 두 파일을 사용한다. 전체 촬영 전에는 `--stride=96 --width=1152 --height=480`으로 4초에 한 장씩 따로 뽑아 확인할 수 있다.

```sh
npx playwright install chromium
npm run package:desktop
node examples/studio/tests/crossing.mjs docs/references/worlds/crossing-detail.json docs/references/worlds/crossing.json
node examples/studio/tests/crossing-origin.mjs docs/references/worlds/crossing-detail.json
node examples/studio/tests/crossing-seams.mjs
node examples/studio/scripts/sequence.mjs docs/references/worlds/crossing-detail.json artifacts/flight --mp4
node examples/studio/scripts/sequence.mjs docs/references/worlds/crossing-detail.json artifacts/arrival --start=2880
node examples/studio/tests/crossing-player.mjs
node examples/studio/tests/crossing-film.mjs
```

2분짜리 영상은 0~2,879번, 총 2,880장을 사용한다. 마지막 키인 2,880번은 120.000초이므로 별도 PNG로 그려 Player의 도착 북마크와 비교한다. `artifacts/flight/frames` 아래에는 무손실 PNG가 남는다. 파일 크기는 구도에 따라 달라지므로 먼저 일부를 출력해 전체 용량을 추정한다.

## 두 가지 지형 겹쳐 보기

![44초의 능선을 비교하고 연결된 참고 사진과 높이 단면을 함께 보는 화면](../../stills/crossing-pairs.jpg)

오른쪽 사진은 Nicolas Couturier의 [Iceland 003](https://commons.wikimedia.org/wiki/File:Iceland_003.jpg)이다. [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)으로 제공되며 비교 화면에서 축소해 표시했다. 자료집 식별자는 MASS-04다.

[비교 도구](../../../examples/studio/scripts/crossing-study.mjs)는 월드 두 개를 같은 시간에 2초 간격으로 평가한다. 61쌍의 JPEG, 일곱 장의 현장 사진과 크레딧, 월드 파일 두 개, 엔진에서 계산한 단면을 HTML 한 파일로 묶는다. 인터넷 연결 없이 볼 수 있고 출처는 링크를 눌러 방문한다. 사진을 찍은 정확한 자리에 카메라를 일치시킨 것은 아니다. 표면과 빛을 비교하는 자료로 쓴다.

```sh
node examples/studio/scripts/sequence.mjs docs/references/worlds/crossing.json artifacts/pilots/base-actual --stride=48 --width=1152 --height=480 --end=2881
node examples/studio/scripts/sequence.mjs docs/references/worlds/crossing-detail.json artifacts/pilots/detail-actual --stride=48 --width=1152 --height=480 --end=2881
node examples/studio/scripts/crossing-study.mjs
node examples/studio/tests/crossing-study.mjs
```

`artifacts/crossing/study/everlight-crossing-pairs.ko.html`에서 **능선을 넘어**를 골라 본다. 44초에 분할선을 좌우로 움직이면 풀이 덮인 암벽과 수평선이 보인다. 아래 그래프에서 7.18 km 근처다. 왼쪽은 전망 여섯 곳을 보고 만든 지형이고 오른쪽은 비행 경로 아래까지 삼각형을 더 넣은 지형이다. 양쪽 모두 같은 빛과 렌즈를 쓴다. 돌과 풀도 각 삼각형 위에 놓이므로 지면과 함께 이동할 수 있다.

- 단면의 가로축은 수평 거리다. 화면 아래 그래프를 누르면 [표본](../../../examples/studio/scripts/crossing/profile.mjs) 중 수평 위치가 가장 가까운 프레임을 찾는다. 재생 막대의 가로축은 시간이다. 가속하는 동안 두 막대의 위치가 다르다.
- 그래프에 초점을 두고 좌우 방향키로 비교 시각을 옮긴다. **Home**, **End**로 양 끝을 확인한다. 참고 사진을 누르면 크게 열리고, 사진 위 시각을 누르면 그 사진에 연결된 북마크로 간다.
- **투영 오차**는 1,920×800 화면 기준의 [기하 오차](../studies/rendering/fit-terrain.ko.md)다. 비교용 이미지 크기는 1,152×480이다. 여기 표시한 61시점은 배치에 사용한 표본이다. 다른 시각에서의 검증은 별도로 했다.
- **엔진에서 열기**를 누르면 두 월드의 JSON과 현재 프레임으로 바로 여는 명령을 얻는다. `#frame=1056`처럼 주소 끝에 붙여서 시작할 수도 있다.

### 연속 재생과 시각 대조

위의 `artifacts/flight`가 완성되면 아래 두 명령으로 연속 영상을 포함한 `everlight-crossing.ko.html`을 같은 폴더에 만든다. 검토 영상은 원래 PNG에서 1,152×480으로 낮춰 다시 압축한다. 정지 비교는 별도로 렌더한 위의 61쌍을 그대로 쓴다.

```sh
node examples/studio/scripts/crossing-study.mjs --movie
node examples/studio/tests/crossing-study.mjs --movie
```

**연속 비행**에서 좌우 화살표는 한 프레임씩 이동한다. 재생 중에는 브라우저가 실제로 제시하는 영상의 표시 시각에 24를 곱해 반올림한다. 첫 프레임은 0번이다. `requestVideoFrameCallback`이 없을 때에는 `currentTime`을 사용한다. MP4의 마지막 프레임 다음인 2,880번은 정지 화면으로 구분한다. 지형 비교로 전환하면 현재 시각에 가장 가까운 2초 표본을 고른다.

촬영 전에 일정 간격으로 먼저 확인한 PNG가 있다면 `CHECKPOINTS`로 [시퀀스 검사](../../../examples/studio/tests/crossing-film.mjs)에 넘길 수 있다. 이 순서에서는 5초마다 한 번씩 도착 시각까지 25회 그린다.

```sh
node examples/studio/scripts/sequence.mjs docs/references/worlds/crossing-detail.json artifacts/probe1920 --stride=120 --end=2881
CHECKPOINTS=artifacts/probe1920 node examples/studio/tests/crossing-film.mjs
```
