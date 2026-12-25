# 사진으로 구도 찾기

![왼쪽에 이끼 용암대 사진, 오른쪽에 Krossá의 비구름 아래 산책길이 있는 구도 검색 화면](../../stills/finder-1440.jpg)

[현장 사진](../../references/README.md)에서 눈길을 끈 구도를 실제로 걸어 다닐 수 있는 지형에서 찾는다. 오프라인 자료의 `everlight-finder.ko.html`을 데스크톱 브라우저에서 연다. `Everlight-Finder` 묶음을 내려받았으면 압축을 풀고 `index.html`을 연다.

1. **검은 모래 해안**의 다섯 번째 사진을 고른다. SHORE-05의 왼쪽을 보면 검은 절벽이 오른쪽 수평선을 향해 낮아진다. 시점 종류를 **전망**으로 좁혀 본다.
2. 오른쪽 화면을 눌러 겹쳐 본다. 경계선을 마우스나 방향키로 움직인다. 산의 높이는 가깝지만 Everlight에서는 수로가 전경 왼쪽으로 들어온다.
3. 사진 아래에서 볼 범위를 위아래로 옮긴다. 색 비중을 0%로 낮추면 밝고 어두운 곳의 배치로만 찾는다. 후보 옆 화살표를 누르면 다른 위치도 볼 수 있다.
4. **월드 JSON 저장**을 누른다. **실행 방법**에 현재 파일 이름에 맞춘 명령이 나온다. 실행 중인 Studio에서 열 때는 **카메라** 목록의 맨 위 북마크를 선택한다. **참고 사진**에서 연결된 사진을 확인한 다음 [스포이트](pigments.ko.md)로 색을 입혀 본다.

![흐린 날의 검은 모래 해안과 Stokksnes의 49도 전망을 비교한 화면](../../stills/finder-vista.jpg)

## 엔진에서 바로 열 수 있는 세 시점

아래 문서는 검색 화면에서 실제로 내려받은 파일이다. **finder** 북마크에 선택한 사진 번호, 시선, 수직 화각, 시각을 저장했다. 원래의 카메라 경로와 지형은 그대로 둔다. **F**를 누르면 원래 경로로 복귀한다.

| 참조 | 범위 | 북마크 | 확인해 볼 차이 |
|---|---|---|---|
| [LAVA-01](../../references/worlds/finder/lava-01.json) | 눈높이 | Krossá, 192 F | 빛을 받는 이끼의 면적과 바위 틈의 어두운 깊이 |
| [SHORE-05](../../references/worlds/finder/shore-05.json) | 전망 | Stokksnes, 0 F | 산과 수평선이 만나는 지점, 검은 해변의 비율 |
| [GLACIER-04](../../references/worlds/finder/glacier-04.json) | 설산 횡단 | Krossá, 672 F | 밝은 왼쪽 골짜기와 어두운 오른쪽 능선 |

프로젝트 루트에서 아래와 같이 실행한다. 각 창을 닫고 다음 명령을 실행한다.

```sh
npm ci
npm --prefix examples/studio run build
npm start -- --open=./docs/references/worlds/finder/shore-05.json --bookmark=finder --gate
npm run player -- --open=./docs/references/worlds/finder/lava-01.json --bookmark=finder --gate
npm run player -- --open=./docs/references/worlds/finder/glacier-04.json --bookmark=finder --gate
```

개인 사진은 **내 사진 열기**로 고른다. JPEG, PNG, WebP를 현재 창의 메모리에서 읽는다. 파일 크기는 24 MiB 이하, 면적은 64×1,024² 화소 이하여야 한다. 긴 축이 3,840픽셀을 넘으면 줄여서 처리한다. 투명한 부분은 어두운 배경과 합친다. 사진 파일, 이름, 경로와 촬영 정보는 월드에 넣지 않는다. 사진 번호가 없는 `finder` 북마크가 추가된다. 원래 있던 북마크의 사진 연결은 유지된다.

## 사진과 렌더의 거리를 재는 계산

[비교 함수](../../../examples/studio/scripts/finder/image.mjs)와 [월드 내보내기](../../../examples/studio/scripts/finder/page.js)는 정적 HTML 파일 안에서 동작한다. 외부 네트워크, 학습 모델, 서버, 백엔드 재빌드가 필요 없다. 수집한 156장의 폭 960px JPEG는 그대로 담았다. 넓은 사진에서는 좌우로, 세로가 긴 사진에서는 위아래로 움직여 2.4 대 1의 범위를 고른다. 지형 쪽은 [전망 31곳](scouting.ko.md), [눈높이 경로 6개에서 각 3곳](ground.ko.md), [21 km 비행에서 2초 간격으로 61곳](crossing.ko.md)으로 총 110곳이다. [자료 생성기](../../../examples/studio/scripts/finder/prepare.mjs)는 엔진이 그린 PNG에서 수치를 구한다. 화면 표시에는 작은 JPEG를 쓴다.

