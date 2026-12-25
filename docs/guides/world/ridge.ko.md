# 사진에서 능선을 따라 카메라 맞추기

![Stokksnes의 베스트라호른 사진에 주황색 표시점과 실제 지형의 민트색 윤곽을 겹친 화면](../../stills/ridge.jpg)

사진은 [Simaron from Lower Saxony, Germany, Vestrahorn Daybreak](https://commons.wikimedia.org/wiki/?curid=124281610), [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/)이다. SHORE-02의 위아래를 화면에 맞게 자르고 위치 표식과 계산한 선을 겹쳤다. 이 화면과 해당 표시 좌표에도 같은 조건을 적용한다.

사진의 밝은 곳과 어두운 곳이 어떻게 배치됐는지 보려면 [구도 찾기](finder.ko.md)로 시작한다. **산봉우리와 고개의 모양, 너비, 상대 높이**가 중요할 때는 `everlight-ridge.ko.html`을 연다. 지형에서 측정한 360° 윤곽으로 어느 방향을 어떻게 바라볼지 실험하는 도구다.

1. **새벽의 사구**를 누른다. 주황색 점 21개는 [현장 사진](../../references/README.md)의 봉우리와 오목한 곳에 손으로 찍었다. 민트색 선은 선택된 시점에서 엔진 지형과 하늘이 만나는 경계다. 오른쪽 2위 후보를 누르면 위치와 화각이 함께 바뀐다.
2. **검산점**을 켠다. 검색에 쓰지 않은 흰색 원 21개가 보인다. 화각을 조절하면 산의 양쪽 끝과 가운데 봉우리가 어떻게 달라지는지 확인한다. **계산값 복원**으로 되돌린다.
3. **황새풀 고원**에서 검색 범위를 **세 지역 전체**로 바꾼다. 비슷한 굴곡을 가진 다른 산이 앞설 수 있다. 촬영한 지역을 안다면 해당 지역을 고른다.
4. **월드 JSON 저장**을 누른다. 엔진이 읽는 월드에 `ridge` 북마크가 추가된다. 원본 월드의 경로와 시간, 환경과 기존 북마크도 들어 있다. 텍스트 파일을 Studio로 끌어 놓은 뒤 **카메라**에서 첫 북마크를 고른다. 원래 경로로 돌아갈 때는 **F**를 누른다.

사진 156장을 모두 오프라인에서 열 수 있다. 세 예제에 표시점을 넣어 두었다. 다른 사진에는 직접 점을 찍는다. **내 사진 열기**는 로컬 JPEG, PNG, WebP를 현재 창에서만 처리한다. 24 MiB, 64 × 1024² 화소까지 허용하고 긴 축이 3,840픽셀을 넘으면 축소한다. 움직이는 파일은 정지 화면 하나로 고정한다. 개인 파일의 내용, 경로, 표시점은 월드에 쓰지 않는다. 공유하기 전에 카메라 좌표와 렌즈가 월드에 들어간다는 점을 기억한다.

## 구도를 고정한 다음 지형을 읽는 방법

세 예시는 내장된 문서에서 직접 내려받은 월드로 열 수 있다. Node.js 24가 있는 환경에서 실행한다.

```sh
npm ci
npm --prefix examples/studio run build
npm start -- --open=./docs/references/worlds/ridge/shore-02.json --bookmark=ridge --gate
npm run player -- --open=./docs/references/worlds/ridge/shore-01.json --bookmark=ridge --gate
npm run player -- --open=./docs/references/worlds/ridge/grass-09.json --bookmark=ridge --gate
```

세 예제의 결과는 아래와 같다. **표시점**은 시점과 렌즈를 고를 때 썼고 **검산점**은 그 이후에만 읽었다. 왼쪽부터 순서대로 하나씩 교대로 나눴다. 오른쪽 끝의 수치는 독립적인 사진 묶음에 대한 일반화 성능을 뜻하지 않는다. 같은 사진에서 점 하나를 건너뛸 때도 윤곽이 이어지는지 본다.

| 입력과 출력 월드 | 범위와 결과 | 방향 / 상하 / 수직 화각 | 표시점 RMS | 검산점 RMS |
| --- | --- | --- | ---: | ---: |
| [SHORE-02](../../references/worlds/ridge/shore-02.json) | Stokksnes 해안 01 | 357.11° / +0.16° / 52.48° | 21점 · 5.32 px | 21점 · 8.45 px |
| [SHORE-01](../../references/worlds/ridge/shore-01.json) | Stokksnes 해안 35 | 352.79° / +0.47° / 50.63° | 22점 · 6.47 px | 21점 · 8.40 px |
| [GRASS-09](../../references/worlds/ridge/grass-09.json) | Landmannalaugar 고원 16 | 238.21° / +1.71° / 19.46° | 14점 · 7.62 px | 14점 · 9.49 px |

기준 화면은 960 × 400이다. 1픽셀은 화면 높이의 0.25%다. 세 지역을 모두 검색하면 해안 사진 두 장은 같은 후보가 1위다. GRASS-09의 경우 Krossá에서 찾은 구도가 7.6194 px, 사진을 찍은 지역인 Landmannalaugar의 구도가 7.6206 px다. 이 차이만으로 위치를 추정하기 어렵다.

## 한 위치에서 하늘과 땅의 경계를 구하기

[프로필 생성기](../../../examples/studio/scripts/ridge/terrain.mjs)가 정지 시점과 경로 키, 일정한 간격으로 배치한 추가 지점에서 엔진이 실제 만든 지형을 읽는다. Krossá 27곳, Stokksnes 50곳, Landmannalaugar 36곳이다. 물보다 높은 곳에서만 계산한다. 원본 사진의 위치 정보가 필요 없다.

눈을 원점으로 놓는다. 수평면에서 일정한 방향으로 이동할 때 한 삼각형의 지표 높이는 거리 r에 대해 `Ar+B` 꼴이다. 눈높이 기준 기울기는 `A+B/r`이고 미분하면 `−B/r²`이다. 구간 안에서 부호가 바뀌지 않으므로 **가장 높은 각도는 삼각형의 변에서 찾을 수 있다**.

[변을 훑는 코드](../../../examples/studio/scripts/ridge/profile.mjs)는 각 변의 양 끝 A와 B에 대해 다음 연립방정식을 푼다. X는 동쪽, Z는 남쪽이고 Y가 위쪽이다.

```text
Ax sx + Az sz = Ay
Bx sx + Bz sz = By
```

눈과 변을 지나는 평면이 `y = sx x + sz z`이다. 위에서 봤을 때 변이 차지하는 각도 안에서 북쪽 기준 시계방향 θ를 택한다. 그 방향으로 보이는 기울기는 `sx sin θ − sz cos θ`이다. 모든 변 중 최댓값을 취한다. 방위 0° 경계를 넘는 경우에는 두 끝의 방위 차가 180° 이하가 되도록 푼다. 내부 변은 두 면이 반대 방향으로 한 번씩 소유하므로 그중 한 방향만 쓴다. 수면은 평평하고 눈보다 낮으므로 경계까지 간 위치의 물 높이도 최댓값 후보에 넣는다.

전체 원을 8,192등분해 약 0.044°마다 하나씩 계산한다. 기울기의 아크탄젠트에 20,000을 곱하고 반올림한 부호 있는 16비트 정수가 저장 단위다. 위치당 16 KiB이며, 각도 양자화 오차는 최대 0.000025라디안이다. 좁고 날카로운 봉우리는 각도 사이에서 누락될 수 있다. 식생과 낱개의 돌, 건축물, 구름이 가리는 부분은 계산에 쓰지 않는다.

## 표시점에서 렌즈로

[검색 함수](../../../examples/studio/scripts/ridge/fit.mjs)는 카메라를 좌우로 기울이지 않는 엔진과 같은 핀홀 모델을 쓴다. 세로 화각 α와 초점 거리 f의 관계는 `f = 200 / tan(α/2)`다. 각도 계산은 라디안 단위다. 화면 중심을 원점으로 한 좌표를 u, v라 하고 v는 위쪽으로 증가시킨다. 상하각 p에 대해 광선을 수평 기준으로 되돌리면 다음 값을 얻는다.

```text
z = f cos p − v sin p
θ = 카메라 방위각 + atan2(u, z)
y = sqrt(u²+z²) × 지형 기울기(θ)
depth = z cos p + y sin p
u′ = f u / depth
v′ = f (y cos p − z sin p) / depth
```

같은 방위의 실제 윤곽을 화면에 투영한 점이 (u′, v′)다. 각 표시점과의 거리 제곱을 평균하고 제곱근을 씌운다. 같은 x좌표에서 세로 거리만 재면 위를 보는 카메라에서 생기는 수직선의 수렴을 놓친다.

첫 번째 탐색은 방위 512개와 기본 화각 16°부터 80°까지 4° 단위다. 상하각이 작다고 가정해 화면 가로 위치마다 방위 오프셋을 미리 구한다. 기울기에서 생기는 높이 오차의 평균으로 상하각을 추정하고 나머지 분산을 비교한다. 위치마다 유망한 네 후보를 골라 위의 투영식으로 다시 계산한다. 방위, 상하각, 화각과 몇 가지 대각선 방향으로 조금씩 움직인다. 나아지는 방향이 없으면 탐색 보폭을 반으로 줄인다. 최종 오차가 낮은 위치 다섯 곳을 표시한다. 전역 최적해를 보장하지 않는다.

오차가 작아도 수평선이 단조로우면 다른 렌즈가 맞을 수 있다. 선택한 눈 위치를 고정하고 화각을 양쪽으로 5° 바꾼 뒤 방향과 상하각만 다시 찾아본다. 오차 증가가 1픽셀 이하면 [화면](../../../examples/studio/scripts/ridge/page.js)에 다른 렌즈의 수치도 보여 준다. 경고가 없어도 해가 유일하다는 뜻은 아니다.

## 직접 빌드하고 검증하기

```sh
npm run build:core
node examples/studio/scripts/ridge.mjs
node examples/studio/tests/ridge-geometry.mjs
node examples/studio/tests/ridge-roundtrip.mjs
npx playwright install chromium
node examples/studio/tests/ridge-page.mjs
npm run package:desktop
node examples/studio/tests/ridge-desktop.mjs
node examples/studio/scripts/ridge.mjs --renders
node examples/studio/tests/ridge-roundtrip.mjs
node examples/studio/tests/ridge-page.mjs
```

`--renders`는 FFmpeg로 위에서 저장한 Player PNG를 JPEG로 바꿔 세 예제의 비교용으로 넣는다. 계산된 렌즈와 실제로 캡처한 렌즈, 지형, 엔진 지문을 확인한다. 지원 GPU가 없는 Linux의 소프트웨어 테스트는 가상 디스플레이에서 `SOFTWARE_GPU=1 GL=1 node examples/studio/tests/ridge-desktop.mjs`로 실행했다. 결과는 `artifacts/ridge`에 남는다. 예제를 바꾸거나 렌즈를 움직이면 미리 캡처한 화면이 현재 구도와 같은 경우에만 비교 버튼이 나타난다.

- [광선 검산](../../../examples/studio/tests/ridge-geometry.mjs)은 6곳 × 19방향에서 모든 변과 광선의 교차점을 독립적으로 구했다. 각도의 최대 차이는 7.64 × 10⁻¹⁷라디안 이하였다. 양자화하기 전의 동일한 지형을 비교했다.
- [렌즈 복원](../../../examples/studio/tests/ridge-roundtrip.mjs)은 저장한 방향별 기울기를 독립적인 카메라 투영으로 표시점 21개에 대응시킨다. 위치를 고정하고 방향과 화각을 다시 찾는다. 화면에 표본이 21개 미만인 2곳을 제외한 111곳 모두 1픽셀 이내였다. 이때도 화각의 최대 차이는 8.72°였다. 실제 화각과 1° 넘게 차이가 난 16곳에서 모두 다른 화각을 찾았다. 이 16곳을 포함해 31곳에서 경고가 나왔다. 111개 시점과 156개 사진의 조합으로 만든 17,316개 월드를 파서에서 확인했다.
- [문서 검사](../../../examples/studio/tests/ridge-page.mjs)는 오프라인 Chromium에서 사진을 고르고, 점을 옮기고, 지우고, 복원하고, 월드 10개를 내려받는다. 관리형 브라우저의 파일 URL 제한 때문에 저장한 HTML 전체를 `setContent`에 전달한다.
- [데스크톱 검사](../../../examples/studio/tests/ridge-desktop.mjs)는 받은 JSON의 첫 북마크를 패키징된 Studio와 Player에 각각 넘긴다. 사진이 있는 경우 Studio가 정확한 자료를 띄웠는지도 확인한다.

## 같은 렌즈로 발밑 바꾸기

[SHORE-02에서 계산한 월드](../../references/worlds/ridge/shore-02.json)의 첫 눈 위치, 주시점과 세로 화각을 그대로 두고, 모래 언덕의 바람과 아침 안개를 조절했다. [아침 사구](../../references/worlds/dune.json)에서 `ridge`, `sedge`, `cross`, `eastern` 순으로 가 보자. 시차가 크게 보이는 출발점 주변에 사초 34,551포기와 돌 1,623개를 배치했다. 물과 경사로 탈락한 후보는 뺀 수치다. 이 예제는 수면 반사와 체적 구름을 켠 비교용이다. 이 지형에서 모래가 검은 것은 화산성 해변을 참고했기 때문이다.

```sh
npm --prefix examples/studio run build
npm start -- --open=./docs/references/worlds/dune.json --gate --bookmark=ridge
npm run player -- --open=./docs/references/worlds/dune.json --gate --bookmark=eastern
```

- [내보낸 월드 재검사](../../measurements/v0.2.0/ridge/desktop.json)에서 세 사진과 로컬 윤곽으로 저장한 파일까지 네 쌍을 확인했다. 패키징된 두 앱에서 캡처한 2,592 × 1,080 PNG는 쌍마다 SHA-256이 일치했다. 숨은 오류 표시 요소가 존재할 때도 로드 도중 촬영하지 않도록 제목 또는 실제 오류가 표시될 때까지 기다렸다.
- [아침 사구 검사](../../measurements/v0.2.0/ridge/dune.json)에서 20초 경로 양 끝을 포함한 481개 시점의 최소 연직 간격은 236번 프레임의 1.499 m였다. 0번과 480번에서 [Studio와 Player에서 연 결과](../../../examples/studio/tests/visit.mjs)의 픽셀 차이도 0이다. 이 두 검사는 Linux x64에서 WebGL 2와 SwiftShader를 사용했다. 실기 속도를 측정한 값은 없다.
