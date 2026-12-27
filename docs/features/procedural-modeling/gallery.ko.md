# 여섯 가지 모델링 실험

[개발 기록](progress.ko.md) · [두 번째 갤러리](gallery-02.ko.md) · [모델별 코드](../../../examples/procedural-modeling/gallery) · [12개 모델의 실측값](verification/gallery/summary.json) · [화면 차이와 동일 자산 수](verification/gallery/changes.json)

2026-12-27에 건축물, 탈것, 정밀 기기, 관절 구조, 생활용품, 식물을 한 가지씩 만들었다. 같은 종류 안에서 입력 하나만 바꾸고 조립 관계가 유지되는지, 어떤 형상을 다시 쓸 수 있는지 확인했다.

**결과**　카메라·스탠드·주전자는 형상 자산을 전부 유지하면서 다른 모습을 만들 수 있었다. 선인장은 기존 부품의 위치와 형상을 그대로 두고 가지를 추가할 수 있었다. 다만 꽃처럼 작은 장식이 실제로 차지하는 삼각형 수는 컸다.

![왼쪽 위부터 해안 등대, 수상비행기, 이안 반사식 카메라, 관절식 스탠드, 법랑 주전자, 꽃 핀 선인장의 CPU 미리보기](verification/gallery/gallery.png)

## 만들고 바꿔 본 결과

각 행의 부품 수는 배치 수다. 동일 자산 수는 기본형의 형상과 색상으로 정한 버전이 변경형에도 있는 개수다. 삼각형 수에는 같은 메시를 여러 번 배치한 횟수를 반영했다. 수치가 같은 경우 한 번만 적었다.

| 모델 | 입력 변경 | 부품 | 동일 자산 / 기본형 | 삼각형 | 달라진 화면 |
| --- | --- | ---: | ---: | ---: | ---: |
| [해안 등대](../../../examples/procedural-modeling/gallery/lighthouse.ts) | 전망대 높이 6 → 8 m | 90 | 26 / 30 | 5,640 | 8.65% |
| [수상비행기](../../../examples/procedural-modeling/gallery/seaplane.ts) | 날개 폭 10 → 12 m | 76 | 35 / 37 | 6,388 | 2.13% |
| [이안 반사식 카메라](../../../examples/procedural-modeling/gallery/camera.ts) | 렌즈 전진 거리 2.6 → 13 mm | 59 | 35 / 35 | 6,932 | 9.91% |
| [관절식 스탠드](../../../examples/procedural-modeling/gallery/lamp.ts) | 아래 팔 기울기 0.62 → 0.28 rad | 47 | 21 / 21 | 7,936 | 14.19% |
| [법랑 주전자](../../../examples/procedural-modeling/gallery/kettle.ts) | 몸통 지름 0.22 → 0.28 m | 30 | 21 / 21 | 8,016 | 27.74% |
| [꽃 핀 선인장](../../../examples/procedural-modeling/gallery/cactus.ts) | 가지 2 → 4개 | 89 → 107 | 20 / 20 | 22,088 → 29,760 | 5.16% |

한 쌍의 모든 정점을 함께 담는 카메라를 정하고 두 장을 같은 시점·배율·조명으로 그렸다. 640 × 640 화면에서 RGB 중 한 채널이라도 8/255 이상 달라진 픽셀을 한 번씩 셌다. 그림자와 가림도 포함되므로 이 비율은 변화의 가시성을 해석할 때만 쓴다. 각 모델의 실제 크기와 완성도는 이 수치로 비교하지 않는다.

### 무엇이 잘 됐는가

- **등대와 수상비행기**　등대는 몸통 띠 네 개의 단면이 바뀌었다. 출입문은 고정되고 전망대와 난간, 등실, 지붕의 기준점은 같은 거리만큼 올랐다. 비행기는 동체를 유지하면서 양쪽 날개 끝이 1 m씩 늘어났다. 이 시점에서는 날개가 겹쳐 변화가 작게 보여 날개 끝과 양쪽 지지대의 연결 좌표도 검사했다.
- **카메라와 스탠드**　두 렌즈의 중심축을 유지한 채 각 렌즈가 10.4 mm 전진했다. 스탠드는 첫 시도에서 팔 길이를 좌표로 역산하고 스프링을 자세에 맞춰 다시 그려 자산 3개의 버전이 달라졌다. 팔 길이와 나선을 팔의 로컬 좌표로 고정하고 배치만 회전시켰다. 이제 두 자세에서 21개 자산이 전부 같고, 13개 각도에서 스프링 양 끝과 고정핀 중심이 맞는다.
- **주전자와 선인장**　주전자는 회전 단면과 손잡이 곡선을 유지하고 가로 배율과 부착점을 바꿨다. 몸통 폭이 달라져도 두 경첩에 손잡이 끝이 맞는다. 선인장은 가지 위치를 순서대로 추가해 기존 89개 부품을 그대로 보존했다. 변경형에 형상 자산은 2개, 배치는 18개 추가됐다.

### 다음 개선의 우선순위

