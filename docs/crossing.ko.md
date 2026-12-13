# Krossá의 설산까지 한 번에 날아가기

[지형 단면](sections.ko.md)의 **설산 너머의 골짜기**에서 화면 중앙선을 따라 보이는 가장 먼 곳은 수평 거리로 21,123.37 m 앞이다. 카메라를 그 지점까지 보냈다. 강둑에서 이끼를 관찰한 것과 같은 32 km 정사각형 지형이다.

## 같은 엔진으로 열기

```sh
npm ci
npm run build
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

[원래 배치](references/worlds/crossing.json)는 촬영 지도에서 저장한 여섯 전망의 지형을 쓴다. 이 문서의 시작 카메라로 측정해야 단면의 195번 행과 일치한다. 끝점의 X, Z는 그 교점과 같고 눈의 높이는 그 지표보다 180 m 높다. [비행용 배치](references/worlds/crossing-detail.json)는 [경로를 고려해 정밀 지점을 다시 고른 결과](fit-terrain.ko.md)다. 같은 끝점에서 눈과 지표의 간격은 187.93 m다. 첫 구도에서 195번 행은 21.15 km, 가장 멀리 보이는 교점은 194번 행의 21.21 km로 바뀐다. 두 문서 모두 카메라 자체는 **21.12 km의 동일한 수평 경로**를 따른다.

## 카메라를 만드는 계산

[생성 예제](../scripts/crossing.mjs)는 `03-krossa.json`에서 출발해 [전망 탐색](scouting.ko.md)을 같은 후보 수와 범위로 다시 실행한다. 여섯 번째 전망을 고르고 원래 지표 메시와 중앙선 광선의 교점을 구한다. 가장 먼 교점까지 수평으로 직선을 따라가되 지나갈 산과 드러낼 경관을 보고 높이, 방위, 고도각과 수직 화각을 정했다.

출발과 도착에서 약 20초씩 속도를 바꾼다. 구간 안의 시간 비율이 u이면 목표 속도 비율을 `3u² − 2u³`로 놓는다. 양 끝에서 도함수가 0이고 적분은 `u³ − u⁴/2`다. 가속과 감속을 합한 40초는 순항 속도로 20초 이동한 거리와 같다.

```text
T = 120 s, R = 20 s, D = 21123.36962 m
V = D / (T − R)
전반부 거리 s(t) = V R (u³ − u⁴ / 2)       u = t / R
순항 거리   s(t) = V (t − R / 2)
후반부 거리 s(t) = D − s(T − t)
```

거리 함수를 2초마다 표본화하고 총 61개의 카메라 키를 저장한다. 시선의 방위는 회전 방향으로 연속된 각도로 보간한 뒤 주시점으로 바꿔 넣는다. 359°에서 1°로 갈 때 중간에 반대쪽을 보는 문제를 피할 수 있다. 실제 재생은 [엔진의 Hermite 곡선](../src/engine/time.ts)을 거치므로 매 순간 위 식과 정확하게 일치하지 않는다. [실제 키에서 구한 수평 속도](measurements/v0.2.0/crossing-trajectory.json)는 약 0.14~211.57 m/s다. 눈 위치를 24 Hz로 뽑아 이은 3차원 경로는 21.25 km다. 항공 촬영을 염두에 두고 만든 가상의 경로다.

## 두 프레임 사이에 능선이 있을 때

초속 210 m라면 한 프레임에 8.75 m 전진한다. 24 Hz로만 검사할 때는 두 표본의 사이에 얇은 절벽이 들어올 수 있다. 이 비행은 XZ 평면 위에서 한 직선을 따르므로 [삼각형을 자른 단면](../tests/section-geometry.mjs)과 카메라의 곡선을 같은 수직 평면 안에서 다룰 수 있다.

[검사 코드](../tests/crossing.mjs)에서 카메라 키 한 구간의 시간을 0~1로 바꾼다. 수평 거리 s(u)와 높이 y(u)는 3차 다항식이다. 먼저 수평 속도의 최소가 양수인지 확인한다. 그다음 각 지형 선분과 겹치는 시간의 양 끝을 이분법으로 구한다. 지표가 `h = a s + b`일 때 높이 차이는 다음과 같다.

```text
g(u) = y(u) − a s(u) − b
```

g도 3차다. 구간의 양 끝과 그 안에서 도함수가 0이 되는 지점만 살피면 최소를 찾을 수 있다. 수면은 a = 0인 별도 선분으로 본다. [전망용 메시](measurements/v0.2.0/crossing-base.json)에서는 1,010개, [촬영용 메시](measurements/v0.2.0/crossing-trajectory.json)에서는 6,308개의 겹치는 구간을 검사했다. 두 경우 모두 가장 작은 연직 간격은 출발점의 28 m다.

이 검사는 발밑 지표와 수면을 대상으로 한다. 수직 절벽까지의 최단 3차원 거리나 식생·돌과의 접촉, 굽은 수평 경로의 연속 충돌을 판정하는 방법은 아니다.

## 회전 구간과 월드 경계

북서쪽 설산에 가까워지면 32 km 지도 끝까지 남은 거리가 짧아진다. 렌즈를 돌리기 전에 화면에 지도의 절단면이 들어올 수 있다. [경계 검사](../tests/crossing-edge.mjs)는 80~120초에서 1초 간격으로 시선을 잡는다. 시선 앞쪽의 수평 180°를 576개 방향으로 나눠 지도 끝에서 1 mm 안쪽의 지표나 수면을 투영한다. 화각 안에 있고 앞쪽 지표가 막지 않은 경우를 센다. 288개 방향으로도 검사해 표본 밀도에 따른 차이를 남겼다.

[촬영용 메시의 계산](measurements/v0.2.0/crossing-edge.json)에서 동쪽으로 늦게 회전하는 안은 가장 가까운 경계가 5.05 km까지 들어왔다. 동쪽으로 먼저 돌기 시작하면 7.96 km, 서쪽으로 돌아가면 19.23 km였다. 이 수치는 검사한 시각과 방향에서의 결과다. 구름과 안개는 경계가 눈에 띄는 정도를 바꾸므로 실제 프레임도 따로 확인한다.

## 재현하기

위 명령으로 빌드한 뒤 원본과 촬영용 경로를 새 파일로 만들려면 다음과 같이 실행한다. 파일이 이미 있으면 새 이름을 쓴다.

```sh
node scripts/crossing.mjs flight-route.json
node scripts/fit-terrain.mjs flight-route.json flight-detail.json --line
node tests/crossing.mjs flight-detail.json flight-route.json
node tests/fit-terrain.mjs flight-route.json flight-detail.json
node tests/crossing-edge.mjs flight-route.json flight-detail.json
```

촬영에는 Chromium, FFmpeg의 libx264와 ffprobe가 필요하다. [시퀀스 설명](sequence.ko.md)에서 소프트웨어와 실기 설정, 중단과 재개, 출력 크기를 확인한다. 아래는 저장소에 둔 두 파일을 사용한다. 전체 촬영 전에는 `--stride=96 --width=1152 --height=480`으로 4초에 한 장씩 따로 뽑아 확인할 수 있다.

```sh
npx playwright install chromium
npm run package:desktop
node tests/crossing.mjs docs/references/worlds/crossing-detail.json docs/references/worlds/crossing.json
node tests/crossing-origin.mjs docs/references/worlds/crossing-detail.json
node scripts/sequence.mjs docs/references/worlds/crossing-detail.json artifacts/flight --mp4
node scripts/sequence.mjs docs/references/worlds/crossing-detail.json artifacts/arrival --start=2880
node tests/crossing-player.mjs
node tests/crossing-film.mjs
```

2분짜리 영상은 0~2,879번, 총 2,880장을 사용한다. 마지막 키인 2,880번은 120.000초이므로 별도 PNG로 그려 Player의 도착 북마크와 비교한다. `artifacts/flight/frames` 아래에는 무손실 PNG가 남는다. 파일 크기는 구도에 따라 달라지므로 먼저 일부를 출력해 전체 용량을 추정한다.
