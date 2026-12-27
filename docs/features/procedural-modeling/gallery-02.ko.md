# 모델링 실험 02 · 자동차부터 붉은여우까지

[자동차 엔진 분석](analysis-v3.ko.md) · [모델링 v3 기술 제안](proposal-v3.ko.md) · [첫 갤러리](gallery.ko.md) · [모델 생성 코드](../../../examples/procedural-modeling/gallery) · [기본형](verification/gallery-02/gallery.png) · [변경형](verification/gallery-02/gallery-edited.png) · [GLB 측정값](verification/gallery-02/summary.json) · [화면과 자산 비교](verification/gallery-02/changes.json)

2026-12-27에 다섯 모델에서 입력 하나씩을 바꿔 보았다. **다섯 쌍 모두 기본형과 변경형의 로컬 형상 자산이 동일했다.** 자동차와 로봇은 움직이는 부품만 회전했다. 서재는 방 전체의 배치가 바뀌었다. 나무는 기존 가지를 그대로 보존하고 새 가지를 더했다. 여우는 배치에 손대지 않고 두 조각 연산으로 꼬리의 정점을 바꿨다.

![기본형 다섯 종. 위에 자동차, 로봇, 서재가 있고 아래에 나무와 여우가 있다.](verification/gallery-02/gallery.png)

## 비교 결과

부품은 배치 수, 메시 수는 모델 안에서 공유하는 고유 메시 수다. 삼각형은 화면에 배치한 횟수까지 합산했다. 마지막 열은 같은 카메라로 그린 640 × 640 이미지에서 RGB 한 채널 이상이 8/255 이상 바뀐 픽셀의 비율이다. 가림과 그림자를 포함하며 변화가 눈에 띄는 정도를 해석하는 보조 수치다.

| 모델 | 입력 | 부품 | 메시 | 삼각형 | 화면 변화 |
| --- | --- | ---: | ---: | ---: | ---: |
| [클래식 랠리 자동차](../../../examples/procedural-modeling/gallery/car.ts) | 앞바퀴 0 → 0.48 rad | 133 | 49 | 14,020 | 1.42% |
| [탐사 로봇](../../../examples/procedural-modeling/gallery/robot.ts) | 어깨 0.25 → 1.7 rad | 103 | 45 | 12,196 | 4.19% |
| [창가 서재](../../../examples/procedural-modeling/gallery/interior.ts) | 방 폭 4.2 → 5.8 m | 210 | 69 | 13,660 | 28.93% |
| [가을 나무](../../../examples/procedural-modeling/gallery/tree.ts) | 곁가지 4 → 8개 | 155 → 235 | 31 | 10,644 → 15,268 | 11.04% |
| [붉은여우](../../../examples/procedural-modeling/gallery/fox.ts) | 꼬리 끝 변위 0.055 → 0.35 m | 53 | 17 | 14,860 | 8.27% |

![변경형 다섯 종. 조향, 팔 들어 올리기, 실내 확장, 가지 추가와 꼬리 변형을 같은 시점에서 비교한다.](verification/gallery-02/gallery-edited.png)

## 평가

### 기계 조립

- **자동차**　앞바퀴와 장식 26개가 차축 끝을 중심으로 함께 회전하고 나머지 107개는 고정됐다. 화면 변화가 작아 사진만으로 판정하기 어렵다. [조향 시험](../../../examples/procedural-modeling/gallery/car.test.ts)에서 축 끝과 허브 중심, 접지 높이, 펜더 안쪽과 바퀴 정점의 간격을 검사했다. 양쪽 앞바퀴에는 같은 각도를 적용했다. 회전 반경에 따른 안팎 바퀴의 각도 차이와 주행 물리는 다루지 않았다.
- **로봇**　배치 17개가 바뀌었다. 어깨와 팔꿈치의 각도를 연결해 팔 길이와 집게 간격을 유지했다. [양 끝 좌표 시험](../../../examples/procedural-modeling/gallery/robot.test.ts)에서 위팔 0.146 m와 아래팔 0.135 m, 양발의 바닥 접촉을 확인했다. 팔을 들어 올리는 규칙은 예제에 선언했다. 임의의 목표 지점까지 손을 보내는 역기구학은 시험하지 않았다.

### 공간과 반복 배치

- **서재**　방의 크기를 바꾸면 배치 210개의 위치 또는 배율이 달라졌다. 첫 갤러리의 `kettle(0.18)` 전체를 테이블 위에 옮겼다. 4 m에서 러그와 화분의 겹침을 발견해 화분의 위치를 고쳤다. [배치 시험](../../../examples/procedural-modeling/gallery/interior.test.ts)은 창과 벽의 경계, 가구 간격, 주전자의 부품별 상대 위치를 확인한다. 기존 모델을 더 큰 장면의 일부로 합성하는 사례로 가장 유용했다.
- **나무**　`radialSites`로 여덟 위치를 한 번 정해 성장 순서대로 사용했다. 새집을 포함한 155개 배치는 그대로 두고 80개를 추가했다. [성장 시험](../../../examples/procedural-modeling/gallery/tree.test.ts)에서 이전 부품 전체와 분기점의 좌표를 비교했다. 메시 31종을 유지해도 삼각형은 4,624개 증가했다. 원거리에서는 잎과 잔가지를 단순화하는 실험이 유용하다.