1. **작은 장식의 분할 수를 먼저 줄여 볼 가치가 있다.** 선인장에 추가한 삼각형 7,672개 중 6,160개가 꽃 두 송이에 쓰였다. GLB 매핑에서 가지별 꽃잎 여섯 개와 꽃술 한 개가 각각 440개다. 같은 메시를 공유해도 반복해서 그릴 삼각형은 남는다. 다음 실험에서는 꽃의 근접·원거리 화면으로 윤곽과 삼각형 수를 함께 비교할 수 있다.
2. **자주 바뀌는 값은 부품의 기준점으로 표현하면 유용하다.** 이번에는 렌즈 축과 스프링 고정점을 예제 함수가 계산했다. 여러 예제에서 같은 연결 규칙이 반복되는지 확인한 뒤 공통 연산으로 추출할 만하다. 엔진 공개 API는 유지했다.
3. **편집 기록과 정적 배포본을 구분해야 한다.** 매개변수를 바꿔 전체를 다시 만드는 경로와 이미 만든 부품 하나를 편집하는 경로를 별도로 검증했다. 레시피에서 재생성하면 기존의 수동 편집을 자동 병합하지 않는다.

## 결과를 직접 열고 수정하기

Node.js 24.18.0과 저장소 의존성을 사용했다. 저장소 루트에서 아래를 실행한다. 출력 경로는 새 폴더여야 한다.

```sh
E=examples/procedural-modeling
mkdir -p artifacts
out=$(mktemp -d ./artifacts/gallery-01.XXXXXX)
node --import tsx "$E/gallery.ts" "$out/models"
node --import tsx "$E/gallery/compare.ts" "$out/models"
printf '%s\n' "$out/models/index.html"
```

`index.html`을 열면 나란히 보기, 기본형, 변경형을 선택할 수 있다. 각 GLB 링크는 같은 폴더의 하위 경로를 사용한다. 파일을 옮길 때는 전체 폴더를 함께 옮긴다. 화면에는 CPU로 미리 그린 PNG가 들어 있다.

```sh
base="$out/models/lighthouse/lighthouse"
node --import tsx packages/cli/src/main.ts inspect model --file "$base.source.json" --assets "$base.assets.json" --json
node --import tsx "$E/gallery.ts" "$out/tower-7m" "$base.recipe.json" 7
```

위 예시는 등대 원본을 검사하고 전망대가 7 m인 새 등대를 만든다. 허용 범위와 단위는 아래와 같다.

| 모델 키 | 레시피 필드 | 허용 범위 | 검사한 설정 수 |
| --- | --- | --- | ---: |
| `lighthouse` | `balconyHeight` | 5~9 m | 9 |
| `seaplane` | `span` | 8~13 m | 9 |
| `camera` | `extension` | 0~16.25 mm | 9 |
| `lamp` | `angle` | 0.22~0.82 rad | 13 |
| `kettle` | `width` | 0.18~0.30 m | 13 |
| `cactus` | `branches` | 0~4의 정수 | 5 |

- `*.recipe.json`과 [예제 생성 함수](../../../examples/procedural-modeling/gallery/catalog.ts)는 입력값으로 조립체를 다시 만든다.
- `*.source.json`과 `*.assets.json`은 [엔진 편집 원본](../../guides/presentation/modeling.ko.md)이다. `workshop@3`의 `part.asset@1`과 `part.place@1`으로 부품과 배치를 연결한다. 이 두 파일은 함께 보관한다.
- `*.glb`는 정적 표시용이다. `*.glb.json`에는 노드 대응표와 GLB에 보존되지 않는 호출, 이력, 선택, 다각형, 코너 정보가 기록된다.

## 검증 범위

```sh
npm run check
node_modules/.bin/tsc --noEmit -p "$E/tsconfig.json"
node --import tsx --test --test-concurrency=2 tests/modeling*.test.ts "$E"/gallery/*.test.ts "$E/p3-glb.test.ts"
```

- 회귀 검사 169건을 통과했다. [조립 검사](../../../examples/procedural-modeling/gallery/catalog.test.ts)는 양 끝과 중간값을 포함한 설정 58개에서 조립 기준점, 바닥 접촉, 부품 ID와 메시 생성을 확인했다. 6개 편집 세션에서 부품 하나를 1 cm 이동하고 오래된 수정 요청을 거절한 뒤 되돌렸다.
- 기본형과 변경형 12개의 저장 파일을 공식 CLI로 열어 배치와 메시 수를 확인했다. GLB 12개를 [기존 비교기](../../../examples/procedural-modeling/p3-glb.ts)로 다시 읽었다. 표시 메시와 재로드 결과의 위치·법선·접선·UV·경계·재질 성분별 최대 절대 차이는 `1.78 × 10⁻¹⁵` 이하였다. 허용치는 `10⁻⁵`이며 이 수치는 물리적인 제작 공차를 뜻하지 않는다.
- [화면 생성](../../../examples/procedural-modeling/gallery/studio.ts)은 엔진이 만든 실제 삼각형, 기존 CPU 참조 카메라와 BVH, 예제 전용 조명을 사용한다. 실시간 WebGL2·WebGPU의 재질·속도, 모든 부품 사이의 간섭, 기계 동작이나 유체 흐름은 검증 범위 밖이다. 예를 들어 주전자는 주둥이 입구를 형상과 색으로 표현한 소품이다.
- 형상 자산 버전의 일치는 두 결과에 같은 입력이 들어갔다는 뜻이다. 이번 생성기는 각 원본을 다시 열어 검사한다. 런타임 캐시 적중률과 시간 절감은 측정하지 않았다. [04 측정 기록과 05 교차 검증](progress.ko.md#04-persistent-통합-측정)은 이 예제 평가와 별도로 관리한다.
