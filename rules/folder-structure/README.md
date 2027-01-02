# 엔진, 라이브러리, 팩과 예제의 폴더 구조

파일을 추가할 때 다른 프로젝트에서 무엇을 그대로 가져갈지 먼저 정한다. 같은 에셋의 선언은 한 곳에서 관리한다.

| 위치 | 책임 | 예 |
| --- | --- | --- |
| `packages/` | 여러 대상에 적용할 수 있는 엔진 연산, IR, 실행 계획과 도구 | [텍스처 생성·관측 함수](../../packages/rendering/src/features/material/texture/index.ts), 모델링 연산 |
| [libraries/](../../libraries/README.md) | 개별적으로 재사용할 에셋, 편집 가능한 선언과 도메인별 합성 함수 | [재질 카탈로그](../../libraries/materials/catalog/index.ts), [콘크리트](../../libraries/materials/concrete.ts) |
| [packs/](../../packs/README.md) | 특정 환경이나 목적에 맞게 라이브러리를 선택하고 조합하는 묶음 | [Poly Haven](../../packs/materials/poly-haven/index.ts), [아이슬란드 화산](../../packs/environments/iceland-volcanic/index.ts) |
| [examples/](../../examples/README.md) | 작품, 데모, 장면별 배치와 상호작용, 사용 예 | [재질 구체](../../examples/rendering/materials/sphere/), [안뜰 배치](../../examples/rendering/materials/catalog/placement.ts) |
| [skills/](../../skills/everlight/SKILL.md) | AI가 기능을 찾고 제작하고 평가하는 방법 | 재질 합성, 관측과 재생 절차 |
| [docs/](../../docs/README.md) | 설계와 결정 이력, 실험 조건·후보·평가 기록 | [재합성 비교](../../docs/features/spatial-analysis/reconstruction.ko.md) |

## 소유 위치와 의존 방향

- 예제와 게임은 필요한 팩, 라이브러리 또는 엔진 공개 API를 직접 쓸 수 있다. 팩은 라이브러리와 엔진에, 라이브러리는 엔진 공개 API와 명시한 다른 라이브러리에 의존할 수 있다. 순환 의존을 만들지 않는다.
- 엔진 런타임과 기본 배포물은 특정 에셋이나 팩을 불러오지 않는다. 에디터의 카탈로그 화면, 제작 CLI와 통합 시험은 소비자로서 필요한 라이브러리를 선택한다. 라이브러리와 팩은 예제, 실험 파일, 로컬 작업 경로에 의존하지 않는다.
- 여러 프로젝트가 개별적으로 쓰는 함수는 `libraries/<분야>/`에 둔다. 예를 들어 암석 사이에 공유하는 풍화 합성식은 `libraries/rocks/functions/`에 둔다. 다른 도메인에도 필요한 기본 연산으로 검증되면 기존 엔진 패키지를 먼저 검토한다.
- 개별 에셋은 `libraries/<분야>/<분류>/<에셋>/`에 형상, 재질과 인자를 함께 둘 수 있다. 공통 함수와 데이터로 다수를 생성하는 카탈로그는 그 선언을 그대로 관리한다. 기존 식별자와 판, 물리 단위, 의존 함수와 시드를 보존한다.
- 팩은 `packs/<목적>/<이름>/`에 둔다. 라이브러리의 공개 키나 공개 파일을 참조하고 팩 전용 배치와 설정만 추가한다. 지형, 게임플레이, UI 등에도 같은 기준을 적용한다. 실제 항목이 생길 때 폴더를 만든다.
- 독립 패키지에는 `package.json`으로 이름, 버전, 진입점과 의존성을 선언한다. 라이브러리는 `@everlight/<분야>`, 팩은 `@everlight/pack-<이름>`을 우선한다. 루트 경로 매핑과 실제 소비 환경에서 해석되는지 확인한다.

## 제작 자료와 검증

원본 스캔과 실험 중간물은 제작 환경에 둔다. 출처, 이용 범위, 가설, 비교 결과와 동결된 실험 후보는 연구 기록으로 관리한다. 원본 없이 재생하는 결과물은 필요한 IR과 함수만 제공한다. 장치별 베이킹 캐시와 생성 중간 버퍼는 재사용 선언에 포함하지 않는다.

이동할 때는 호출 코드, 생성기, 공개 진입점, 문서와 재현 명령을 함께 갱신한다. 이동 전후의 키·변형·그래프와 재생 결과를 비교하고, 팩 소비자가 선택하지 않은 카탈로그나 예제에 의존하지 않는지 확인한다. 과거 실험의 원장과 측정값은 보존한다.

[결정 이력](../../docs/records/history.ko.md#폴더-구조) · [설계 헌법](../constitution/README.md) · [엔진 사용법 찾기](../engine-usage/README.md)