### 유기적 변형

- **여우**　`part.sculpt@1`을 꼬리의 주황색 부분과 크림색 끝에 같은 로컬 좌표로 적용했다. [단면 시험](../../../examples/procedural-modeling/gallery/fox.test.ts)에서 중심과 둘레를 합친 21개 점이 모든 설정에서 같고 뿌리 쪽은 움직이지 않음을 확인했다. 두 브러시를 따로 수정하면 경계가 벌어질 수 있으므로 공통 레시피에서 변위를 바꾸는 편이 좋다.
- **작은 장식**　첫 갤러리의 꽃잎 실험을 바탕으로 여우의 발가락, 눈썹, 반사점과 주근깨 등 17개에 낮은 분할 수를 적용했다. 장식 하나당 440개였던 삼각형을 100개로 줄여 전체가 20,640개에서 14,860개로 약 28% 줄었다. 두 크기의 형상을 함께 써 고유 메시는 14개에서 17개로 늘었다. 두 자세를 각각 460 × 460으로 그린 시안에서 단순화 전후 526픽셀씩 달라졌다. 근접 시점의 품질이나 프레임 시간은 별도 측정이 필요하다.

## 편집과 재현

Node.js 24.18.0에서 저장소 루트를 기준으로 실행했다. 공식 CLI가 프로젝트 밖의 원본을 거부하므로 워크트리 안에 새 출력 경로를 만든다. `--series=2`를 생략하면 첫 갤러리 여섯 종을 만든다.

```sh
E=examples/procedural-modeling
V=docs/features/procedural-modeling/verification/gallery-02
mkdir -p artifacts
out=$(mktemp -d ./artifacts/gallery-02.XXXXXX)
node --import tsx "$E/gallery.ts" "$out/models" --series=2
node --import tsx "$E/gallery/compare.ts" "$out/models"
node "$V/check.mjs" "$out/models"
printf '%s\n' "$out/models/index.html"
node --import tsx "$E/gallery.ts" "$out/car-left" "$out/models/car/car.recipe.json" -0.35
```

`index.html`에서 기본형과 변경형을 전환할 수 있다. GLB 링크가 하위 폴더를 참조하므로 전체 폴더를 함께 보관한다. 한 부품의 위치는 `*.source.json`과 `*.assets.json`을 함께 열어 수정한다. 한 입력에 따라 연결된 부품 전체를 바꾸려면 `*.recipe.json`과 예제 생성기를 사용한다. 재생성 시 개별 편집은 자동 병합되지 않는다.

| 모델 키 | 필드 | 입력 범위 | 조립 또는 변형 시험 설정 수 |
| --- | --- | --- | ---: |
| `car` | `steering` | −0.55~0.55 rad | 4 |
| `robot` | `lift` | 0~2 rad | 5 |
| `interior` | `width` | 4~6 m | 4 |
| `tree` | `branches` | 2~8개 정수 | 7 |
| `fox` | `curl` | 0~0.38 m | 9 |

## 검증과 한계

```sh
npm run check
node_modules/.bin/tsc --noEmit -p "$E/tsconfig.json"
node --import tsx --test --test-concurrency=2 tests/modeling*.test.ts "$E"/gallery/*.test.ts "$E/p3-glb.test.ts"
```

- 회귀 검사 183건을 통과했다. 두 번째 갤러리에서 조립과 변형 설정 29개를 검사했다. 각 모델의 편집 세션에서 부품을 1 cm 옮기고 이전 버전의 수정 요청을 거절한 뒤 되돌렸다.
- 기본형·변경형 10개를 파일에서 열고 GLB를 다시 읽었다. [표시 메시 비교기](../../../examples/procedural-modeling/p3-glb.ts)에서 위치·법선·접선·UV·경계·재질 성분의 최대 절대 차이는 1.17 × 10⁻¹⁵ 이하였다. 허용치는 10⁻⁵이다. GLB에는 호출·이력·선택·다각형·코너 정보가 빠지며 여우는 조각 명령 두 개가 추가로 빠진다. 변형 결과는 정점에 남고 손실 내역은 `*.glb.json`에 기록된다.
- [독립 확인 스크립트](verification/gallery-02/check.mjs)는 공식 CLI로 원본을 열고 GLB 노드와 인덱스 수, HTML에 포함된 PNG와 GLB 경로, 저장한 수치의 일치를 확인한다. 기준 자료는 같은 실행 환경의 재현을 위한 것이다.
- 화면은 기존 CPU 참조 카메라와 BVH로 실제 표시 삼각형을 그렸다. 브라우저 조작, WebGL2·WebGPU의 성능, 모든 부품 간 충돌과 연속 동작은 확인하지 않았다. 자산이 같아도 런타임이 캐시를 적중한 횟수를 알 수는 없다. 이 실험은 [04 측정과 05 교차 검증](progress.ko.md#04-persistent-통합-측정)과 구분한다.