**빛의 양과 보이는 색.** 비교할 범위를 24×10칸으로 나눈다. sRGB 각 채널을 선형으로 변환한 뒤 칸 안의 픽셀들을 같은 가중치로 평균한다. 검정과 흰색이 반씩 있는 칸의 평균은 sRGB 8비트로 약 188이다. 이 값을 [Björn Ottosson의 Oklab 변환](https://bottosson.github.io/posts/oklab/)에 넣을 때에는 선형 RGB에서 바로 시작한다. L은 지각적 밝기이고 a와 b는 두 색 축이다. 0.0001 간격으로 양자화한 세 성분을 칸마다 저장한다.

**형태.** L의 공간 평균을 빼고 `sqrt(분산 + 0.045²)`로 나눈 값을 Z라 한다. 빛이 달라져도 밝은 하늘과 어두운 전경이 비슷한 위치에 있으면 가까운 값이 나온다. 분모의 상수는 온통 흐린 하늘에서 작은 잡음만 증폭되는 것을 제한한다. 2×2칸씩 묶은 평균을 Z₂, 수평과 수직 방향의 인접 차분을 D라 한다. MSE는 사진과 한 후보 사이에서 같은 위치 성분의 차이를 제곱한 평균이다.

```text
명암 거리 = sqrt(0.45 MSE(Z₂) + 0.35 MSE(Z) + 0.20 MSE(D))
색 거리   = sqrt(MSE([L/0.18, a/0.045, b/0.045]))
비교 거리 = (1 − w) 명암 거리 + w 색 거리      w의 기본값은 0.40
```

**색.** 밝기는 정규화된 Z로 한 번 들어갔으므로 절대 밝기 성분을 색 축보다 작게 반영한다. 칸의 크기, 가중치와 기준 폭은 편집용 선택이다. 점수를 확률이나 객관적인 미적 품질로 읽을 수 없다. 정렬 후 처음 다섯 곳은 한 산책로에서 한 곳씩, 같은 비행에서 10초 이상 떨어진 곳을 우선한다. 제외했던 후보를 포함해 나머지는 거리순으로 확인할 수 있다.

![빙하와 퇴석이 보이는 사진에 밝은 골짜기와 어두운 능선 배치가 비슷한 지형이 선택된 예](../../stills/finder-flight.jpg)

명암과 색만으로는 물, 빙하와 구름을 구분할 수 없다. GLACIER-04를 비행 시점으로 한정하면 사진의 빙하 자리에 빛이 들어오는 산골짜기가 온다. 정확한 장소를 알려면 지리 자료가, 특정 피복의 색을 맞추려면 재질과 조명을 분리한 분석이 필요하다.

## 재현과 검사

전망만 쓰는 가장 작은 구성이다. 새 환경에서는 [실행 환경](../../../README.md#실행)을 먼저 준비한다. 로컬 FFmpeg와 Chromium이 필요하다. 실제 GPU가 없는 Linux에서는 [소프트웨어 검사](../../../examples/studio/docs/GUIDE.md#gpu-없는-linux-개발-환경)의 환경 변수를 사용한다.

```sh
npm run package:desktop
npx playwright install chromium
npm --prefix examples/studio run locations -- --scout --detail --ceiling=820
node examples/studio/scripts/finder.mjs
node examples/studio/tests/finder-samples.mjs
node examples/studio/tests/finder.mjs
node examples/studio/tests/finder-desktop.mjs
```

110개 시점으로 확장할 때는 위의 `locations` 결과가 있는 상태에서 다음을 실행한다. [산책로](ground.ko.md)와 [설산 횡단](crossing.ko.md)에서 다음 저해상도 PNG를 이미 만들었다면 해당 단계를 생략한다.

```sh
node examples/studio/tests/rail.mjs
for name in 03-krossa 04-stokksnes 05-landmannalaugar rainline cottongrass cloudbreak
do
  node examples/studio/scripts/sequence.mjs "artifacts/rail/$name.json" "artifacts/rail-pilot/$name" --width=1152 --height=480 --stride=96 --end=193
done
node examples/studio/scripts/sequence.mjs docs/references/worlds/crossing-detail.json artifacts/pilots/detail-actual --stride=48 --width=1152 --height=480 --end=2881
node examples/studio/scripts/finder.mjs --extended
node examples/studio/tests/finder-samples.mjs
node examples/studio/tests/finder.mjs
node examples/studio/tests/finder-desktop.mjs
```

`artifacts/finder/everlight-finder.ko.html`을 연다. [표본 검사](../../../examples/studio/tests/finder-samples.mjs)는 외부 사진 번호가 없는 경우까지 포함해 `110 × (156 + 1) = 17,270`개 월드 조합을 읽었다. 추가 북마크 하나를 제거하자 각 월드가 입력과 일치했다.

[알고 있는 원본을 다시 찾는 실험](../../measurements/v0.2.0/finder/samples.json)에서는 원본 PNG로 만든 자료와 960×400 JPEG의 수치를 비교했다. 각 변형은 JPEG에서 독립적으로 만들었다. 이 표는 첫 다섯 곳을 분산하기 전 **거리순**이다.

| 비교한 110장 | 명암만 사용해 1위 | 색 비중 40%에서 1위 | 색만 사용해 1위 |
|---|---:|---:|---:|
| JPEG 디코딩 | 110 | 110 | 110 |
| 선형 광량을 반 스톱 줄임 | 110 | 110 | 108 |
| 가로 12px, 세로 5px 이동 후 경계를 연장 | 109 | 109 | 108 |

마지막 실험의 기본값에서 2위가 된 시점은 비행 시작 2초의 `f10-02`다. 이 실험은 출처가 알려진 구도가 인코딩이나 작은 변화에 얼마나 민감한지 측정한다. 현장 사진에서 사람이 원하는 후보를 찾을 확률은 측정하지 않았다.

[오프라인 사용 검사](../../measurements/v0.2.0/finder/checks.json)에서는 Chromium에서 네트워크를 끄고 화면 폭 320~1,920px의 18가지 배치, 110개 시점의 탐색, 겹쳐 보기, 사진별 156회와 추가 7회의 JSON 저장을 확인했다. 현장 사진의 첫 제안은 69개 시점에 분포했다. 비행 77장, 전망 51장, 눈높이 28장이다. 이는 이 자료 구성에서의 빈도다. 여러 사진이 한 시점을 가리킬 수 있다.

### 내려받은 파일로 엔진이 그린 결과

![SHORE-05를 불러온 Studio의 해안 전경과 왼쪽에 열린 참고 사진](../../stills/finder-studio.jpg)

[데스크톱 검사](../../../examples/studio/tests/finder-desktop.mjs)에서는 저장한 세 예제와 개인 사진 입력을 시험한 한 파일을 Linux x64 배포용 앱의 Studio와 Player로 각각 열었다. 개인 사진 경로의 시험 입력은 파일명을 바꾼 Stokksnes의 두 번째 전망 원본 PNG였다. 사용자가 지정한 이름과 경로가 월드에 남지 않는지 확인했다. 현재 기기에서 네 구도 모두 **처음 비교 대상으로 사용한 PNG, Studio 캡처, Player 캡처의 SHA-256이 일치했다.** [검사 기록](../../measurements/v0.2.0/finder/desktop.json)에 파일, 시각, 월드 해시와 이미지 차이가 있다. 이때의 비교 대상은 검색용 JPEG를 만들기 전의 PNG다. 다른 장치에서는 [이미지별 허용 오차](../../../tests/pixels.mjs)를 사용한다.

구도 찾기 기본판은 31개 전망만 입력으로 사용했다. 여기서도 156장의 사진과 사진 번호가 없는 경우를 합친 월드 4,867개를 읽었으며 각 사진의 첫 제안과 추가 세 파일을 실제로 내보냈다.

## 출처

사진별 원작자, 원문, 사용 조건과 참조 번호는 [사진 목록](../../references/terrain.json)과 화면에 표시한다. LAVA-01은 [Gretar Skulason의 사진](https://commons.wikimedia.org/?curid=71656164)으로 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)이다. SHORE-05는 [Hansueli Krapf의 사진](https://commons.wikimedia.org/?curid=6998989)으로 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), GLACIER-04는 [Syrio의 사진](https://commons.wikimedia.org/?curid=198296465)으로 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)이다. 위 세 화면에서는 사진을 뷰포트에 맞춰 일부만 표시했다. 축소판은 해당 사진에 붙은 조건을 따른다. [지형 표고의 가공과 면책 고지](../../../examples/studio/worlds/relief/NOTICE.txt), [표면 원본의 출처](../../../examples/studio/assets/tundra/NOTICE.txt), [엔진이 만든 구도와 PNG 해시](../../measurements/v0.2.0/finder/results.json)를 함께 보관한다.
