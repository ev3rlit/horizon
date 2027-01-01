# Composable Learning 첫 리뷰 · Poly Haven 머티리얼 재현

2027-01-01 · [검토한 초안](proposal-initial.ko.md) · [개정 제안서](proposal.ko.md) · [CPU 실험과 재현 코드](verification.ko.md) · [함수 합성 자동 탐색 · 02 작업본](../spatial-analysis/baseline.ko.md#L22) (`../composition-search/proposal.ko.md`) · [재질 카탈로그](../procedural-material/catalog/progress.ko.md)

> 이 리뷰의 절 번호와 보완 의견은 초안을 기준으로 한다. [개정안의 역할 분담](proposal.ko.md#responsibilities)에 따르면 외부 AI가 실험을 설계하고 결과를 선택한다. 아래의 탐색기와 판정식은 AI가 필요에 따라 활용할 수 있는 기존 도구다.

**실행 가능한 지식을 학습하고 다시 합성한다는 방향을 권한다.** 첫 사례에서 배울 지식은 “어떤 표면에서 안료와 요철이 같은 무늬를 써도 되는가, 언제 둘을 분리해야 하는가”다. 기존 재질 그래프에서 이 선택을 바꾸고 결과를 실행·저장할 수 있다. 다음 재질을 같은 비용으로 더 잘 재현하거나, 같은 수준까지 더 적은 평가로 도달하는지가 학습의 가치를 가른다.

현재 카탈로그의 `concrete_debris`에는 이미 04B에서 고른 계수와 분리된 두 신호가 들어 있다. **이 답을 열어 같은 답을 찾으면 재생만 입증된다.** 현재 선언은 회귀 기준으로 보존하고, 규칙을 발견하는 시험에서는 정답을 가린 시작점과 독립적인 비교군이 필요하다.

## 1. 구현 전에 보완할 점

| 우선순위 | 제안서에서 생기는 문제 | 권고 |
| --- | --- | --- |
| 높음 · [§20](proposal-initial.ko.md#poly-haven) | 기존 카탈로그의 색·보정·미세 구조에 이미 목표 재질의 정보가 들어 있다. 다른 ID를 골라도 미사용 자료라는 보장이 없다. | 기존 재질 복원, 미사용 조건 검증, 새 원본으로의 전이를 분리한다. 처음부터 허용할 사전 지식과 적합에 쓰는 관측을 기록한다. |
| 높음 · [§5](proposal-initial.ko.md#L91), [§10](proposal-initial.ko.md#L360) | 모델을 IR 하나로만 부르면 편집 원본, 실행 계획, 학습한 부분과 검증 근거의 경계가 모호하다. | 원본은 버전이 있는 재질 선언으로 둔다. 다른 그래프에 끼울 함수나 편집 규칙, 그 적용 조건과 근거를 함께 보존한다. 실행 계획은 다시 만든다. |
| 높음 · [§9](proposal-initial.ko.md#L323), [§18](proposal-initial.ko.md#L558) | 가중합 하나로 순위를 정하면 누락된 계측이나 기존 통과 항목의 손실을 가릴 수 있다. 편집 명령이 성공해도 결과 그래프는 무효일 수 있다. | 실행 가능성, 필수 관측의 완전성, 회귀 여부를 먼저 검사한다. 통과한 후보 사이에서 품질과 비용을 비교한다. |
| 중간 · [§4](proposal-initial.ko.md#L73), [§8](proposal-initial.ko.md#L278) | 정적 시편마다 월드를 만들면 그래프만으로 실행 가능한 비교가 월드 생명주기에 묶인다. | 정적 필드는 독립 평가한다. 날씨나 마모 이력처럼 시간에 따라 상태가 바뀌는 실험에서 월드와 스냅샷을 연결한다. |
| 중간 · [§19](proposal-initial.ko.md#L585), [§21](proposal-initial.ko.md#L622) | 구조 탐색과 재사용이 뒤로 밀려 초기 단계에서는 계수 최적화만으로 성공을 선언할 수 있다. | 첫 검증부터 연결 한 곳의 선택, 다른 재질에 적용, 같은 예산의 대조군까지 포함한다. 일반화된 알고리즘 목록은 이 실험의 결과로 우선순위를 정한다. |

## 2. 기존 선언을 어디까지 쓸 수 있나

[설계 헌법 §14](../../../rules/constitution/README.md#L703)에 따라 **재질의 의미는 재질 선언이, 탐색 허용 범위와 판정은 실험 선언이 소유**하도록 권한다. [함수 합성 자동 탐색 제안 · 02 작업본](../spatial-analysis/baseline.ko.md#L22) (`../composition-search/proposal.ko.md#L60`)은 한 문제에서 편집 가능한 후보를 만드는 절차를 다룬다. Composable Learning은 그 결과 중 무엇을 다음 문제에 가져갈지, 얼마나 도움이 됐는지까지 다룬다. 두 피처가 후보 생성기와 평가기를 따로 갖는 일을 피할 수 있다.

| 책임 | 현재 쓸 수 있는 경로 | 연결할 부분 |
| --- | --- | --- |
| 원본과 후보 | 예제 [catalog.openCatalogEntry](../../../examples/rendering/materials/catalog/index.ts#L17) → 공개 [material.createMaterialGraph](../../../packages/rendering/src/features/material/graph.ts#L289) | 그래프 지문과 바꿀 호출 경로를 고정한다. 후보마다 같은 원본에서 `graph.propose`로 변경안을 만든다. |
| 필드 합성 | [field.detailBand@1](../../../examples/rendering/materials/catalog/art-detail.ts#L10), [두 호출과 표면 연결](../../../examples/rendering/materials/catalog/art-detail.ts#L159) | 좌표·영역·시드를 유지한 채 신호를 공유하거나 분리한다. 실제 길이는 m, 강도는 비율로 구분한다. |
| 수치·구조 탐색 | [material.searchMaterials](../../../packages/rendering/src/features/material/research-search.ts#L174) | 구조 이름을 실제 편집 명령으로 해석할 책임은 호출자에게 있다. [기존 optimize 예제](../../../examples/rendering/materials/tool.ts#L241)의 모래·박리·색조 조합을 이 사례의 탐색 공간으로 교체한다. |
| 관측·집계 | [material.bakeMaterial과 material.materialSamples](../../../packages/rendering/src/features/material/bake.ts#L61), [material.compareMaterial](../../../packages/rendering/src/features/material/research-quality.ts#L148), [조건별 집계](../../../packages/rendering/src/features/material/research-benchmark.ts#L28) | CPU 채널 비교와 실제 조명 캡처를 분리한다. 기존 집계처럼 `operation.collection.groupBy`와 `operation.compile`로 조건별 통계를 만들고, [04B 판정식](../procedural-material/catalog/microstructure/decision.mjs#L75)은 독립적으로 재생한다. |
| 저장과 복원 | [material.packMaterialGraph와 material.restoreMaterialGraph](../../../packages/rendering/src/features/material/bundle.ts#L27) | 실행에 필요한 정의와 호스트 버전을 묶는다. 적용 조건, 부모, 실패 기록, 관측과 재사용 성적은 묶음 지문을 참조하는 별도 실험 기록에 둔다. |

**새 원시 연산을 추가할 근거는 이번 실험에서 발견하지 못했다.** [탐색의 양방향 수치 후보](../../../packages/rendering/src/features/material/research-search.ts#L81)와 재질별 집계는 이미 공통 연산을 컴파일해 실행한다. 표본 생성과 GPU 제출, 파일 저장은 호스트 효과로 남기고 순수한 후보 생성·판정과 분리할 수 있다. [게임 시험 컴파일러](../../../packages/engine/src/trials/index.ts#L33)는 게임과 입력 기록을 받는다. 재질 파일을 그대로 받는 범용 실행기로 간주하면 안 된다.

## 3. 첫 사례에서 바꿀 연결 하나

`concrete_debris`를 열면 최상위에는 `material` 호출 하나가 보인다. 이를 전개하면 같은 정의를 서로 다른 크기와 시드 오프셋으로 부르는 두 경로가 드러난다.

```text
layout.fill ─┬─ pigmentGrain (37.11 mm) → gradient → tint ──┐
             └─ reliefGrain   (6.45 mm) → pores.amount ────┴→ displace → 표면
```

- **분리형**은 두 신호를 유지한다. 안료 입자의 크기를 바꿔도 요철의 크기는 유지할 수 있다.
- **공유형**은 `pores.amount`의 공급자를 `pigmentGrain.value`로 교체한다. 이때 안료 입자의 크기를 바꾸면 굴곡도 달라질 수 있다. 독립 편집이 필수라면 공유형은 대조군으로만 둔다. 연결 하나를 바꿔도 원래 호출이 남을 수 있어 비용 절감은 별도 측정한다.
- **효과 분리**에는 [04B의 네 상태](../procedural-material/catalog/microstructure.ko.md#L76)를 쓴다. 둘 다 끔, 안료만, 요철만, 둘 다 켬은 각 층의 기여를 묻는다. 공유·분리는 두 층이 어떤 신호를 읽는지 묻는다. 깊이만 0으로 두면 기존 바탕의 변위와 보정은 남을 수 있다.

[재현 실험](verification.ko.md)에서 두 재질의 그래프를 전개해도 표본은 같았다. 공급자를 바꾸자 밑색·거칠기·금속성은 유지되고 법선과 높이가 달라졌다. 같은 편집 규칙을 `aerial_beach_03`에도 적용해 저장·복원했다. 두 구조를 탐색기에 넘기면 인공 목표와 같은 연결을 찾았고, 필수 자료가 빠져 있어 최종 선택은 비어 있었다.

### 어느 재질에 이 규칙을 적용할 수 있나

878개 중 두 호출이 있는 608개를 조사했다. **292개는 두 호출의 영역 참조가 다르고, 166개는 요철 깊이의 기본값이 0이다.** 두 조건은 26개에서 겹친다. 영역이 같고 깊이가 양수인 176개는 연결 비교를 시작하기 좋은 집합이다. 개별 후보의 적합성은 따로 검사한다.

1. 영역이 다르면 같은 필드를 공유하는 순간 요철이 생기는 위치까지 이동할 수 있다. 영역을 고정한 실험에서는 직접 연결을 제외한다. 두 마스크를 보존하면서 노이즈만 공유할 수 있는지 [기존 정의](../../../examples/rendering/materials/catalog/art-detail.ts#L10)를 전개해 검토한다.
2. 깊이가 0이면 신호를 바꿔도 표면에 드러나지 않을 수 있다. 깊이 변경이 허용된 실험에서만 유효 범위 안의 양수로 바꿔 기여를 대조한다. 나머지 270개에는 이 규칙을 강제로 적용하지 않는다.
3. 다른 재질로 넘길 것은 두 신호의 역할·단위·연결 조건과 탐색 순서다. `layout.fill` 같은 지역 이름, 색 팔레트, 물리 크기, 적합 계수를 그대로 덮어쓰지 않는다. 연결을 전개할 때도 대상의 실제 포트와 의존성을 다시 확인한다.

## 4. 잘못된 후보를 채택하지 않는 방법

**명령 처리와 실행 가능성을 구분한다.** [그래프 평가 코드](../../../packages/rendering/src/features/material/graph.ts#L305)는 무효 편집에서는 직전 정상 계획을 남긴다. 실제로 깊이에 −1을 넣자 `propose`의 `ok`는 참, 결과의 `valid`는 거짓이었고 이전 계획 객체가 유지됐다. 후보를 채점할 때는 `ok`, `valid`, `plan`의 존재, `lastGoodDigest === digest`를 모두 검사한다. 제안 시 원본 지문도 넘겨 오래된 변경을 거절한다.

**저해상도 점수를 탈락 기준으로 쓰지 않는다.** 이번 CPU 실험에서 `concrete_debris`의 미세 요철 깊이를 0으로 만들자 128 격자 중앙에서는 법선 성분이 하나도 달라지지 않았고 1024 격자 중앙에서는 3,072개가 모두 바뀌었다. [과거 04B 후보 재생 · 02 작업본](../spatial-analysis/baseline.ko.md#L23) (`../composition-search/material-04b.ko.md#L18`)에서도 안료만 조정한 안은 128²에서 95.55점이었지만 1K에서 요철이 미달했다. 두 층을 함께 조정한 안은 각각 95.06점과 93.09점으로 두 조건을 통과했다.

**평가 정책을 구분한다.** [공개 품질 판정](../../../packages/rendering/src/features/material/research-quality.ts#L34)은 7개 항목 각각 80점 이상, 종합 90점 이상을 요구한다. [04B](../procedural-material/catalog/microstructure/decision.mjs#L75)는 이전 통과 항목 보존과 주파수·진폭 변화도 본다. [탐색기](../../../packages/rendering/src/features/material/research-search.ts#L138)는 최악 시드 점수와 GPU 시간·메모리·바이트·연산 수까지 확인한다. 각 정책의 판정과 버전을 남긴다. 기존 도구의 `selected ?? bestProxy`는 검토할 제안을 보여 주는 데만 쓴다. 자료 누락과 품질 미달을 구분하고, 합성 후에는 전체 출력을 다시 측정한다.

## 5. 학습의 효과를 입증할 비교

| 시험 | 시작점과 비교군 | 무엇을 판정하나 |
| --- | --- | --- |
| 기록 재생 | 보관된 04B 후보와 원래 판정식 | 608개 선택과 거절 근거를 재현하는지 확인한다. 이번 검산에서 선택은 608개 모두 일치했다. |
| 구조 발견 | 현재 답과 계수·보정 이력을 가린 공통 바탕에서 시작한다. 고정 구조의 계수 탐색과 연결까지 허용한 탐색을 비교한다. | 같은 예산에서 두 해상도의 필수 조건을 더 많이 충족하는지 확인한다. 미리 열거한 구조의 선택과 새 연결 생성은 별도 기록한다. |
| 지식 재사용 | 새 원본에서 같은 구조·수치 공간을 열고, 한쪽에만 다른 재질에서 얻은 선택 규칙을 제공한다. 양쪽이 볼 수 있는 목표 표본은 같다. | 같은 평가 횟수에서의 통과 수와 첫 통과까지의 고비용 평가 횟수·시간을 비교한다. 재사용 때문에 악화된 재질과 규칙을 적용하지 못한 재질도 센다. |
| 일반화 | 선택을 마친 뒤 봉인한 원본·시드·조명·시점에서 다시 평가한다. | 새 조건에서도 기존 통과 항목을 유지하는지 본다. 목표 원본으로 추가 적합했다면 그 결과는 적응 시험으로 분리한다. |

[참조 등록과 분할 검사](../../../packages/rendering/src/features/material/research-reference.ts#L55)로 원본 ID·출처·파일 지문을 고정하고, [기존 품질 계약](../procedural-material/catalog/quality.ko.md)에 맞춰 실제 크기, 색 공간, 법선 방향과 높이 영점을 확인한다. 원본 픽셀은 평가 쪽에서만 읽는다. 이미 원본에 맞춰 만든 [카탈로그의 색과 보정값](../../../examples/rendering/materials/catalog/art.ts#L447)까지 포함한 상태로 시작했다면 기존 재질 개선으로 분류한다. 새 시드만으로 새 원본에 대한 일반화를 주장할 수 없다.

**실험 비용은 후보와 관측으로 나눠 기록한다.** 현재 탐색기는 `slotsPerOrder`를 두 순서에 각각 배정한다. 실패·중복도 슬롯을 쓰고 순서 사이에서는 같은 후보가 다시 평가될 수 있다. 후보 지문과 별도로 참조 판본·격자·영역·시드·조명·장치·평가식 버전을 관측에 묶는다. 같은 조건의 계산을 공유해도 각 탐색의 논리적 제출 순서와 비용을 보존한다. 재사용 규칙을 처음 찾은 비용도 별도 공개한다.

**권고하는 첫 산출물**은 재실행 가능한 재질 묶음 하나, 다른 재질에 적용할 수 있는 조건부 편집 규칙 하나, 그 규칙을 쓰고 빼고 비교한 성적표다. 새 원본에서 이득이 확인되지 않으면 검증된 재질만 보존하고 해당 규칙은 실험 후보로 남긴다. 이번 리뷰에서 확인한 범위는 그래프 합성·복원, 제한된 구조 선택과 과거 결과 재생까지다.
