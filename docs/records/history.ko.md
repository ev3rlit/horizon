# Everlight 결정 이력

사용자가 이미 설명하거나 결정한 내용을 모은 문서입니다. **작업 전에 읽고, 여기에 있는 결정은 다시 묻지 않습니다.** 새 결정이 나오면 해당 항목을 고치고 날짜를 남깁니다. 결정이 바뀌면 이전 내용과 바뀐 이유도 함께 적습니다.

- **결정**은 사용자가 직접 말한 내용이며 그대로 따릅니다.
- **제안**은 AI가 분석하면서 낸 의견입니다. 사용자가 확정하지 않았으므로 근거로만 씁니다.

[설계 헌법](../../rules/constitution/README.md) · [개발 기록](README.md)

## 한눈에 보는 결정

| 주제 | 결정 | 날짜 |
| --- | --- | --- |
| [Spatial Analysis](#spatial-analysis) | 엔진 공통 공간 관측 기능을 독립 피처로 두고, 공통 함수와 도메인별 프로파일을 합성한다. [첫 적용 대상](../features/spatial-analysis/proposal.ko.md#material)은 이미지와 절차적 텍스처·머티리얼이다. | 2027-01-01 |
| [Composable Learning](#composable-learning) | 외부 AI가 가설과 IR 변경을 결정한다. 머티리얼에는 Spatial Analysis의 [텍스처·머티리얼 프로파일](../features/composable-learning/texture-analysis/proposal.ko.md)을 도입한다. [개정 제안서](../features/composable-learning/proposal.ko.md)의 첫 적용 사례는 [Poly Haven 머티리얼 재현](../features/composable-learning/proposal.ko.md#poly-haven)이다. | 2027-01-01 |
| [Virtualized Field System](#virtualized-field) | 가상화된 필드를 기반으로 Radiance·Matter·Particle·Physics·Cloud·Volumetric Field를 발전시킨다. [P0~P4 통합 구현](../features/virtualized-field/progress.ko.md)은 별도 워크트리에서 진행한다. | 2027-01-01 |
| [Virtualized Radiance](../features/virtualized-radiance/contract.ko.md) | [내부 기준](../features/virtualized-radiance/proposal.ko.md#field-review)은 Virtualized Field의 대역별 방향 복사휘도 W/(m²·sr)로 정했다. 자체 엔진이므로 외부 엔진의 측광 관례에 맞출 필요가 없고 저작·표시 표현은 유연하게 둔다. 기존 절차적 서울 장면 전체를 제거하고 엔진 구현과 [야경 원본](../features/virtualized-radiance/references/seoul-panorama.png)을 유지하도록 했다. 이후 원본을 재현하기 위한 [공간 설계](../features/virtualized-radiance/seoul-space.ko.md)만 요청했다. 이후 [작은 기준 장면에서 가림 수정과 방향별·집계 계산 비교](../features/virtualized-radiance/acceptance.ko.md#band-results)를 재개했다. 이어서 [03 Ultra의 P0~P4 전체](../features/virtualized-radiance/progress-03.ko.md)를 독립 기준 장면과 대규모 합성 입력으로 진행하도록 했다. 03 통합과 04 측정에서는 서울 제작과 그 장면의 시각 판정을 보류했다. 이후 [04 Persistent 측정과 개선](../features/virtualized-radiance/progress-04.ko.md)을 03 통합본 `6885f6bc`에서 진행하도록 했다. 자동 갱신 비용의 목표는 실행 가능한 최적 경로의 110% 이하다. 실측이 뒷받침하는 변경만 최대 4개까지 시험하고 기각도 포함한다. 05 Ultra는 별도 후속 작업이다. 이후 사용자가 원본 구도를 오래 감상할 수 있도록 [고정 카메라 야경 한 장면](../features/virtualized-radiance/seoul-space.ko.md#night-view)을 요청했다. 이동용 레벨과 기존 절차 도시 복원은 범위에 넣지 않는다. 구도와 밝기의 기준을 잡은 뒤에는 감상용 장면에 [어두운 색조와 빛의 확산](../features/virtualized-radiance/seoul-space.ko.md#after-hours)을 적용해 원본보다 극적인 분위기를 만들기로 했다. 사용자가 가장 선호한 [Dream Radiance](../features/virtualized-radiance/seoul-space.ko.md#dream-radiance)를 기본 색감으로 정하고, 구역별 밝기 변화와 흐르는 대기, 유리 반사광을 더한다. 이후 이 구도를 [대규모 창 조명 시연](../features/virtualized-radiance/seoul-space.ko.md#window-grid)으로 확장한다. 창 개수와 발광면 개수를 구분해 표시한다. | 2027-01-02 |
| [Semantic Input System](#semantic-input) | 05에서 병렬 처리 예산과 호스트·워커의 누적 할당량을 검증했다. 실물 장치 시험은 보류하고, 반복 성능은 워커 예열 후 측정한다. 원격 전송과 스트리밍은 후속 범위다. | 2026-12-31 |
| [Virtualized Global Illumination](#virtualized-gi) | 기존 Virtualized Representation 폴더를 유지하고, 두 시스템의 통합 제안을 독립 피처 `virtualized-gi/v1/`에 둔다. | 2026-12-31 |
| [Virtualized Representation](#virtualized-representation) | 원문과 최종 제안을 보존하고 별도 워크트리에서 P1-S를 포함한 P0~P4를 한 번의 03 Ultra로 구현·검증한다. | 2026-12-31 |
| [Continuous & Composable Authoring System](#continuous-authoring) | 연속적인 월드 저작 환경의 초안을 현재 엔진과 대조하고 피처 제안서로 정리한다. | 2026-12-29 |
| [범용 함수 합성 캔버스](#범용-함수-합성-캔버스) | 합성 가능한 엔진 함수를 에디터의 공간 캔버스에 직접 놓고 연결하는 방법을 [독립 피처 제안](../features/function-composition-canvas/proposal.ko.md)으로 남긴다. | 2026-12-27 |
| [선언형 절차적 머티리얼](#선언형-절차적-머티리얼) | [기존 구현](../features/procedural-material/progress.ko.md)과 [01 분석](../features/procedural-material/catalog/analysis.ko.md)을 바탕으로 Poly Haven 878개와 추가 재료군의 [03 통합 구현과 검증 범위](../features/procedural-material/catalog/progress.ko.md), [04B 추가 개선](../features/procedural-material/catalog/development.ko.md#micro)을 기록한다. | 2026-12-29 |
| [카메라와 시네마틱](#카메라와-시네마틱) | 기존 워크트리에서 [카메라 워킹과 샷 연출](../features/cinematic-engine/v2/proposal.ko.md)을 후속 피처로 계획한다. [S U B L I M E](../features/cinematic-engine/demo.ko.md)는 이후 별도 제작한다. Passage는 제외한다. | 2026-12-27 |
| [Widget과 UI Authoring](#후속-인터페이스-피처) | v3에서는 누구나 파운데이션을 만들 수 있는 엔진의 공개 기반과 같은 기반으로 만든 Everlight 기본 파운데이션을 함께 제공한다. | 2026-12-27 |
| [모션·리깅·형상 변형](#모션리깅형상-변형) | 캐릭터 애니메이션에서 생물·기계·식물과 물리 변형까지 범위를 넓혀 패키지와 함수, 데모 사례를 설계한다. [기존 이력](#캐릭터와-애니메이션) | 2026-12-27 |
| [검은 모래 도보 체험](#검은-모래-도보-체험) | 2분짜리 WebGPU 인트로가 끝나면 같은 여행자로 걷고 부양 바이크에 올라타 직접 운전한다. | 2026-12-26 |
| [Spellimals RPG 기획](#spellimals-rpg-기획) | 기존 게임과 Everlight를 활용하는 RPG 본편을 Max에서 한 번에 설계하고 Ultra에서 바로 구현할 수 있도록 한다. | 2026-12-26 |
| [선언형 절차적 모델링](#선언형-절차적-모델링) | [기존 P0~P4](../features/procedural-modeling/prompt.ko.md)는 05 교차 검증을 남겼다. 자동차 v3는 [통합 설계](../features/procedural-modeling/architecture-v3.ko.md)에 따라 [03 Ultra 한 번](../features/procedural-modeling/prompt-v3.ko.md#03-ultra-통합-구현)으로 V0~V4를 구현하고 04 측정·개선과 05 독립 검증을 진행한다. | 2026-12-27 |
| [Everlight Procedural Morphing](#procedural-morphing) | 기린의 성장에서 출발해 변형 결과를 다시 합성할 수 있는 독립 기술을 기획한다. 기존 선언과 함수 합성을 활용해 더 적은 코드로 다양한 변형을 표현한다. | 2026-12-30 |
| [Everlight IR-driven Tree Shaking](#ir-driven-tree-shaking) | 패키지별 Subpath Exports와 IR 선택 연결을 별도 소비자에서 대조하고, 선언과 관찰 결과가 복원 뒤에도 보존되는지 검증한다. | 2027-01-01 |
| [Progressive Composition](#progressive-composition) | 한 합성에 새 선언을 더하고 유효한 중간 결과를 미리 본다. 한 번에 확정한 작업에서도 대화로 요청한 수정은 따로 되돌린다. | 2026-12-29 |
| [Everlight Live Runtime](#everlight-live-runtime) | 에디터와 실행 중인 게임에서 선언·함수와 허용된 상태 변경을 다루는 공통 기술이다. [Live Canvas](#everlight-live-canvas)는 첫 활용 사례다. | 2026-12-29 |
| [Graphics v3 대규모 월드와 원경](#graphics-v3-대규모-월드와-원경) | 원본 FHD·4K에서 대규모 메시를 표현할 일곱 기술과 추가 자료 83종의 [02 설계](../features/graphics/v3/architecture.ko.md)를 기준으로 [03 구현·통합](../features/graphics/v3/delivery.ko.md)을 진행한다. | 2026-12-28 |
| [Graphics v2 공용 렌더링 실행](#graphics-v2-공용-렌더링-실행) | [03 구현과 실기 자료](../features/graphics/v2/execution-implementation.ko.md)를 병합하고 [화질·계측·갤러리 과제](../features/graphics/v2/execution-implementation.ko.md#handoff)를 남긴다. FHD와 4K 원본 해상도를 유지한다. | 2026-12-28 |
| [Graphics v2와 Procedural Modeling v4](#선언형-절차적-모델링) | [배치별 공통 계약](../features/graphics/v2/contract.ko.md)에 맞춰 Rally 07을 제작하고 [같은 촬영표](../features/graphics/v2/acceptance.ko.md)로 형상·광학·사진 적합성을 구분해 검증한다. | 2026-12-27 |
| [인터페이스와 의도](#인터페이스와-의도) | 게임 UI에서 출발해 사람·AI·게임 시스템이 함께 쓰는 인터페이스로 설계 범위를 넓힌다. | 2026-12-26 |
| [Graphics v1](#graphics-v1) | 1~4순위 구현과 실기 평가를 먼저 `main`에 합친다. 후속 데모는 통합된 `main`에서 새 브랜치를 만들어 제작하고 평가한다. | 2026-12-27 |
| 지속 평가 벤치마크 | 제안서 원문을 보존하고 기존 평가 도구를 최대한 활용해 설계안과 단계별 개발 계획을 작성한다. | 2026-12-26 |
| [Networking과 전용 서버](#networking과-전용-서버) | 월드 호스팅과 전용 서버 설계를 먼저 검토하고 단계별 개발 계획과 모드별 프롬프트를 작성한다. | 2026-12-26 |
| [멀티 월드 시뮬레이션과 강화학습](#멀티-월드-시뮬레이션과-강화학습) | Python과의 첫 연결에 gRPC를 사용한다. ML-Agents 참고 내용을 제안서와 P0~P5 개발 계획·프롬프트에 반영한다. | 2026-12-26 |
| [월드 렌더링과 뷰포트](#멀티-월드-시뮬레이션과-강화학습) | `main`에서 02 통합 설계를 마쳤다. 게임의 기본 장면을 공통 뷰포트에서 여는 계약과 18개 시험 기준을 정했다. 다음은 03 Ultra 통합 구현이다. | 2026-12-28 |
| [강화학습 도구와 기본 배치](#멀티-월드-시뮬레이션과-강화학습) | 강화학습 기능은 개별 캔버스 오브젝트로 제공한다. 새 탭은 캔버스만 추가한다. 빈 곳을 우클릭해 도구나 기본 배치 템플릿을 넣는다. 범용 모니터링과 Spellimals 예제를 분리한다. | 2026-12-27 |
| [Precomputed Lighting & Hybrid Rendering](#렌더링) | 별도 베이크 없이 실행 중에 조명을 계산·재사용하고, 네이티브 FHD 이상에서 60 fps 이상을 목표로 한다. | 2026-12-30 |
| [Everlight Unified Path Tracing](#렌더링) | 실시간·오프라인이 GPU 추적·복원을 공유한다. 두 경로 모두 내부 렌더링부터 출력까지 FHD 이상을 유지한다. | 2026-12-30 |
| 렌더링 제안서 | 새 렌더링의 큰 그림이다. 엔진의 핵심이 될 수 있다. | 2026-12-25 |
| 렌더링 개발 범위 | 제안서의 P0부터 P4까지 끝까지 구현한다. 모호한 부분은 묻지 않고 언리얼, 유니티, 후디니, 엔비디아처럼 잘 알려진 방식을 찾아 따른다. | 2026-12-25 |
| 렌더링 개발 재개 | 기존 중단 범위에서 Execution E0~E4와 함께 렌더링 v2 0~D만 재개한다. | 2026-12-26 |
| 실행의 독립성과 합성 | 헌법에 세 원칙을 추가한다. Execution과 렌더링 v2에 각각 구현 제안을 작성한다. | 2026-12-26 |
| [Execution v2와 렌더링 v3](#execution-v2와-렌더링-v3) | 완료한 작업을 먼저 `main`에 반영한다. 개발 중인 기능이 모두 합쳐진 뒤 별도 제목 없이 3D 기술 데모를 구현한다. | 2026-12-26 |
| 완성된 재질과 결과물 | 재사용할 재질은 [라이브러리](../../libraries/materials/README.md)에, 목적별 구성은 [팩](../../packs/README.md)에, 장면별 연출은 예제에 둔다. | 2027-01-02 |
| 기존 실시간 렌더러와 `REALTIME.md` | 엔진의 정체성을 정하기 전에 만든 렌더링 기술 데모다. | 2026-12-25 |
| Studio | 예전 작업을 보관하는 레거시다. | 2026-12-25 |
| Studio 프로젝트 | 새 렌더링이 어느 정도 완성되면 하나씩 `examples/`로 옮긴다. | 2026-12-25 |
| Studio 호환성 | 하위 호환과 동작 호환을 모두 무시해도 된다. | 2026-12-25 |
| 렌더링 백엔드 | WebGPU와 WebGL 2를 모두 지원한다. 나중에 다른 렌더링도 지원한다. | 2026-12-25 |
| [폴더 구조](#폴더-구조) | [작업 규칙](../../rules/folder-structure/README.md)에 따라 `packages/`, `libraries/`, `packs/`, `examples/`의 책임을 분리한다. | 2027-01-02 |
| Studio 폴더 | 데모 전체를 `examples/studio/`로 먼저 옮겨 보관한다. | 2026-12-25 |
| [엔진 사용법 조회](#엔진-사용법-조회) | 영어 기술어로 가이드를 찾아 API와 예제의 호출 위치, 입력별 검사 결과까지 따라간다. | 2026-12-29 |
| 연산과 실행 계획 | 선언·계획·실행을 나누고 `rows`를 범용 `collection`으로 발전시킨다. 문서를 그대로 옮기기보다 기존 엔진의 단순성을 우선한다. | 2026-12-26 |
| [작업 방식](#작업-방식) | 저장소 공통 작업 규칙은 `rules/` 아래에 주제별 폴더로 관리한다. | 2026-12-26 |
| [창작 콘셉트 제한](#창작-콘셉트-제한) | 천문대, 등대, 관측소를 게임·예제·데모·장면의 콘셉트로 사용하지 않는다. | 2026-12-27 |
| [기술 데모 기획과 제작](#기술-데모-기획과-제작) | 모든 기술 데모에서 대표 장면의 설득력과 엔진 선언의 재현·재사용 가능성을 실행 시험과 구분해 검증한다. | 2026-12-27 |
| [Git 작업](../../rules/git/README.md) | `main`에서 커밋한다. 요청 없이 브랜치를 만들거나 바꾸지 않는다. | 2026-12-25 |
| [개발 모드 선택](../../rules/development-mode/README.md) | 03 Ultra 한 번으로 모든 페이즈를 통합한다. 04 Persistent는 시간과 변경안 수를 제한하고 영향 범위부터 검증한다. 05 Ultra는 독립적으로 교차 검증한다. | 2027-01-02 |

<a id="virtualized-field"></a>

## Virtualized Field System

**최종 교차 검증(2027-01-01).** 사용자는 공통 상태 쓰기 개선 후 [05 Ultra](../features/virtualized-field/prompt.ko.md#verify)를 진행하기로 했다. [검증 결과와 수정 내역](../features/virtualized-field/final.ko.md)을 별도 워크트리에 기록한다.

**쓰기 경로 최적화(2027-01-01).** 사용자는 05 전에 타일 편집 비용을 세분해 실측하고 쓰기 단계의 개선을 공통 상태 관리에 반영하기로 했다. C2에서 읽기 경로 개선을 마친 뒤 [04D의 별도 쓰기 판정](../features/virtualized-field/acceptance.ko.md#writes)을 적용한다. 이전 두 변경안을 합산하고 기존 상태·복구 계약과 측정 조건을 유지한다.

**증분 상태와 관측(2027-01-01).** 04B 이후 사용자는 05에 앞서 수송 포함 틱 8 ms를 목표로 변경 영역 갱신과 불변 페이지 공유를 도입하고 관측 복사 문제를 여러 도메인에 공통으로 적용하기로 했다. [04C 설계](../features/virtualized-field/incremental.ko.md)에서 이벤트 기록과 현재 상태 읽기를 구분하고 [기존 3회 한도와 추가 판정](../features/virtualized-field/acceptance.ko.md#incremental)을 유지한다.

**첫 요청(2027-01-01).** [첨부 원문](../features/virtualized-field/original.ko.txt)을 피처 폴더에 보관하고 기존 아키텍처와 구현을 검토한다. [첫 리뷰](../features/virtualized-field/review.ko.md)와 [검산](../features/virtualized-field/verification.ko.md)에서 재사용 가능한 기능과 부족한 조건을 구분했다.

**개정 방향(2027-01-01).** 사용자는 첫 리뷰의 권고를 제안서에 반영하고 가상화된 필드를 공통 기반으로 [Radiance, Matter, Particle, Physics, Cloud와 Volumetric Field](../features/virtualized-field/proposal.ko.md#domains)를 발전시키기로 했다. 기존 실행·관측·표현 기능을 활용하고, 표현 전환과 실제 상태 변경을 구분한다. 원본의 소유권과 보존 의무를 P0에서 다루고 안개의 관측과 모래의 이동으로 먼저 검증한다.

**분석과 통합 설계(2027-01-01).** [01 분석](../features/virtualized-field/analysis.ko.md)과 [02 통합 설계](../features/virtualized-field/contract.ko.md)에서 기존 연산과 관측, 실행과 표현 계획을 합성한다. 물질의 쓰기 권한과 표본의 표시 권한을 구분한다. Matter의 최초 검증 대상인 MICRO WORLD 등 각 피처의 기존 결정은 유지한다.

**구현 격리(2027-01-01).** 사용자의 요청에 따라 P0~P4의 [03 구현과 검증](../features/virtualized-field/progress.ko.md)을 별도 워크트리에서 이어 간다. 기본 체크아웃의 미커밋 변경을 보존한다. [인수 조건](../features/virtualized-field/acceptance.ko.md#stop)에서 요구하는 실기 검사가 남아 있으면 03을 완료로 판정하지 않는다. 이번 요청은 04 단계, 커밋과 푸시를 포함하지 않는다.

**개선 판정(2027-01-01).** 사용자는 60 fps만으로 완료를 판단하기 어렵다며 더 명확한 개선 조건을 요청했다. Virtualized Field의 [04 요청](../features/virtualized-field/prompt.ko.md#improve)에 기준 대비 작업 시간 단축, 반복성, 다른 경로의 회귀와 품질 유지 조건을 구체화했다. [05 최종 검증](../features/virtualized-field/acceptance.ko.md#stop)은 원래 절대 예산을 유지한다.

**04 실행 범위(2027-01-01).** 사용자는 별도 워크트리에서 [04A와 04B](../features/virtualized-field/progress.ko.md#improvement)를 요청했다. 고정한 03 통합본과 각 변경안을 같은 조건으로 5회씩 비교한다. [개선 조건](../features/virtualized-field/acceptance.ko.md#improvement)을 한 변경안이 모두 충족하면 즉시 종료한다. 재개분 포함 3개를 소진하면 미완료로 보고한다. 05, 커밋과 푸시는 이번 범위에서 제외한다.

<a id="semantic-input"></a>

## Semantic Input System

**제안서 작성·검토 요청(2026-12-31).** 사용자가 [전달한 초안](../features/semantic-input/original.ko.txt)의 함수명과 실행 모델이 현재 코드와 다를 수 있어, 실제 구현에 대조한 [제안서](../features/semantic-input/proposal.ko.md)를 피처 폴더에 저장하도록 요청했다. 외부 입력 계약·가상 입력·사건 버퍼를 포함하고 원격 전송과 스트리밍은 후속 Remote Runtime에서 다룬다.

**검토 제안.** [공개 API 대조와 재현](../features/semantic-input/review.ko.md)을 근거로 기존 계산과 질의, UI·GAS를 연결하는 방안을 제시했다. 입력 문법·전달 정책과 [P0~P2의 인수 기준·실험 한도](../features/semantic-input/acceptance.ko.md)는 설계 후보로 남긴다.

**다음 작업 제안(2026-12-31).** 기존 피처의 개발 순서에 맞춰 [단계별 계획](../features/semantic-input/development.ko.md)과 [모드별 프롬프트](../features/semantic-input/prompt.ko.md)를 정리했다. [01 Ultra](../features/semantic-input/prompt.ko.md#analysis)에서 수집부터 게임의 응답까지 확인하고, 02 Max에서 P0~P2를 함께 설계한 뒤 03 Ultra 한 번으로 통합 구현한다.

**02 Max 통합 설계 요청(2026-12-31).** 사용자가 [01 분석](../features/semantic-input/analysis.ko.md)에 이은 통합 설계를 요청했다. [02 설계안](../features/semantic-input/contract.ko.md)은 원본별 판본 고정, UI 제출 주체, 입력 수명과 시한, 복구 및 [인수 사례 25개의 기대 기록](../features/semantic-input/contract.ko.md#cases)을 정리한다. 다음 작업은 [03 Ultra 통합 구현](../features/semantic-input/prompt.ko.md#implementation)이다.

**03 Ultra 통합 구현 요청(2026-12-31).** 사용자가 [통합 구현](../features/semantic-input/prompt.ko.md#implementation)을 요청했다. 장치·해석·게임 소비·도구를 연결했다. [03 실행 기록](../features/semantic-input/progress.ko.md)에 자동 시험과 실기 범위, 저장소 전체 검사 결과를 구분했다. 실기와 회귀가 남아 03을 이어 간다.

**03 Ultra 보완 검증 요청(2026-12-31).** 사용자가 통합 구현의 보완 검증을 요청했다. 입력 권한 상실, 조건 전파, 동시 편집과 장기 기록 복원을 검증하고 [수정 전후 결과와 남은 실기](../features/semantic-input/progress.ko.md#supplement)를 정리했다. 04의 정식 성능 측정과 개선은 별도 단계로 유지한다.

**03 Ultra 검증 범위 조정(2026-12-31).** 사용자가 실물 장치가 필요한 시험은 일단 제외하고 [전체 테스트 실패 8건과 공개 API 미분류 427건](../features/semantic-input/progress.ko.md#repository)을 해결하도록 요청했다. 실제 장치와 OS 한글 입력기에서만 확인할 수 있는 동작은 [별도 검증 항목](../features/semantic-input/progress.ko.md#resume)으로 남긴다.

**04 Persistent 실행 조건 조정(2026-12-31).** 사용자가 [성능 측정과 개선](../features/semantic-input/measurements.ko.md)을 검증 포함 30분 이내로 제한했다. 워커를 시작하는 비용이 반복 실행 비교에 섞이지 않도록 [측정 기준](../features/semantic-input/contract.ko.md#measure)을 수정했다. 예열 때 만든 워커 두 개가 실제로 재사용된 작업만 비교하고, 매번 드는 요청·전달·병합 비용은 포함한다.

**05 Ultra 최종 교차 검증 범위(2026-12-31).** 사용자가 [최종 교차 검증](../features/semantic-input/verification.ko.md)을 요청하면서 실물 장치가 필요한 시험은 일단 제외했다. 자동 시험에서 장치 모형·합성 입력과 실제 브라우저·워커 실행을 구분한다. 04의 원자료를 재검산하고 수정한 재생 경로를 다시 측정하되 04의 개선 한도는 유지한다.

**05 Ultra 잔여 검증 요청(2026-12-31).** 사용자가 실물 장치 시험은 계속 제외하고 병렬 처리 기준 미달과 정확한 할당량 측정 문제를 해결하도록 요청했다. [04의 성능 기준과 소진한 한도](../features/semantic-input/measurements.ko.md)는 유지한다. 05에서 두 문제에 해당하는 실행·측정 경로를 수정하고, [예열한 워커의 성능과 호스트·워커별 V8 누적량](../features/semantic-input/performance-verification.ko.md)을 별도로 검증했다.

**Everlight 스킬에 사용법 제공(2026-12-31).** 사용자 요청에 따라 기존 `everlight` 스킬에서 [Semantic Input 사용법](../../skills/everlight/references/guides/semantic-input.md)을 찾을 수 있게 한다. 키 바인딩부터 게임 루프에서 지속 상태와 발동 사건을 구분하는 과정까지 장치 없이 실행할 수 있는 예제로 안내한다.

<a id="virtualized-gi"></a>

## Virtualized Global Illumination

**요청(2026-12-31).** 작업 중인 [Virtualized Representation](../features/virtualized-representation/proposal.ko.md)과 [Precomputed Lighting & Hybrid Rendering](../features/rendering/precomputed-lighting.ko.md)을 통합하고 기존 선언과 함수 합성을 최대한 활용한다. 처음에 검토한 기존 폴더의 v1·v2 분리안은 철회했다. GI를 독립 피처로 관리하도록 새 폴더의 v1에 [제안서](../features/virtualized-gi/v1/proposal.ko.md)를 둔다.

**제안.** 보이는 표면의 수요를 기존 조명 캐시에 전달하고 같은 월드에서 완료한 빛을 공유한다. [16셀 비교와 인수 기준](../features/virtualized-gi/v1/verification.ko.md)에 근거를 구분했다. 새 역할과 채택 방식은 후속 설계에서 검증한다.

**개발 계획 요청(2026-12-31).** 사용자는 v1 제안서를 바탕으로 기존 엔진의 선언형 구조와 함수 합성을 최대한 활용하는 [단계별 개발 계획](../features/virtualized-gi/v1/development.ko.md)과 [개발 모드별 프롬프트](../features/virtualized-gi/v1/prompt.ko.md)를 요청했다. P0~P5의 시험 구성과 04 Persistent의 변경안 한도는 제안 값이다.

**01 Ultra 분석(2026-12-31).** [두 작업본과 두 장면의 분석](../features/virtualized-gi/v1/analysis.ko.md)에 기존 선언의 합성 범위, 표현 페이지의 수명, 셀 선택과 복원 반례, 두 API의 실측을 기록했다. 새 정책의 계약과 구현은 후속 단계에 둔다.

**02 Max 통합 설계(2026-12-31).** 사용자는 01의 반례와 기존 선언·함수 합성을 반영한 통합 설계를 요청했다. [계약과 검산 입력](../features/virtualized-gi/v1/contract.ko.md)에 표시와 GI 선택의 수명, 같은 16셀 대조, 면적별 복원과 게시·측정 조건을 정리했다. 두 모듈이 같은 소스 루트에 통합됐음을 확인했다. V의 제품 구현과 새 실기 판정은 후속 단계다.

**Virtualized Representation 반영 요청(2026-12-31).** 사용자는 이번에 추가한 표현 기능을 GI와 함께 고려하도록 요청했다. [공동 실행 경계](../features/virtualized-gi/v1/contract.ko.md#representation)에 기존 표현 선택·페이지 임대·공용 전송과 조명 캐시의 역할을 연결하고, 같은 페이지를 표시와 GI가 함께 읽는 기록 장치 시험을 추가했다.

**03 Ultra 구현 요청(2026-12-31).** 사용자는 현재 워크트리에서 P0~P5를 한 번에 구현하고 새 표현 모듈과 기존 선언 합성을 활용하도록 요청했다. [첫 통합본 V0](../features/virtualized-gi/v1/progress.ko.md)는 `lighting.progressive()`를 확장하고 같은 표현 판을 표시와 조명 요청이 각자 읽는다. 실기 연결, 수렴과 광량, 실제 표시 성능은 따로 판정한다.

**04 측정 종료(2027-01-01).** 사용자가 현재까지의 결과로 작업을 마치고 커밋하도록 요청했다. 당초 한도 6개를 모두 사용했다. [측정 결과](../features/virtualized-gi/v1/measurements.ko.md)에 중단 시점까지 검산한 범위와 남은 품질·성능 조건을 구분했다.

<a id="virtualized-representation"></a>

## Virtualized Representation

**설계 요청(2026-12-31).** 사용자가 전달한 [원문](../features/virtualized-representation/original.ko.txt)을 보존한다. Mesh, Voxel, Point Cloud, Statistical Representation의 독립성·합성·가상화·관측별 선택을 설계 헌법과 현행 코드에 비추어 검토한다. 기존 기능과 API를 우선 활용하고 기술적 타당성, 성능, 시각적 품질, 확장성, WebGPU 제약과 개발·검증 순서를 [피처 제안서](../features/virtualized-representation/proposal.ko.md)에 정리한다. 이 단계에서는 구현 코드를 변경하지 않는다.

**제안.** [관측별 보존 조건](../features/virtualized-representation/proposal.ko.md#contract)과 [기존 읽기·장치 임대의 연결](../features/virtualized-representation/runtime.ko.md#residency)을 먼저 검증한다. 신규 API 후보와 수치 기준은 사용자 확정 사항에 포함하지 않는다.

**후속 구현 요청(2026-12-31).** 최종 제안이 작성된 뒤 사용자가 별도 워크트리에서 P1-S를 포함한 P0~P4 전체를 03 Ultra로 한 번에 구현하도록 요청했다. 기존 선언형 구조와 함수 합성을 최대한 재사용하고 각 페이즈마다 검증한다. [구현과 검증 기록](../features/virtualized-representation/implementation.ko.md)에 실제 동작과 미검증 범위를 구분한다.

**개선 대상(2026-12-31).** 사용자는 가상 지형 한 곳에 수십만 그루의 나무가 자라는 듯한 규모감을 요청했다. 같은 수의 메시를 그리는 조건은 없다. [Copperbend](../features/virtualized-representation/copperbend.ko.md)에서 가까운 수관과 강을 따라 이어지는 숲을 함께 보고 관측에 맞는 표현과 전송 비용을 비교한다. 기준 배치, 제출한 수관과 화면에 실제로 보이는 수를 구분한다. 이 장면의 결과는 기존 Valley의 대규모 배치 인수 판정과 별개로 기록한다.

**식생의 연속성(2026-12-31).** 나무 사이의 빈터에 서로 다른 풀과 들꽃을 채우고 가까운 나무의 가지와 잎을 더 세밀하게 만든다. 사용자가 원경에서 풀이 사라지는 문제를 지적했다. 멀어져도 같은 위치에 풀밭의 모양과 결을 남긴다. 사용자가 제시한 점이나 노이즈는 이를 구현하는 방법의 예다. 거리별 표현을 같은 비탈에서 비교한다.

**사용법과 예제(2026-12-31).** 이번 개선은 여기서 마무리하고 기존 [Everlight 스킬](../../skills/everlight/SKILL.md)에 [Virtualized Representation 사용법과 샘플](../../skills/everlight/references/guides/virtualized-representation.md)을 함께 제공한다.

**Copperbend 실행과 식생(2026-12-31).** 사용자는 `main`에서 바로 실행할 수 있게 하고 이 작업의 워크트리를 정리해 달라고 요청했다. [Copperbend](../features/virtualized-representation/meadow.ko.md)는 `npm run demo:copperbend`로 들꽃 비탈에서 시작한다. 나무와 잔디는 실사에 가깝게 세밀화하되 기존 지형과 수목 배치, 원경의 풀 무늬를 유지한다.

**Copperbend의 필드 중심 설계(2026-12-31).** 사용자는 나무 수·위치·크기에서 시야를 넓혀 레벨을 이루는 필드 사이의 관계를 먼저 정리하기로 했다. [강변과 숲의 관계도](../features/virtualized-representation/copperbend-fields.ko.md)에 담은 수위 실험과 식생 갱신 방식은 설계 검토를 위한 제안이다.

**Copperbend에서 먼저 시험(2026-12-31).** 사용자는 위 관계를 기존 데모에 도입해 직접 시험하고, 결과가 좋으면 공통 엔진으로 발전시키기로 했다. [유역 실험](../features/virtualized-representation/copperbend-fields.ko.md#experiment)의 대상은 Copperbend 한 곳이다. 공통 API와 생태 모델의 계수는 아직 확정하지 않았다.

**Copperbend의 숲이 처음 생기는 과정(2026-12-31).** 사용자는 나무가 자랄 위치와 수, 형성될 숲의 종류까지 처음부터 장들의 관계로 결정하도록 했다. [숲의 형성](../features/virtualized-representation/copperbend-fields.ko.md#formation)은 빈 지형에 씨앗이 도달하고 정착하는 과정에서 군락을 만든다. 그 결과를 강변 실험과 모든 관측 시점이 공유한다. 시연용 시간 간격과 수종별 계수는 데모 안에서 시험한다.

**Copperbend의 산림 규모(2026-12-31).** 사용자는 필드에 따라 숲을 형성하면서 50만 그루 이상, 그보다 큰 규모도 보고 싶다고 했다. 기본 시드 703의 50년 군락이 50만 그루를 넘는지 검사한다. 외부 씨앗 공급을 늘려 더 큰 숲도 시험할 수 있다. 정착 조건이 나쁘거나 씨앗이 없을 때에는 나무 수가 줄어들도록 둔다.

**Copperbend의 풀밭 복원(2027-01-01).** 사용자는 숲을 키운 뒤 잔디가 너무 적어졌다고 했다. 나무 수와 위치를 유지하고 풀의 경사 적응과 그늘에서의 생육을 따로 다룬다. [비탈과 숲 바닥](../features/virtualized-representation/copperbend-fields.ko.md#grass)에서 가까운 잎과 먼 무늬가 같은 피복을 따르는지 확인한다.

<a id="continuous-authoring"></a>

## Continuous & Composable Authoring System

**피처 제안서 작성·검토 요청(2026-12-29).** 사용자는 플레이를 이어 가며 독립적으로 편집하고 피드백을 남긴 뒤 원하는 변경을 직접 비교해 반영하는 [연속 월드 저작 제안서](../features/continuous-authoring/proposal.ko.md)를 현재 코드베이스와 대조해 저장하도록 요청했다.

**예시 장면과 피드백 조작(2026-12-29).** 사용자는 3D 레벨을 직접 둘러보며 화면 위에 표시할 수 있도록, 넓은 계단이 있는 인물 없는 실내를 예시로 요청했다. [계단 홀](../../packages/editor/src/continuous/atrium.ts)을 첫 화면으로 열고 그림·영역·번호별 의견을 표시한다. 입구의 생성 인자와 충돌체를 비교하는 [운반대 시험](../features/continuous-authoring/progress.ko.md)은 같은 화면에서 전환할 수 있도록 유지했다.

**계단 홀의 물체 선택(2026-12-29).** 사용자는 계단 홀에서도 물체를 직접 선택하고 카메라를 옮겨도 표시가 해당 위치에 남도록 요청했다. [면 선택으로 남긴 의견](../../packages/editor/src/continuous/surfaces.ts)은 물체 ID와 표면의 로컬 좌표를 보존한다. 화면에 그린 도형과 화면 댓글은 기존 좌표계를 유지한다.

**드로잉의 고정 방식 선택(2026-12-29).** 사용자는 화살표·원·영역도 물체나 3D 공간에 붙이고 화면 고정과 공간 고정을 선택할 수 있도록 요청했다. [고정 방식 선택](../../packages/editor/src/continuous/DrawingMode.tsx)을 펜에도 적용했다. 처음에는 화면에 고정한다. 공간에 고정하면 [선의 각 지점](../../packages/editor/src/continuous/spatialInk.ts)을 카메라가 움직일 때마다 다시 투영한다. 저장한 의견은 이후 도구 설정과 독립적으로 고정 방식을 유지한다.

**피드백과 드로잉 저장(2026-12-29).** 사용자는 새로고침하거나 프로젝트를 다시 열어도 고정 방식과 위치가 유지되도록 요청했다. 연구 시설 예제의 [개인 의견 저장소](../../packages/editor/src/continuous/notebook.ts)는 같은 브라우저 프로필과 사이트에서 저장한 의견·도형·원래 시점을 복원한다. 새로 저장한 의견에는 24시간 자동 만료를 두지 않는다. 마지막으로 보던 장면·시점과 고정 방식 설정도 기억한다. 배치 공유에는 개인 의견을 넣지 않는다.

**다른 기기와 사용자를 위한 프로젝트 저장(2026-12-30, 철회).** 사용자는 처음에 프로젝트를 전달해도 의견과 드로잉 위치가 유지되도록 요청했다. 아래 결정으로 파일 전달 기능을 철회했다.

**개인 피드백 유지(2026-12-30).** 사용자는 다른 사람과 피드백을 공유하는 기능이 과하다고 판단했다. 연구 시설의 공유 메뉴와 전용 파일 저장·열기를 제거한다. [의견과 드로잉](../features/continuous-authoring/progress.ko.md)은 같은 사이트와 브라우저 프로필에서 고정 방식과 위치를 복원한다. 이미 브라우저에 저장된 이전 작업 사본은 원래 주소로 열 수 있고 개인 기록과 분리한다.

**계단 홀 2번 피드백(2026-12-30).** 사용자가 표시한 [아래층 로비 출입문](../../packages/editor/src/continuous/atrium.ts)의 여섯 칸에 중정이 비치고 계단 홀이 반사되는 유리 재질을 적용한다. 저장한 영역을 같은 자리에 복원하도록 유리문과 입구 벽의 물체 ID와 로컬 좌표계를 유지한다. 위층 문과 서측 창은 이번 변경 범위에서 제외했다.

**검토 제안.** [기존 기능 시험과 재현 실험](../features/continuous-authoring/review.ko.md)에 따라 예측용 분기와 플레이 가능한 실행 사본을 구분하고, 원본의 현재 상태를 보존하면서 선택한 저작 변경을 적용하는 방안을 제시했다. [P0~P2와 인수 조건, 성능 목표, The Living Workshop](../features/continuous-authoring/acceptance.ko.md)은 검토안이다. 헌법과 기존 Live Canvas의 관람 방식은 유지한다.

## Spatial Analysis

**범위 확장 결정(2027-01-01).** 사용자는 [Texture Analysis 원안](../features/composable-learning/texture-analysis/original.ko.txt)의 공통 기능을 [Spatial Analysis](../features/spatial-analysis/proposal.ko.md)로 확장하고, 그 위에 도메인별 분석 피처를 개발하기로 했다. [전달 원문](../features/spatial-analysis/original.ko.txt)의 방향에 따라 공간 관측·특징 추출·비교는 생성·렌더링·학습에서 독립시킨다. 상세 특징은 Spatial Descriptor에 담고 비교·검색용 요약을 Spatial Fingerprint로 구분한다. 첫 구현은 이미지와 절차적 텍스처·머티리얼에 필요한 공통 연산과 프로파일로 한정한다. 다른 공간 도메인으로의 확장은 첫 검증 이후에 진행한다. API, 물리적 패키지, 우선순위와 절감 수치는 제안이다.

**전체 분석 범위(2027-01-01).** 사용자는 [01 Ultra](../features/spatial-analysis/analysis.ko.md)에서 Phase 0과 P0~P3 전 범위를 조사하고 기존 IR의 표현력과 [실제 Poly Haven 관측](../features/spatial-analysis/analysis-material.ko.md)을 검산하도록 했다. 본격적인 재질 최적화와 전체 A/B/C 실험은 이 단계에서 제외한다. [우선순위 조정과 통합 경계](../features/spatial-analysis/analysis.ko.md#decisions)는 02 Max에서 검토하며 제품 구현은 03 Ultra에서 진행한다.

**통합 설계와 구현 단위(2027-01-01).** 사용자는 [02 Max](../features/spatial-analysis/contract.ko.md)에서 P0~P3 전체를 함께 설계하고 기존 IR을 Poly Haven 재질과 비이미지 입력에 재사용할 수 있는지 검산하도록 했다. [재질과 지형의 교차 검산](../features/spatial-analysis/progress.ko.md)까지 이 단계에 포함한다. 제품은 [03 Ultra 한 번](../features/spatial-analysis/contract.ko.md#implementation)에 단계마다 시험하며 전체를 통합한다. [04 측정과 개선](../features/spatial-analysis/acceptance.ko.md#pilot)은 첫 도메인과 같은 실험 원장을 쓴다.

**04 완료 기준 구체화(2027-01-01).** 사용자는 04의 완료 조건을 과도한 부담 없이 판정할 수 있도록 구체화해 달라고 요청했다. [개발 검증](../features/spatial-analysis/acceptance.ko.md#development04)과 [정식 품질·비용 비교](../features/spatial-analysis/acceptance.ko.md#formal04)를 구분한다. 여섯 재질 비교와 일부 재질의 관측 기반 개선을 먼저 확인하도록 개발용 기준을 제안했다. 정식 비교의 품질 하한과 세 피처의 공유 한도는 유지한다.

**구조를 먼저 관측하는 개선(2027-01-01).** 사용자는 [04A](../features/spatial-analysis/improvement.ko.md)에서 높이 오차를 줄인 후보도 판재의 사각 분할을 놓친 점을 근거로, [Spatial Analysis](../features/spatial-analysis/proposal.ko.md#structure)가 공간 구조를 먼저 관측하고 [Composable Learning](../features/composable-learning/proposal.ko.md#structure)의 AI가 적절한 생성 함수를 직접 선택·합성하도록 했다. 구조와 외관의 판정을 분리한다. 04A의 고정 판정과 원장은 보존한다. [후속 검산](../features/spatial-analysis/structure.ko.md)에서 구조가 통과해도 기존 주 오차가 커졌다. 필수 보존 조건을 별도 검사하고, 조건 또는 관측이 부족하면 교체를 보류한다. 두 원장 합계 24실행·91평가에서 개발 실험을 종료했다.

**골격 이후의 잔차와 채널 관계(2027-01-01).** 사용자는 6종의 주 오차가 모두 커진 원인을 두 제안서에 반영하고 기존 선언형 IR과 함수 합성으로 개선하도록 했다. [공통 스케일 관측](../features/spatial-analysis/proposal.ko.md#refinement)과 [확인된 골격에서 다시 합성하는 절차](../features/composable-learning/proposal.ko.md#refinement)를 연결한다. 원본 대비 오차, 골격에서 달라진 양, PBR 채널 관계를 나눠 확인한다. [합성 입력 검산](../features/spatial-analysis/refinement.ko.md)은 앞선 04 실험의 교체 판정과 한도를 바꾸지 않는다.

**Poly Haven 별도 재합성(2027-01-01).** 사용자는 기존 04와 분리해 개선한 관측·합성 도구로 6종을 다시 만들고 기존 B와 비교하도록 했다. [별도 실험](../features/spatial-analysis/reconstruction.ko.md)은 6실행·57평가에서 선택을 고정하고 세 시드로 비교했다. 새 원장을 공유 한도에 포함한다. 기존 04 원장과 종료 판정은 유지한다.

**조건부 관측과 재합성(2027-01-01).** 사용자는 6종 재합성 결과를 두 제안서에 반영하고 기존 IR·함수 합성을 활용해 조건부 관측, 경계와 미세 형상, 조건부 PBR 채널과 렌더링 관측을 개선하도록 했다. [새 관측과 벽돌 시안](../features/spatial-analysis/conditional.ko.md)은 기존 04 및 6종 재합성 원장과 분리한다.

**반복 생성과 관측 비용(2027-01-02).** 사용자는 512² 용암암 생성에 약 22초가 걸린 검토 결과를 제안서에 반영하고 기존 선언형 IR과 함수 합성으로 셰이더 재컴파일, 실행 계획 재사용, GPU Compute 베이크와 Spatial Analysis 성능을 개선하도록 했다. [경로별 검산](../features/composable-learning/texture-analysis/lava-rock/performance.ko.md)에 최초 준비와 반복 비용을 나누어 기록한다.

## Composable Learning

**모델 역량 비교를 독립 관리(2027-01-02).** 사용자는 [벤치마크 폴더](../benchmarks/README.md)에 [Composable Learning — Model Capability Benchmark](../benchmarks/composable-learning-model-capability/README.md)를 두고 모델과 추론 수준에 따른 재현 품질, 문제 해결 과정과 비용을 폭넓게 비교하기로 했다. 사용자는 첫 회차에서 각 계열의 최신 버전을 비교하기 위해 Luna 6, Terra 6.1, Sol 6.2, Astra 6.3을 선택했다. 추론 수준을 포함한 7개 조합에 동일한 Everlight 스킬과 공통 규칙을 제공하고 독립 에이전트가 Volcanic Gravel Ground를 재현한다. 비용에 따른 역할 분담은 여러 후속 질문 중 하나로 둔다.

**판재 마감과 검증 종료(2027-01-01).** 사용자는 [판재](../features/spatial-analysis/evidence-conditional/planks.png)의 규칙적인 세로선을 제거하고, 관측을 바탕으로 직접 생성식을 다듬는 과정이 작동함을 확인한 수준에서 이번 작업을 마치기로 했다.

**벽돌 시안 검토(2027-01-01).** 사용자는 [Poly Haven 벽돌 시안](../features/spatial-analysis/conditional.ko.md)이 현재 수준으로 충분하다고 판단했다. 이번 벽돌에는 풍화 흔적을 추가하지 않고 편집을 마친다.

**제작 중 피드백(2027-01-01).** 사용자는 모든 판단과 탐색을 자동화할 필요가 없다고 설명했다. [제작자가 관측과 가설을 바탕으로 직접 편집](../features/composable-learning/proposal.ko.md#conditional)하고, 전후 시안을 본 사용자의 피드백을 다음 편집에 반영할 수 있도록 한다. 재현에 필요한 선언과 검산은 남긴다.

**첫 결정(2027-01-01).** Composable Learning을 독립 피처로 등록한다. [최초 원문](../features/composable-learning/original.ko.txt)에서 권장한 Symbolic Discovery에 앞서 [Poly Haven 머티리얼 재현](../features/composable-learning/proposal-initial.ko.md#poly-haven)을 첫 사례로 정했다. [첫 리뷰](../features/composable-learning/review.ko.md)와 [CPU 검산](../features/composable-learning/verification.ko.md)은 이 초안을 대상으로 했다.

**방향 변경(2027-01-01).** [수정 원문](../features/composable-learning/revised.ko.txt)에 따라 [개정 제안서](../features/composable-learning/proposal.ko.md)에서는 학습 주체를 외부 AI 에이전트로 정했다. AI가 관측에 따라 가설과 평가 방법을 바꿀 수 있도록 실험 설계, IR 변경, 결과 선택과 종료 판단을 맡는다. Everlight는 기존 IR의 검증·실행·제어·관측을 제공한다. 기존 기능으로 먼저 실험하고 실제로 부족한 역량만 보강한다. 초안의 자동 탐색기, 전용 모델 레지스트리와 학습 실행기는 필수 구현 범위에서 제외한다. 기존 Python 강화학습은 독립적으로 유지하며 첫 사례는 그대로 둔다.

**Texture Analysis 통합 결정(2027-01-01).** 사용자는 머티리얼 재현 실험을 이어 가기 전에 [Texture Analysis System 원문](../features/composable-learning/texture-analysis/original.ko.txt)을 [Composable Learning의 관측·평가 설계](../features/composable-learning/proposal.ko.md#texture-analysis)에 함께 도입하기로 했다. 시스템은 합성한 분석 함수로 참조와 후보의 특성을 추출·비교하고 AI는 차이를 해석해 생성 IR을 고친다. [Poly Haven의 세 가지 비교 방식](../features/composable-learning/texture-analysis/proposal.ko.md#benchmark)으로 품질 유지와 AI 추론 비용 감소 여부를 확인한다. 패키지 경계, 분석 API와 수치 기준은 검토할 제안이다.

**공간 분석과의 관계(2027-01-01).** [Spatial Analysis로 범위를 확장](#spatial-analysis)한 뒤에도 Composable Learning의 첫 사례는 Poly Haven이다. [Texture & Material Analysis](../features/composable-learning/texture-analysis/proposal.ko.md)가 채널 의미와 도메인별 관측을 담당하고 외부 AI가 메트릭을 해석해 생성 IR을 바꾼다. [세 실험군의 비교](../features/spatial-analysis/proposal.ko.md#benchmark)는 두 피처가 공유한다.

## 선언형 절차적 머티리얼

**결정(2026-12-27).** [Declarative Procedural Material System 제안서 원문](../features/procedural-material/proposal.ko.md)을 독립된 개발 피처로 등록한다.

**제안.** 첫 검증 대상은 Poly Haven 콘크리트 한 종이다. 외부 텍스처 없이 생성한 재질을 참조 재질과 같은 조건에서 렌더링하고 품질과 GPU 비용을 비교한다. API와 구현 순서, 종합 유사도(EMSS) 90점 이상과 항목별 80점 이상은 검증할 제안이다.

**보강 요청(2026-12-27).** Poly Haven 스캔을 활용하는 Rust 프로젝트 [MapSynth의 구현과 실험 결과](../features/procedural-material/mapsynth.ko.md)를 피처 문서에 추가한다. 콘크리트의 색 보정과 표면 형상을 나눠 평가하는 방법은 검토안이다.

**분석 요청(2026-12-27).** MapSynth 실험을 참고해 [01 Ultra 전체 시스템 분석](../features/procedural-material/analysis.ko.md)을 피처 폴더에 남긴다. 기존 엔진의 선언과 함수 합성을 최대한 활용할 수 있도록 콘크리트의 원본 호출부터 렌더 명령까지 재현하고, 저장·굽기·평가에서 추가 설계가 필요한 사례를 구분한다.

**통합 설계 요청(2026-12-27).** 01과 MapSynth 분석을 바탕으로 기존 엔진의 함수 합성과 선언형 구조를 최대한 활용하는 [02 Max 전체 설계](../features/procedural-material/contract.ko.md)를 피처 폴더에 남긴다. 기존 호출 원본과 표면을 재사용하는 방법, 색 보정과 형상 변경의 비교, [P0~P4 인수 시험과 측정 한도](../features/procedural-material/development.ko.md)는 후속 구현을 위한 설계안이다. 제품 구현과 실기 평가는 아직 남아 있다.

**통합 구현 요청(2026-12-27).** 새 워크트리에서 02 Max 설계를 바탕으로 기존 엔진의 함수 합성과 선언형 구조를 최대한 활용해 03 Ultra 한 번으로 P0~P4를 구현한다. [통합 기록과 검증 범위](../features/procedural-material/progress.ko.md)를 함께 남긴다.

**제작 기능 확장 요청(2026-12-27).** 고정 예제의 인자만 편집하는 전용 화면은 일반 에디터의 합성 방식과 맞지 않는다. 빈 선언부터 새 재질을 만들 수 있도록 제시한 패널, 오브젝트, 엔진 기능과 제작 과정을 [별도 TODO](../features/procedural-material/authoring-todo.ko.md)로 추적하고 모두 구현한다.

**캔버스 직접 합성 결정(2026-12-27).** 함수 노드와 포트 연결선을 일반 공간 캔버스에 직접 배치한다. 중첩된 함수 그래프 패널과 별도 확대·이동·미니맵은 제거한다. 노드 수가 늘어도 같은 좌표계에서 탐색하고 여러 함수를 함께 옮길 수 있게 한다. 함수 라이브러리와 속성, 관찰 도구는 독립 패널로 유지한다. 노드 위치는 편집 배치에, 포트 연결은 타입을 검사한 재질 선언에 저장한다. [조작과 검증](../features/procedural-material/authoring-todo.ko.md#canvas)

**직접 체험 요청(2026-12-27).** 새 머티리얼을 데모 레벨에서 직접 플레이하며 확인할 수 있게 한다. [비의 공방](../features/procedural-material/courtyard.ko.md)은 이 요청에 맞춰 제작한 예제다.

**재질 통일 요청(2026-12-27).** 지면과 흙, 화분, 나무, 상자 등 소품에도 같은 머티리얼 시스템을 적용한다. 한 장면에서 색조와 질감이 어울려야 한다. [비의 공방의 표면과 편집 범위](../features/procedural-material/courtyard.ko.md#소품의-원본-편집하기)에서 적용 결과를 확인한다.

**부품별 흔적 합성 요청(2026-12-27).** 비의 공방의 모든 물체에 기존 재질을 바탕으로 사용과 환경에 따른 흔적을 더한다. 문고리의 손이 닿는 부분은 닳고 랜턴의 철제 이음부에는 녹이 슬도록 위치와 강도를 부품마다 정한다. 장면 전체의 색조는 유지한다. [부품별 흔적 합성](../features/procedural-material/courtyard.ko.md#부품별-흔적-합성)에 개별 조절과 공통 함수 편집의 범위를 기록했다.

**재질 카탈로그 확장 목표(2026-12-27).** Poly Haven의 [원본 ID 878개](../features/procedural-material/catalog/polyhaven-878.tsv)에 각각 대응하는 재질을 적은 수의 공통 기능과 편집 가능한 선언의 합성으로 제공한다. [금속·유리·보석·액체·고분자·피부](../features/procedural-material/catalog/extensions.ko.md)도 함께 다룬다. 먼저 기존 엔진이 표현할 수 있는 범위와 품질을 확인할 방법을 [01 Ultra 분석](../features/procedural-material/catalog/analysis.ko.md)으로 남긴다. 필요한 추가 연산과 구현 계약은 후속 설계에서 판단한다.

**카탈로그 통합 설계 요청(2026-12-28).** 헌법에 따라 기존 함수와 선언의 합성을 최대한 활용하고, Poly Haven 원본 878개와 기존에 제시한 추가 재료군을 빠짐없이 다루는 [02 Max 설계](../features/procedural-material/catalog/contract.ko.md)를 피처 폴더에 남긴다. [원본별 배정](../features/procedural-material/catalog/targets-878.tsv), [추가 여섯 군을 나눈 제작 대상 25개](../features/procedural-material/catalog/optics.ko.md), [단계별 인수 기준과 실험 한도](../features/procedural-material/catalog/development.ko.md)는 이번 설계안이다. 실제 카탈로그 제작과 화질 판정은 후속 단계다.

**카탈로그 구현 요청(2026-12-28).** [02 Max](../features/procedural-material/catalog/contract.ko.md)를 바탕으로 P0~P4를 03 Ultra 한 작업으로 구현한다. 고정한 Poly Haven 878개와 추가 재료 25개를 모두 대상으로 하며 기존 함수와 다시 합성할 수 있는 선언을 우선한다. [제작·실행·미검증 항목](../features/procedural-material/catalog/progress.ko.md)은 구분해 집계한다.

**미리보기 품질 결정(2026-12-28).** 구체 예제를 열면 최고 품질로 표면을 계산하고, 필요하면 화면에서 낮출 수 있게 한다. 이 선택은 관찰 조건이다. 재질 선언과 실제 레벨의 해상도·비용은 별도로 결정한다. [구현과 확대 비교](../features/procedural-material/catalog/progress.ko.md#sphere)에 현재 상한과 검증 범위를 기록한다.

**재질 인수 보완 요청(2026-12-28).** 원본 해석과 자동 평가, 공통 함수, 개별 재질 적합, 광학, 실행 성능과 적응형 해상도를 함께 개선한다. [측정 결과](../features/procedural-material/catalog/improvement.ko.md)에는 개발 시편에서 확인한 개선과 퇴보, 독립 검증에 필요한 자료를 구분해 남긴다. [기존 인수 기준과 중단 조건](../features/procedural-material/catalog/development.ko.md#measure)을 적용한다.

**구체 미리보기 요청(2026-12-28).** 903개 후보를 검색하고 재질의 입력과 조명을 바꿔 가며 [구체에서 관찰하는 예제](../features/procedural-material/catalog/progress.ko.md#sphere)를 추가한다. 같은 선언을 표면 합성 캔버스로 가져가 수정할 수 있다. 기본 제공에 관한 이번 논의는 용량 검토와 제안까지다. [완성 재질의 위치](#엔진과-예제의-경계)는 유지한다.

**04B 한도 확대 요청(2026-12-29).** 이전 사용량을 보존하고 `joint`와 `patch`가 쓰이는 공통 합성부터 개선한다. 밝기와 법선의 미세 구조를 분리해 같은 선언에서 독립적으로 수정할 수 있게 한다. Poly Haven 878개를 같은 조건에서 다시 비교한다. 이번 [추가 실험 한도와 채택 기준](../features/procedural-material/catalog/development.ko.md#micro)은 이 범위에 적용한다. 수치와 실험 배분은 구현자가 정했다.

**절차적 재질 마감 결정(2026-12-29).** 사용자가 현재 작업을 마무리하고 잔여 작업을 후속으로 넘기도록 결정했다. 공통 합성과 후보 608개 검산까지 메인에 통합한다. [마감 내역과 후속 순서](../features/procedural-material/catalog/microstructure.ko.md)에 전수 재측정 중단 지점과 남은 인수 조건을 기록한다.

## 범용 함수 합성 캔버스

**결정(2026-12-27).** 코드로 표현해 온 함수 합성을 일반 에디터에서도 표현한다. 머티리얼에서 시작한 직접 배치와 포트 연결을 엔진의 합성 가능한 함수 전반으로 확장하는 방향을 [별도 피처 제안서](../features/function-composition-canvas/proposal.ko.md)에 남긴다. 이번 범위는 제안까지다. 지원할 함수의 판별 기준, 실행·관찰 방식과 단계별 구현안은 검토 대상이다.

## 카메라와 시네마틱

**범위 결정(2026-12-27).** 카메라를 만들고 움직이는 일과 그 카메라로 연출하는 일을 나눈다. 처음에는 카메라 워킹에 집중하기로 했다. 게임 엔진과 시네마틱 엔진에 필요한 내용을 함께 검토하기 위해 이번 [피처 제안서](../features/cinematic-engine/proposal.ko.md)의 범위를 카메라, 월드 가상화, 시네마틱과 시퀀서로 넓힌다.

**개발 단위 결정(2026-12-27).** 카메라·월드 가상화·시네마틱·시퀀서 전체를 하나의 피처로 보고 [통합 개발 계획](../features/cinematic-engine/development.ko.md)과 [01 Ultra부터 05 Ultra까지 모드별 프롬프트](../features/cinematic-engine/prompt.ko.md)를 작성한다.

**예제 변경 결정(2026-12-27).** 02 Max에서 사용자가 발전한 부분을 한눈에 볼 수 있도록 이번 피처의 예제를 새 작품으로 만들기로 했다. Passage는 건드리지 않는다. 이미 보관한 01 분석은 당시의 근거로 남긴다. 사용자가 제공한 [MISSION — AMAZE US](../features/cinematic-engine/mission.ko.md)를 원문 그대로 보존하고 새 예제의 창작 메타프롬프트로 쓴다.

**제작 순서와 표기 결정(2026-12-27).** 사용자 최종안에 따라 시네마틱 관련 엔진 구현을 먼저 마친다. 기능은 [시험 전용 장면](../features/cinematic-engine/test-scene.ko.md)으로 검증한다. 데모는 구현한 기능을 토대로 별도로 제작한다. [최종 네 줄](../features/cinematic-engine/demo.ko.md)은 `E V E R L I G H T`, 제목 `S U B L I M E`, `Beyond the limits of perception.`, `A CINEMATIC TECHNOLOGY SHOWCASE` 순이다. 띄어쓰기와 대소문자·마침표를 유지한다. 창작 메타프롬프트에는 제목을 덧붙이지 않는다.

**통합 경계 결정(2026-12-27).** 02 설계에서 제안한 단일 독립 패키지를 변경한다. 카메라, 월드 관측, 시네마틱, 시퀀서는 `packages/engine/src`에서 구현하고 기본 엔진의 공개 경로로 제공한다. 편집·테이크·교환·오프라인 출력 등 제작 전용 기능만 `@everlight/cinematic-production`으로 분리한다. 게임에서 기본 기능을 쓰기 위해 제작 의존성을 설치할 필요가 없도록 한다. 기존 워크트리에서 리뷰 결함과 함께 03 통합 구현을 재검증한다.

**측정 범위 결정(2026-12-27).** 기존 워크트리에서 [04 Persistent 측정과 개선](../features/cinematic-engine/measurements.ko.md)을 진행한다. P4-B의 실물 장비 동기 검증은 보류한다. 브라우저 내부 시차와 파일 동기는 따로 확인한다. 데모 제작과 기존 작품은 이번 측정에서 제외한다.

**측정 중단과 후속 피처 요청(2026-12-27).** 사용자는 위 04의 반복 측정을 멈추고 카메라 워킹이 단순했던 원인을 실제 코드로 확인하도록 했다. 기존 `cinematic-03` 워크트리에서 Dolly·Truck·Crane·Arc·Orbit, Rack Focus와 Dolly Zoom을 포함한 렌즈 연출, 독립 앵커와 화면 구도, 시퀀서의 곡선·샷 연결·합성을 하나의 [후속 피처](../features/cinematic-engine/v2/proposal.ko.md)로 정리하고 [개발 계획](../features/cinematic-engine/v2/development.ko.md)과 [01 Ultra~05 Ultra 프롬프트](../features/cinematic-engine/v2/prompt.ko.md)를 작성한다. 데모는 이후에 별도로 제작하고 Passage는 건드리지 않는다.

**후속 검증 제안.** v2의 [수치 인수 시험 14개](../features/cinematic-engine/v2/acceptance.ko.md)와 [04의 입력 수·변경안 한도](../features/cinematic-engine/v2/development.ko.md#measure)는 02에서 검산할 계획값이다. 선행 측정의 미완료 항목과 P4-B 실물 장비 보류는 그대로 둔다.

**병합 요청(2026-12-27).** 후속 01 분석을 시작하기 전에 기존 워크트리의 시네마틱 엔진 구현·시험과 후속 제안 문서를 커밋하고 `main`에 병합해 푸시한다. [04 중단 기록](../features/cinematic-engine/progress.ko.md#measure)과 실물 장비 검증 보류는 유지한다.

**제안.** 카메라와 시퀀서를 독립적으로 사용하는 방식, 월드 관측과 자원 준비의 경계, 연출 권한과 출력 절차, P0~P5의 순서와 인수 시험·측정 수치는 검토안이다. 기존 월드 가상화 제안(`docs/features/world-virtualization/proposal.ko.md`)은 원래 위치에 보존한다.

## 모션·리깅·형상 변형

**범위 확장 요청(2026-12-27).** 캐릭터 애니메이션에 한정된 피처 이름과 범위를 넓힌다. 제공한 기술 도메인과 함수 목록 두 문서의 요구를 빠짐없이 검토한다. 예시의 이름과 조립 방식은 분석해 교정하고 빠진 영역을 추가한다. [패키지](../features/motion-deformation/packages.ko.md)·[함수](../features/motion-deformation/catalog.ko.md)를 상세히 설계하고 [데모 사례](../features/motion-deformation/demos.ko.md)를 함께 작성한다.

**설계안.** [모션·리깅·형상 변형](../features/motion-deformation/contract.ko.md)을 새 피처 이름과 시작점으로 제안한다. 이전 설계와 검산은 원래 위치에 보존한다. 패키지 수와 구체적 API, 알고리즘·단계·허용치는 검증할 설계값이다. Graphics의 통합 우선순위와 기술 검증 후 데모 제작 순서는 유지한다.

**구현 요청(2026-12-27).** 확장 설계를 바탕으로 03 Ultra 통합 구현에 착수했다. [구현 기록](../features/motion-deformation/progress.ko.md)에 실제 설치 경로와 인수 결과, 실기 및 남은 지원 범위를 분리해 기록한다. 이름이 연결됐다는 사실만으로 각 알고리즘의 인수 조건을 닫지 않는다.

**03 마무리 요청(2026-12-27).** 원문 함수의 확장 조건, 임의 형상의 충돌, 장기 분할 그림자 이력과 WebGL 2의 시간값 원인 분석을 포함한다. [실기 기록](../features/motion-deformation/progress.ko.md#timing)에 화면 검사와 GPU 시간의 유효성 판정을 구분해 남겼다.

**04 성능 개선 요청(2026-12-27).** 03 결과를 기준으로 CPU 계산 비용과 GPU 전송량을 개선하고 WebGL 2 시간값의 원인을 계속 추적하며 두 API를 실기 검증한다. [04 성능 기록](../features/motion-deformation/performance.ko.md)에서 CPU 채택과 GPU 경로 선택, 장치 쿼리의 유효성, 실제 시도 횟수를 각각 판정한다.

**04 작업 종료 요청(2026-12-27).** 현재까지 검증한 변경을 `main`에 반영하고 이번 작업을 마친다. 실기 72회 중 54회에서 멈춘 [04 성능 기록](../features/motion-deformation/performance.ko.md)은 미완료로 유지한다. 남은 측정과 05 최종 검증은 수행하지 않았다.

**〈한 박자 먼저〉 예제 제거(2026-12-27).** 공연을 충분히 설명하고 보여 주기 전에 완성도를 낙관했다. 안무와 시퀀스, 인체와 손발 모델링, 음향의 선택과 사용이 기대에 미치지 못했고 동작 검사를 에디터 샘플에서 할 수 없었다. 사용자 요청으로 예제와 기획안, 도면, 실행·배포 자료와 캡처를 제거하고 [회고와 다음 모션 데모의 검토 항목](../features/motion-deformation/one-beat-ahead-retrospective.ko.md)을 남겼다. 엔진 패키지와 Passage의 범위는 유지한다.

**에디터 예제 월드 결정(2026-12-27).** 사용자가 직접 조건을 바꾸고 같은 장면의 원본을 편집할 수 있도록 `examples/` 아래에 일반 에디터 프로젝트 폴더를 둔다. 프로젝트를 실행하면 에디터에서 열리고, ▶ 플레이 시작을 누르면 기존 월드와 씬으로 구성한 공간을 자유롭게 돌아다니며 장치를 조작한다. 별도 플레이그라운드 유형이나 검사 페이지, 정해진 공연 순서는 두지 않는다. [기술 데모 상세 기획](../features/motion-deformation/demo-world.ko.md)의 폴더명과 일곱 구역, 구체적인 수치와 조작 방식은 제작 제안이다.

## 캐릭터와 애니메이션

**Passage 여행자 결정(2026-12-27, 같은 날 보완).** [여행자](../../examples/passage/README.md)의 기존 콘셉트와 색상, 의상을 유지하고 얼굴을 보이지 않게 한다. 걸을 때와 탈 때 서로 다른 머리와 옷으로 전환하던 방식을 없앤다. 도보·승하차·주행 전 구간에서 같은 헬멧, 불투명 바이저, 검은 외투, 주황 스카프와 배낭을 사용한다. 같은 의상과 장비의 세부 묘사를 높인다. [걷기와 달리기](../../examples/passage/docs/features/intro/gait-reference.ko.md), [바이크 승하차](../../examples/passage/docs/features/intro/rider-reference.ko.md)는 실제 영상의 관절 움직임과 손발이 닿는 순서를 분석해 조정한다.

**통합 설계 요청(2026-12-27).** 제안서 v2와 01 분석을 바탕으로 [02 Max 통합 설계](../features/character-animation/contract.ko.md)를 피처 폴더에 작성한다. 기존 엔진의 함수 합성과 선언형 구조를 최대한 활용하고 절차적 모델링과의 관계를 함께 설계한다. [인수 시험과 검산](../features/character-animation/contract-verification.ko.md)은 설계 근거이며 제품 구현과 실기 검증은 후속 단계다.

**분석 요청(2026-12-27).** 제안서 v2에 따라 [01 Ultra 전체 시스템 분석](../features/character-animation/analysis.ko.md)을 피처 폴더에 남긴다. 기존 연산으로 합성되는 범위와 새 연결이 필요한 사례를 재현하고, 절차적 모델링과 함께 설계할 쟁점을 구분한다.

**설계 요청(2026-12-26).** [5순위 제안 원문](../features/character-animation/proposal.ko.md)을 보존하고, 기존 엔진의 함수 합성과 선언형 구조를 최대한 활용해 스켈레톤·자세·형상 변형을 범용적으로 합성하는 [제안서 v2](../features/character-animation/proposal-v2.ko.md)를 작성한다. [절차적 모델링](../features/procedural-modeling/development.ko.md#p4-고급-형상)과 공유할 부분을 함께 검토한다.

**제안.** 여행자와 식물에서 같은 관절·가중치 계산을 검증하는 방법, 공개 연산과 지원 범위는 설계안이다. Graphics v1의 우선순위는 유지한다.

## 검은 모래 도보 체험

**결정(2026-12-26).** [예제 문서](../../examples/passage/docs/README.md)에 제안서와 기획서를 먼저 보관한다. 고요한 신스 음악 ‘잠시, 이곳에’에 맞춘 [2분 인트로](../../examples/passage/docs/features/intro/sequence.ko.md)는 엔진 런타임에서 실시간으로 그려야 한다. 그 경험에서 얻은 영감을 토대로 플레이를 검토한다. 기존 탐사차 통합 검증과는 별도 예제다.

**실행 경로 결정(2026-12-26).** 첫 감상은 WebGPU로 한다. 재생기는 선택한 그래픽 API를 표시하며 WebGL 2는 별도로 선택할 수 있다.

**감상 후 플레이 결정(2026-12-26).** 음악과 풍경이 어우러지는 인트로의 인상을 이어 가기 위해 마지막 장면에서 바로 주인공을 조작해 같은 지형을 걸어 다닐 수 있게 한다. 오프닝에는 고속 부양 바이크의 클로즈업과 차체에 고정한 카메라 구도를 추가한다. 바이크는 이번 오프닝의 연출에 사용한다.

**부양 바이크 주행 결정(2026-12-26).** 오프닝에서 본 부양 바이크로 넓은 지형을 직접 질주할 수 있게 한다. 여행자가 걸어가서 타고, 원하는 곳에 내려 다시 걷는 과정이 같은 장면에서 자연스럽게 이어져야 한다. [조작과 실행](../../examples/passage/README.md#마지막-숏에서-첫걸음까지)

**1차 데모 마무리(2026-12-26).** 도보와 부양 바이크 주행까지를 1차 데모로 마무리한다. 제작하면서 확인한 [엔진의 한계와 그래픽스 도입 우선순위](../../examples/passage/docs/features/graphics/priorities.ko.md)를 예제 문서에 보관한다.

**제안.** Passage는 작업명이다. 동선, 조작, 세계관 세부 설정과 성능 수치는 검토 대상이다.

## Spellimals RPG 기획

**기획 요청(2026-12-26).** 기존의 연속 라운드 데모에서 레이드 한 판과 장기 성장을 분리하는 방향을 검토한다. 전통 RPG의 진입부터 성장까지를 볼 수 있도록 [예제 기획 폴더](../../examples/spellimals/docs/README.md)에 게임 기획서, [화면 사이트맵](../../examples/spellimals/docs/features/ui-ux/README.md), 피처별 콘텐츠와 성장 설계를 작성한다.

**제안.** 이야기와 지명, 직접 탐험과 자동 전투의 조합, 동료 수, 레벨과 보상 수치는 검토용 초안이다. 기존 데모의 동작은 유지한다.

**개발 계획 요청(2026-12-26).** RPG 기획서를 바탕으로 기존 Spellimals와 Everlight 엔진을 최대한 활용하는 [단계별 개발 계획](../../examples/spellimals/docs/development.ko.md)과 [모드별 프롬프트](../../examples/spellimals/docs/prompt.ko.md)를 작성한다. [재사용 조사와 재현 기록](../../examples/spellimals/docs/reuse.ko.md)에 현행 동작과 선행 과제를 구분해 둔다. P0~P6의 구분, 배포 방식, 실험 한도는 계획에서 제안한 값이다.

**작업 순서 결정(2026-12-26).** 분석과 설계 인계가 지나치게 잘게 나뉘어 P0-01의 결과를 바탕으로 Max에서 [본편 전체 설계](../../examples/spellimals/docs/contract.ko.md)를 마무리하고 [Ultra 한 번의 구현 요청](../../examples/spellimals/docs/prompt.ko.md#통합-구현-ultra)으로 이어 간다. P0~P6는 구현 순서와 검증·재개 지점으로 유지한다. 설계의 전투 수치와 배치 등은 구현 후 같은 입력으로 확인할 초깃값이다.

**본편 구현과 표현 결정(2026-12-26).** [Spellimals RPG](../../examples/spellimals/README.md)를 한 번의 Ultra 작업으로 구현한다. 제목은 Spellimals만 표시한다. 튜토리얼과 사람 캐릭터를 빼고 현재 선택에 필요한 문구만 남긴다. 기존 동물·자연물의 재질과 비율에 맞춰 필요한 [현장 소품](../../examples/spellimals/art/README.md)은 Blender에서 제작한다.

**이동과 진행 결정(2026-12-26).** 탐험 중에는 우클릭한 곳까지 무리가 걷는다. 한 가지 의뢰만 차례로 따라가는 흐름을 줄이고 플레이어가 탐험, 성장, 전투에서 선택할 수 있게 한다. [현재 구현](../../examples/spellimals/docs/features/content/README.md)은 목장·초원·강변에서 출발 경로를 고르고 의뢰를 바꿔도 진행을 보존한다. 꽃밭에서 배우는 능력과 전투 중 지원 공격·방벽을 추가했다.

**오픈 필드 결정(2026-12-26).** 플레이어가 목장을 나서며 직접 목적지와 활동을 정할 수 있도록 [Spellimals RPG의 여섯 지역](../../examples/spellimals/docs/features/content/README.md#여행-지도)을 한 필드에 연결한다. 처음부터 어느 지역이든 걸어갈 수 있다. 본편 의뢰는 이야기 순서에 따라 열리고, 야생 동물과의 겨루기와 꽃밭 교감은 의뢰와 독립적으로 진행한다.

## 선언형 절차적 모델링

**설계 요청(2026-12-26).** [제안서 원문](../features/procedural-modeling/proposal.ko.md)을 보존한다. [01 Ultra 분석](../features/procedural-modeling/analysis.ko.md)을 반영해 기존 엔진의 기능을 최대한 활용하는 방향으로 모델링 핵심 아키텍처를 결정하고 [02 Max 제안서 v2](../features/procedural-modeling/proposal-v2.ko.md)를 작성한다.

**v2의 설계 선택.** 전개한 장면에는 원래 인수 이름이 사라지고 표시용 삼각형만으로는 면의 연결 관계를 복원할 수 없다. 생성 호출을 별도 원본으로 보존하고 기존 모델·연산·실행·렌더링 경로에 연결한다. 편집용 형상에서는 요소와 출처를 함께 전달한다. [장갑판 사례와 검증 결과](../features/procedural-modeling/verification-v2.ko.md)를 남긴다. 구체적인 형식과 API는 이번 설계안에 속한다.

**개발 계획 요청(2026-12-26).** 제안서 v2를 바탕으로 [P0~P4 단계별 개발 계획](../features/procedural-modeling/development.ko.md)과 [모드별 개발 프롬프트](../features/procedural-modeling/prompt.ko.md)를 작성한다. 장갑판 조회와 편집을 첫 구현 회차에 연결하는 순서와 단계별 실험 규모는 개발 계획에서 제안한 값이다.

**첫 구현 요청(2026-12-26).** 별도 워크트리에서 03 Ultra로 P0과 P1을 구현하고 작업 단위별로 커밋한다.

**기준 측정 요청(2026-12-26).** 기존 모델링 워크트리에서 04 Persistent로 [P0-04 실기 측정](../features/procedural-modeling/prompt.ko.md#p0-04-persistent)과 [P1-04 오프라인 대조](../features/procedural-modeling/prompt.ko.md#p1-04-persistent)를 차례로 진행하고 작업 단위별로 커밋한다.

**교차 검증 요청(2026-12-26).** 같은 워크트리에서 [P0-05](../features/procedural-modeling/prompt.ko.md#p0-05-ultra)와 [P1-05](../features/procedural-modeling/prompt.ko.md#p1-05-ultra)를 차례로 진행하고, 작업물의 실제 스크린샷을 채팅에 표시한다.

**P2 분석 요청(2026-12-26).** 기존 모델링 워크트리에서 [P2-01 Ultra](../features/procedural-modeling/prompt.ko.md#p2-01-ultra)를 진행한다. 기존 엔진의 기능을 최대한 활용할 수 있도록 [재사용 경로와 반례](../features/procedural-modeling/p2-analysis.ko.md)를 분석하고 작업 단위마다 커밋한다.

**이전 순서(2026-12-26, 12월 27일 대체).** 각 기능마다 01~05를 반복하던 계획을 [P2-01 이후 8회차](../features/procedural-modeling/development.ko.md#기존-근거)로 묶는다. 이미 검증한 기반을 재사용하고 모드 전환을 줄이기 위해 Max는 P2와 공통 계약, P4 고급 형상을 결정할 때 사용한다. Ultra는 P2 구현과 P3 기반, P3 구현과 P4 사전 분석, P4 구현과 통합, 최종 교차 검증을 맡는다. Persistent는 P2 실기와 전체 성능·품질 검증을 맡는다. 기존 모델링 워크트리에서 계획과 프롬프트를 수정하고 작업 단위마다 커밋한다.

**1회차 설계 요청(2026-12-26).** 기존 모델링 워크트리에서 [1회차 Max](../features/procedural-modeling/prompt.ko.md#1회차-max)로 기존 엔진의 기능을 최대한 활용해 P2 핵심 설계와 P3·P4 공통 계약을 결정하고 작업 단위마다 커밋한다. 구체적인 [원본·배치·게시 규칙과 시험별 기대값](../features/procedural-modeling/development.ko.md#1회차-결정)은 이번 설계에서 선택했다. 이때 P4 고유의 형상·변형 방식은 후속 설계로 남겼다.

**2회차 구현 요청(2026-12-26).** [2회차 Ultra](../features/procedural-modeling/progress.ko.md#2회차-ultra)는 기존 모델링 워크트리에서 엔진의 기존 기능을 최대한 활용해 P2와 P3 비교 기반을 구현하고 작업 단위마다 커밋한다. [B03 재생 자료](../features/procedural-modeling/p2-replay.ko.md)는 3회차 실기 검증에, [전체 계산 비교기](../features/procedural-modeling/p3-replay.ko.md)는 4회차 부분 계산과 도구 통합에 사용한다.

**3회차 실기 요청(2026-12-26).** 기존 모델링 워크트리에서 [3회차 Persistent](../features/procedural-modeling/prompt.ko.md#3회차-persistent)로 P2의 실기 검증과 최적화를 진행하고 작업 단위마다 커밋한다. 중간에도 작업 이미지를 채팅에 공유하고 마지막에 실기 화면을 보여 준다.

**진행 방식 변경(2026-12-27).** 반복 분석과 모드 전환으로 구현이 지연돼 남은 기술 결정을 [통합 아키텍처](../features/procedural-modeling/architecture.ko.md)에 함께 문서화한다. 기존 1~3회차의 구현·검증·사용량은 보존한다. [03 Ultra 한 번](../features/procedural-modeling/prompt.ko.md#03-ultra-통합-구현)으로 P2 독립 검산부터 P3·P4 구현과 통합까지 잇고 [04 Persistent](../features/procedural-modeling/prompt.ko.md#04-persistent-측정과-개선)에서 측정과 개선을 진행한다. [개발 모드 규칙](../../rules/development-mode/README.md)에 따라 05 Ultra로 피처 전체를 교차 검증한다.

**통합 구현과 장치 사용(2026-12-27).** 사용자가 기존 모델링 워크트리에서 P4까지 작업 단위로 커밋하고 중간 결과를 화면으로 확인하도록 요청했다. 그래픽 작업과 잠금이 겹쳐 중단한 뒤 사용자 지시에 따라 기존 소유자의 정상 반납과 단독 실행 가능 여부를 확인하고 재개했다. [03 결과와 검증 자료](../features/procedural-modeling/progress.ko.md#03-ultra-통합-구현)를 유지하며 04에 할당한 실기·CPU 성능 측정은 별도로 진행한다.

**통합 측정과 인계(2026-12-27).** [04 기록](../features/procedural-modeling/progress.ko.md#04-persistent-통합-측정)의 변경 전 기준에서 불필요한 생성·쓰기 여섯 지표가 모두 0이어서 구현과 기본 경로를 유지했다. 빌드 `4f1d6415`에서 P3 실기 8회와 P4 CPU 6회를 마쳤다. 05에서는 [저장한 장부](../features/procedural-modeling/p34-replay.ko.md#04-원자료-검산)로 비용과 오차를 독립 판정하고 별도 기능 확인은 측정 횟수와 구분한다.

**모델링 예제 평가(2026-12-27).** 사용자가 다양한 모델을 먼저 나열하고 직접 만들어 평가하도록 요청했다. [여섯 가지 모델링 실험](../features/procedural-modeling/gallery.ko.md)에서 매개변수 편집, 조립 관계, 형상 재사용과 정적 배포 결과를 비교했다. 04의 비용 측정 자료와 05의 교차 검증 기준은 유지했다.

**모델링 예제 확장(2026-12-27).** 사용자가 자동차, 로봇, 건축물 내부, 나무와 동물을 기존 엔진으로 만들어 평가하도록 요청했다. [두 번째 갤러리](../features/procedural-modeling/gallery-02.ko.md)는 첫 갤러리의 주전자와 원본·배포 절차를 재사용하고, 고정 배치에서의 조각과 새 배치 추가를 나누어 평가한다.

**모델링 시스템 v3 제안 요청(2026-12-27).** 사용자는 두 번째 갤러리의 전반적인 결과가 프로덕션 품질에 미치지 못한다고 평가했다. AAA급 자동차 모델링을 목표로 기존 모델링 워크트리에서 01 Ultra로 [기존 엔진을 분석](../features/procedural-modeling/analysis-v3.ko.md)하고 기존 기능을 최대한 활용하는 [v3 기술 제안서](../features/procedural-modeling/proposal-v3.ko.md)를 작성해 작업 단위별로 커밋한다. 제안한 차종·곡면 표현·검사 수치와 배포 범위는 통합 설계에서 검토할 후보로 남긴다.

**모델링 v3 통합 설계(2026-12-27).** 01 제안의 다음 단계로 [제작 기준](../features/procedural-modeling/reference-v3.ko.md), [원본·곡면·편집](../features/procedural-modeling/architecture-v3.ko.md), [조립·재질·배포](../features/procedural-modeling/appearance-v3.ko.md)를 정리했다. 기존 모델 원본 v1을 유지하고 공유 패치망과 가중 변위만 새 표준 정의로 선택한다. 차량과 미술 자료는 예제에 둔다. 차체 치수와 시안·허용 오차·장치·실험 상한은 이번 설계에서 정한 검증 기준이다. [개발 계획](../features/procedural-modeling/development-v3.ko.md)과 [모드별 프롬프트](../features/procedural-modeling/prompt-v3.ko.md)는 피처 전체에 적용한다. 기존 P0~P4의 측정 사용량과 판정은 유지한다.

**설계 선택.** [P4 추출 방식과 자원 한도](../features/procedural-modeling/p4-volume.ko.md), [조각·변형의 세부 입력](../features/procedural-modeling/p4-deform.ko.md), [04의 변경안 한도와 채택 기준](../features/procedural-modeling/development.ko.md#04a-기준과-04b-개선)은 다음 구현과 검증에 사용할 기술 설계에서 정한 값이다.

**모델링 v3 구현 요청(2026-12-27).** 사용자가 통합 설계에 이어 구현 진행을 요청했다. 기존 모델링 워크트리에서 작업 단위별로 커밋하고 [03의 구현 결과와 미달 항목](../features/procedural-modeling/implementation-v3.ko.md)을 함께 보존한다. 실기 잠금 충돌 이후에는 다른 작업의 정상 반납과 단독 실행 가능 여부를 확인하고 재개한다. 화면 품질과 04 측정 승인은 별도로 남아 있다.

**모델링 v3 실기 재개와 검수 기준(2026-12-27).** 사용자는 GPU 잠금 반납과 단독 실행 가능 여부를 확인한 뒤 03 Ultra에서 도면 윤곽과 곡면을 개선하고 실기 검증까지 진행하도록 요청했다. 윤곽·곡면의 연결·접촉은 형상과 법선에서 확인한다. 반사·투과·미세한 질감은 재질과 셰이더 항목으로 분리한다. 원인이 겹치면 같은 카메라에서 형상과 광학 조건을 나누어 확인하고 미확정 항목은 [실기 검증 기록](../features/procedural-modeling/rally-verification-v3.ko.md)에 남긴다.

**포토리얼리즘과 통합 순서(2026-12-27).** Rally 07의 도면과 기능 시험은 통과했으나 도장의 번들거림과 인공적인 조명이 남았다. 사용자는 실제 자동차 사진에 가까운 표현을 목표로 모델링 작업을 먼저 `main`에 병합하고, 통합한 코드에서 환경과 조명, 물리 기반 소재, 미세 표면 생성, 정밀 모델링, 사진적 출력의 담당 피처를 검토하도록 요청했다. 문서 배치는 제안 단계다.

**자동차의 사진적 사실감과 피처 배치(2026-12-27).** 사용자는 모델링을 병합한 `main`에서 기존 기능을 우선 활용하고 포토리얼리스틱한 자동차를 두 피처의 공동 검증 대상으로 삼도록 요청했다. [Graphics v2](../features/graphics/v2/proposal.ko.md)에 환경과 조명·물리 기반 소재·미세 표면 생성·사진적 출력을, [Procedural Modeling v4](../features/procedural-modeling/proposal-v4.ko.md)에 외판 곡률·패널 조립·부품 단면을 둔다. [Rally 07 공동 검증안](../features/graphics/v2/verification/rally-07.ko.md)에서 같은 차량과 카메라로 형상과 광학의 영향을 분리한다. 이번 범위는 01 Ultra 분석과 기술 제안이다. 새 허용치와 측정 한도는 설계에서 확정한다.

**Graphics v2와 Procedural Modeling v4의 통합 설계(2026-12-27).** 사용자는 `main`에서 기존 엔진 기능을 우선 활용해 두 제안의 공통 계약과 핵심 아키텍처를 02 Max로 확정하도록 요청했다. [모델링](../features/procedural-modeling/architecture-v4.ko.md)이 곡면과 단면·배치·편집 원본을, [Graphics](../features/graphics/v2/architecture.ko.md)가 환경과 표면 응답·촬영을 맡는다. [배치별 연결표](../features/graphics/v2/contract.ko.md)로 같은 형상에 적용한 마감을 화면·선택·정적 배포까지 추적한다. [03 통합 구현](../features/graphics/v2/README.md)에서 두 피처를 함께 연결한다. [실사와 비용의 인수 조건](../features/graphics/v2/acceptance.ko.md)은 설계 목표다. 실차 적합성과 장치 성능은 아직 검증하지 않았다.

**자동차 통합 구현(2026-12-27).** 사용자는 새 워크트리에서 Graphics v2와 Procedural Modeling v4를 03 Ultra로 P0부터 P4까지 연결하고 작업 단위마다 커밋하도록 요청했다. [구현 기록](../features/graphics/v2/progress.ko.md)에 기준과 변경 후 실제 장치 화면 및 미검증 항목을 남긴다.

**차량 전체 형상의 우선순위(2026-12-27).** 사용자는 03 실기에서 보닛과 전면은 비교적 괜찮지만 창문을 받치는 필러가 단순한 기둥처럼 보이고 후면 구조가 빈약하다고 평가했다. 세부 마감보다 차 전체의 기본 형태와 부품 구성을 먼저 개선한다. [모델링 검토](../features/procedural-modeling/architecture-v4.ko.md#차량-전체-형상-검토)에 형상 과제와 검증할 시점을 구분했다.

**조명과 반사의 기본 품질(2026-12-27).** 사용자는 모델을 바꾸거나 시점을 옮길 때마다 수치를 다듬어야 하는 상황을 엔진의 개선 과제로 지적했다. 기본 설정에서도 조명과 반사가 자연스러워야 한다. [개선 사항](../improvements/lighting-and-reflections/defaults.ko.md)에 기본 경로에서의 품질과 예제 조정 결과를 분리해 기록한다.

**차량 형상 개선의 종료 기준(2026-12-27).** 사용자는 조명과 반사를 유지하고 필러와 후면의 기본 형상을 다듬기 전에 종료 조건을 정하도록 요청했다. [기본 형상 개선의 종료 조건](../features/procedural-modeling/architecture-v4.ko.md#기본-형상-개선의-종료-조건)에 완료 판정과 미완료 중단을 구분했다. 통합안 최대 2회·60분은 제안값이다.

**픽업트럭 편집 결정(2026-12-27).** Rally 07을 보존하고 현대식 픽업트럭을 새 제작 대상으로 한다. 조명과 반사는 유지한다. 기존 워크트리에서 04 Persistent로 동일한 모델을 에디터와 예제 앱에서 실시간으로 변형한다. 앞선 2회·60분 제안은 적용하지 않는다. [판정표](../features/procedural-modeling/pickup.ko.md)에 따라 원인별 개선 가설은 최대 세 개, 두 번 연속 개선이 없으면 해당 항목을 중단한다.

**선언형 형상 연산(2026-12-28).** 사용자는 픽업트럭 타이어의 반복 배치를 검토한 뒤 P0 수학·벡터·변환·형상 생성, P1 곡선·곡면·형상 편집, P2 공간 분석과 자동 검증을 바로 구현하기로 했다. [형상 연산과 타이어 예제](../features/procedural-modeling/geometry-operations.ko.md)는 기존 Operation의 실행 계획과 Collection을 사용하고 렌더러와 CPU 메시 생성 코드를 공유한다.

**픽업트럭 타이어 전환(2026-12-28).** 사용자는 새 형상 연산을 기존 픽업트럭 타이어에 적용하도록 요청했다. 앱과 에디터에서 같은 [타이어 선언](../../examples/procedural-modeling/pickup/tyre-operation.ts)을 실행한다. 금속 휠과 네 바퀴의 배치, 기존 정점과 면 식별자를 유지했다. [검증 기록](../features/procedural-modeling/geometry-operations.ko.md#재현과-측정)에 교체 전후 결과를 남겼다.

**픽업트럭 전체의 선언형 파일화(2026-12-28).** 사용자는 Graphics v2와 Procedural Modeling v4 작업을 `main`에 병합한 뒤 기존 엔진을 최대한 활용해 트럭 전체를 선언형 파일로 구조화하는 01 Ultra 기술 제안을 요청했다. 병합 기준은 `6493ad43`이다. [Procedural Modeling v5 제안서](../features/procedural-modeling/proposal-v5.ko.md)에 현행 저장 범위와 검증 결과를 기록했다. 모듈 형식과 단일 전달본, 구현·검증 단계는 제안이며 02에서 확정한다.

**픽업트럭 선언형 파일의 통합 설계(2026-12-28).** 사용자는 `main`에서 기존 엔진을 최대한 활용하는 Procedural Modeling v5의 02 Max 설계를 요청했다. [공통 계약](../features/procedural-modeling/contract-v5.ko.md)은 기존 원본 형식을 유지하고 프로젝트·부품 모듈·단일 전달본을 구분한다. [아키텍처](../features/procedural-modeling/architecture-v5.ko.md)는 함수와 반복을 기존 Operation으로 컴파일하고 공용 CPU 분할기와 Execution을 사용한다. 문서·조립·캐시는 함께 확정하고 화면 확인과 파일 저장은 따로 추적한다. [인수 시험](../features/procedural-modeling/acceptance-v5.ko.md)에서 차량 예제 코드 없이 형상 함수를 편집해 다시 여는 것을 요구한다. 제품 구현과 실기는 03 이후의 검증 대상이다.

**픽업트럭 선언형 파일 03 통합 구현(2026-12-28).** 사용자는 새 워크트리에서 P0부터 P4까지 기존 엔진을 활용해 구현하고 작업 단위별 커밋과 실제 화면 공유를 요청했다. [구현 기록](../features/procedural-modeling/execution-v5.ko.md)에 TALUS 26개 그룹의 원본, Operation·Collection과 곡면 함수의 연결 범위, Execution 편집, 에디터·예제 앱·CLI 간 전달과 실기 결과를 남겼다. 폴더 전체의 조건부 교체를 지원하지 않는 호스트는 단일 파일로 내보낸다. 04 성능 비교와 05 교차 검증은 별도 단계다.

**픽업트럭 선언형 파일의 실기 개선 범위(2026-12-28).** 사용자는 기존 모델링 워크트리에서 04 Persistent 실기 검증과 최적화를 진행하되 불필요한 최적화와 과도한 개선을 피하도록 요청했다. [04 측정 기록](../features/procedural-modeling/performance-v5.ko.md)에 실제 편집 중의 표시 누락, 첫 조립과 곡면 수식 중복을 구분한다. 이미 구현한 세 변경안의 효과와 회귀를 확인하고 이번 작업을 마친다. 기존 100 ms 판정선과 미달 결과는 그대로 남긴다. 수치를 맞추기 위한 후속 변경안과 05 교차 검증은 이번 범위에 포함하지 않는다.

<a id="procedural-morphing"></a>

## Everlight Procedural Morphing

**독립 기술 기획 요청(2026-12-30).** 사용자는 기린의 성장과 전신 연결을 구현한 경험을 바탕으로 모핑을 자유롭게 조합하고 다시 합성할 수 있는 독립적인 엔진 기술로 기획하기로 했다. 기존 함수 합성과 선언형 아키텍처를 최대한 활용해 작성량을 줄이고 유연하게 변형할 수 있도록 [기획안](../features/procedural-morphing/proposal.ko.md), [단계별 개발 계획](../features/procedural-morphing/development.ko.md), [개발 모드별 프롬프트](../features/procedural-morphing/prompt.ko.md)를 작성한다.

**기획 당시의 제안.** [현행 연산으로 확인한 동작](../features/procedural-morphing/baseline.ko.md)을 출발점으로 삼았다. 함수 이름과 구현 경계, 기린 외의 호스 사례, 작성량·성능 목표와 반복 한도는 02 설계에서 검토하기로 했다.

**01 전체 시스템 분석 요청(2026-12-30).** 사용자는 기존 함수 합성과 선언형 아키텍처를 최대한 활용하는 방향으로 전체 시스템 분석을 요청했다. [01 분석](../features/procedural-morphing/analysis.ko.md)에서 기린의 목과 호스에 같은 Operation 식을 적용했다. 점의 순서, 자세가 다른 표본, 반사 방향, 같은 시각의 편집을 대조했다. [후보 함수의 분류와 추가로 필요한 관계](../features/procedural-morphing/analysis.ko.md#functions)는 분석 결과이며 공개 API와 실행 방식은 02 설계로 넘겼다.

**02 전체 통합 설계 요청(2026-12-30).** 사용자는 기존 엔진의 함수 합성과 선언형 아키텍처를 최대한 활용해 전체 통합을 설계하도록 요청했다. [02 설계](../features/procedural-morphing/contract.ko.md)는 기존 Operation과 Animation Source를 사용하고 표면에 점별 변위를 적용하는 `morph.offset`을 도메인 연산으로 추가하는 방향을 잡았다. API와 편집 형식, 호스 대조군, [측정 기준과 반복 한도](../features/procedural-morphing/development.ko.md#measure)는 설계에서 정한 구현 기준이다. [03 Ultra](../features/procedural-morphing/prompt.ko.md#implementation)에서 P0~P5를 한 번에 구현하고 검증한다.

**03 통합 구현 요청(2026-12-30).** 사용자는 새 워크트리에서 큰 작업 단위마다 커밋하고, `examples`에 간단한 활용 예제를 추가해 코드와 영상을 함께 확인하기로 했다. [구현 기록](../features/procedural-morphing/progress.ko.md)에 적용 범위와 검증 결과를 남긴다.

**모핑 API 문서 보강 요청(2026-12-30).** 사용자는 공개 함수에서 실행 예제로 바로 이동하고, 함수마다 매개변수의 제약과 합성 방법, 실패한 입력을 복구하는 방법을 확인할 수 있게 해 달라고 요청했다. [모핑 가이드](../guides/presentation/morphing.ko.md)는 일곱 예제를 독립적으로 실행할 수 있게 구성한다. [호출 경로](../../packages/capability/tests/catalog.test.ts)와 [문서의 코드](../../tests/api-guide-morphing.test.ts)를 각각 검증한다.

**기린 대회전(2026-12-30).** 사용자는 기린의 성장과 보행을 [단일 HTML 탐색 예제](../../examples/giraffe-spin/play.ko.md)에 재사용하고 GPT Sites에도 배포하도록 요청했다. WASD와 Shift로 이동하고 F로 두 체형을 오간다. 첫 화면 피드백에 따라 화면 제목은 제거하고 조작 안내는 유지했다. 풀과 나뭇잎의 세부 무늬는 실행할 때 생성한다.

**기린 대회전의 식생과 하늘(2026-12-30).** 사용자는 풀밭을 더 촘촘하게 채우고 여러 종류의 나무와 잎을 절차적으로 생성하며 하늘은 스카이박스로 표시하도록 요청했다. [수종별 가지와 잎](../../examples/giraffe-spin/grove.js), 지형과 그늘에 따른 분포, [큐브맵](../../examples/giraffe-spin/skybox.js)을 단일 HTML에서 생성한다.

**기린 대회전의 먹기와 성장(2026-12-30).** 사용자는 Space로 근처 풀이나 나뭇잎을 먹고, 성장 수치를 표시하지 않은 채 한입씩 먹을수록 기린이 서서히 커지도록 요청했다. [먹기 동작](../../examples/giraffe-spin/feeding.js)은 입이 닿는 식물을 찾는다. [기존 성장 모핑과 회전](../../examples/giraffe-spin/motion.js)을 함께 사용해 먹으며 자라다가 F로 진화하거나 성체에서 아기로 돌아갈 수 있다.

**기린 대회전의 질주와 점프(2026-12-30).** 사용자는 지면에 붙어 보이는 달리기를 실제 영상에 맞춰 다듬고 Space로 매번 다른 자세로 점프하기를 요청했다. 먹기는 E로 옮겼다. [달리기와 점프](../../examples/giraffe-spin/athletics.js)는 기존 기린의 관절과 체형을 사용한다. [참고 영상과 조작 안내](../../examples/giraffe-spin/play.ko.md)에 실제 접지 순서와 게임에서 강조한 공중 동작을 구분해 기록했다.

**기린 대회전의 행동과 궤적(2026-12-30).** 사용자는 점프 규칙을 게임에 두고 기린의 행동에 기존 Ability를 활용하기로 했다. [행동 선언](../../examples/giraffe-spin/abilities.ts)은 동기 `ability`로 먹기, 점프, 진화와 중단 조건을 합성한다. 게임이 중력과 이륙·착지를 정하고 [궤적 예측](../../packages/trajectory/src/predict.ts)은 `@everlight/trajectory/predict`에서도 독립적으로 가져온다. 선언형 입력 장치와 매핑은 사용자가 별도로 기획한다. IR 분석을 통한 범용 트리 셰이킹과 다른 패키지로의 적용 범위는 추후 논의한다.

<a id="ir-driven-tree-shaking"></a>

## Everlight IR-driven Tree Shaking

**독립 기술 기획 요청(2026-12-30).** 사용자는 기린 예제에서 시험한 IR 분석을 독립적인 엔진 기술로 기획하고 패키지별 Subpath Exports를 함께 고려하도록 요청했다. 기존 함수 합성과 선언형 아키텍처를 최대한 활용한다. [기획안](../features/ir-driven-tree-shaking/proposal.ko.md) · [단계별 개발 계획](../features/ir-driven-tree-shaking/development.ko.md) · [모드별 프롬프트](../features/ir-driven-tree-shaking/prompt.ko.md). 구체적인 공개 경로, 지원 범위와 측정 목표는 이 시점의 제안이었다.

**전체 통합 설계 요청(2026-12-31).** 사용자는 01 분석에 이어 패키지별 Subpath Exports와 기존 함수 합성·선언형 아키텍처를 최대한 활용하는 02 Max 설계를 요청했다. [02 설계](../features/ir-driven-tree-shaking/contract.ko.md)는 [격리 실험](../features/ir-driven-tree-shaking/design-evidence.ko.md#factor)을 근거로 독립 공개 경로와 기존 실행기에 대한 정적 연결을 함께 채택했다. [패키지별 판단](../features/ir-driven-tree-shaking/baseline.ko.md#packages)과 인수 기준은 03 통합 구현에 적용할 설계이며 아직 구현 전이다.

**전체 통합 구현 요청(2026-12-31).** 사용자는 02 설계에 따라 03 Ultra에서 P0~P6을 함께 구현하고 패키지별 Subpath Exports와 기존 함수 합성·선언형 아키텍처를 최대한 활용하도록 요청했다. [구현과 검증 기록](../features/ir-driven-tree-shaking/progress.ko.md)과 [사용 가이드](../features/ir-driven-tree-shaking/usage.ko.md)에 공개 경로, 선언별 선택·전체 연결, 설치본 검증과 04 측정의 경계를 남겼다.

**전체 측정과 개선 요청(2026-12-31).** 사용자는 제시한 04 Persistent 절차에 따라 패키지별 Subpath Exports와 기존 함수 합성·선언형 구조를 활용해 측정하고 개선하도록 요청했다. [02에서 정한 한도](../features/ir-driven-tree-shaking/contract.ko.md#budget)를 유지한다. 같은 선언의 기존 실행·전체 연결·선택 연결을 비교하고, 공개 경로와 기린의 변환은 별도로 기록한다. [04 측정과 개선 기록](../features/ir-driven-tree-shaking/results.ko.md)

**최종 교차 검증 요청(2026-12-31)과 검증 중 수정(2027-01-01).** 사용자는 제시한 05 Ultra 절차에 따라 패키지별 Subpath Exports와 기존 엔진의 함수 합성·선언형 아키텍처를 활용해 전체 결과를 교차 검증하도록 요청했다. [05 검증 기록](../features/ir-driven-tree-shaking/final.ko.md)에 04B1의 독립 재설치, 복원 세션의 출력 관찰, 외부 패키지 루트와 하위 경로의 버전 판정, 생성 진입점의 추가 재수출 검사를 구분했다. 벡터 길이 계산에 공간 변환 구현이 포함돼 기존 벡터 함수를 독립 모듈로 옮겼다. 공개 경로와 함수 합성은 유지한다. 04의 원자료는 유지하고 수정본의 측정값은 별도 기록한다.

**독립 왕복 게임의 Chrome 빌드 한도(2027-01-01).** 사용자는 05B1에서 별도로 기록한 Chrome 대상 왕복 게임의 빌드 시간 1.2561배를 분석하고 P0의 **1.20배 이하**로 개선해 다시 교차 검증하도록 요청했다. 같은 게임 선언과 공개 하위 경로를 유지하고, 한 세트에서 새로 측정한 선택 연결과 P0의 중앙값으로 판정한다. [후속 검증](../features/ir-driven-tree-shaking/relay.ko.md)

## Progressive Composition

**독립 기술 기획과 설계 피드백(2026-12-29).** 사용자는 EMBER 조립에서 경험한 점진적 합성을 [Progressive Composition](../features/progressive-composition/proposal.ko.md)이라는 독립적인 엔진 기술로 기획하기로 했다. 기존 함수 합성과 선언형 아키텍처를 최대한 활용해 더 적은 코드로 다양한 연산을 표현하고, [설계 피드백](../features/progressive-composition/feedback.ko.md)을 여러 차례 주고받는다. [기존 엔진 실험](../features/progressive-composition/baseline.ko.md)과 [단계별 개발 계획](../features/progressive-composition/development.ko.md)을 바탕으로 [02 Max](../features/progressive-composition/prompt.ko.md#design)에서 설계를 다듬기로 했다. 당시 공개 API와 첫 버전의 입력 범위, 성능 목표는 검토 대상이었다.

**Progressive Composition 02의 편집 이력 결정(2026-12-29).** 사용자는 외부 대화로 요청한 시트 수정을 뒤의 마감 조립과 별도 이력으로 남기기로 했다. 차체 15개 그룹에서 시트를 790 mm에서 840 mm로 올리고 전조등·핸들바·머드가드를 한 묶음으로 더한 뒤 한 번 되돌리면 마감만 빠지고 시트는 840 mm로 남는다. [동일한 완성본에서 달라졌던 되돌리기](../features/progressive-composition/analysis.ko.md#result)를 [02 인수 조건](../features/progressive-composition/contract.ko.md#undo)에 반영한다.

**Progressive Composition 02의 열린 입력과 미리보기 결정(2026-12-29).** 사용자는 [같은 실행에 새 함수와 부품을 추가](../features/progressive-composition/contract.ko.md#feed)하기로 했다. 입력이 없을 때는 기다리고 끝을 알리면 남은 작업을 처리한 뒤 완료한다. 마감 세 부품 중 전조등만 도착해도 [유효한 중간 결과를 먼저 표시](../features/progressive-composition/contract.ko.md#preview)한다. 전조등·핸들바·머드가드가 모이면 한 번에 확정한다. 미리보기와 확정은 별도로 검증한다.

**Progressive Composition 02의 미리보기 수정 이력과 설계 완료(2026-12-29).** 사용자는 네 번째 피드백에서 [A안](../features/progressive-composition/feedback.ko.md#draft)을 선택했다. 미리보기에서 대화로 요청한 수정도 하나씩 되돌릴 수 있어야 한다. 전조등 모양을 바꾼 경우 마감 세 부품을 한 번에 확정하고, 첫 되돌리기로 전조등 모양만 복원한다. 두 번째에는 마감 전체가 빠지고 시트는 840 mm로 남는다. [02 Max 통합 설계](../features/progressive-composition/contract.ko.md#draft)는 기존 문서 이력에 마감 원형과 수정본을 함께 넣고 최종본만 공개하는 방법을 정했다. [03 Ultra](../features/progressive-composition/prompt.ko.md#implementation)에서 P0~P5를 통합 구현하고 검증한다.

**Progressive Composition 03 통합 구현과 안장 피드백(2026-12-29).** 사용자는 전체 통합 구현을 요청하고 실제 조립을 본 뒤 안장 디테일과 새 텍스처·머티리얼을 사용한 개선을 요청했다. [공통 진행 경로](../features/progressive-composition/usage.ko.md)는 기존 Operation으로 묶는 기준을 선언하고 모델과 위젯은 각 문서에서 확정한다. 진행 중 받은 안장 수정은 별도의 함수 교체 한 건으로 처리했다. 기존 112배치 촬영본을 비교 기준으로 보존하고, 가죽과 봉제선을 더한 113배치 결과는 [별도 사례](../features/progressive-composition/progress.ko.md#implementation)로 검증했다.

**EMBER 부품별 재질(2026-12-29).** 사용자는 안장에 이어 오토바이의 다른 부품에도 텍스처와 머티리얼을 적용해 달라고 요청했다. [부품별 재질](../../examples/procedural-modeling/motorcycle/finishes.ts)은 기존 모델의 부품과 재질 역할을 함께 참조한다. [확대 화면](../features/progressive-composition/usage.ko.md#finishes)은 같은 조립 상태와 조명으로 확인한다.

**EMBER 조명과 반사(2026-12-29).** 사용자는 일부 부품의 광택과 명암이 서로 어울리지 않는다고 지적했다. [EMBER 스튜디오](../../examples/procedural-modeling/motorcycle/studio.ts)에서 카메라 노출과 환경을 유지한 채 보조광에 그림자를 적용하고 좁은 틈의 차폐와 재질별 광택을 함께 조정한다. [탱크의 줄무늬와 도장](../../examples/procedural-modeling/motorcycle/finishes.ts)은 코팅을 공유하고 [전조등의 발광 무늬](../../examples/procedural-modeling/motorcycle/optics.ts)는 편집한 높이를 따른다.

**아기 기린 카스테라(2026-12-29).** 사용자는 Blender 없이 Everlight 선언과 함수 합성으로 아기 기린을 만들고 전체 화면에서 보며 피드백하기로 했다. [카스테라](../features/progressive-composition/usage.ko.md#castella)는 몸과 얼굴의 얼룩이 다르고 귀가 따로 붙은 듯 보인다는 의견에 따라 하나의 얼룩 함수를 몸·목·머리·귀 뿌리에 공유한다. 귓바퀴를 접어 귀 안쪽을 같은 표면에 그린다.

**카스테라의 대기 동작(2026-12-29).** 사용자는 가만히 선 카스테라가 눈을 깜빡이고 귀와 꼬리를 움직이길 요청했다. [동작 선언](../../examples/procedural-modeling/castella/idle.ts)은 좌우 귀와 눈, 꼬리의 주기를 따로 정한다. Live Canvas에서 형상을 표시할 때만 적용한다. 모델 수정과 되돌리기를 이어 갈 수 있도록 시간에 따른 동작은 모델 원본과 저작 이력에 기록하지 않는다.

**카스테라의 걸음(2026-12-29).** 사용자는 카스테라가 걷는 모습도 보고 싶다고 했다. [보행](../../examples/procedural-modeling/castella/stride.ts)과 [대기 동작](../../examples/procedural-modeling/castella/walk.ts)을 합성한다. Live Canvas에서 스페이스바로 걸음을 멈추면 네 발이 모두 닿은 자세에서 눈과 귀, 꼬리만 계속 움직인다. 관람 창마다 재생 상태를 따로 둔다.

**카스테라의 보행 조정(2026-12-29).** 사용자는 실사 기린의 보행을 참고해 앞다리의 굽힘과 펴짐, 앞발과 뒷발의 접지 시간과 궤적, 골반에서 어깨·목·머리로 이어지는 움직임을 함께 개선하기로 했다. [보행 선언](../../examples/procedural-modeling/castella/stride.ts)에서 앞뒤 발의 움직임을 따로 정하고 같은 보행 주기로 몸통의 자세와 시선을 계산한다. [원자료와 비교 결과](../features/progressive-composition/progress.ko.md#castella-walk)를 함께 남긴다.

**카스테라의 잔털과 어깨(2026-12-29).** 사용자는 귀와 뿔 끝까지 보송한 잔털을 더하고, 걸을 때 목과 몸통이 한 덩어리의 점토처럼 이어지길 요청했다. 조립 순서와 편집 이력을 유지하기 위해 몸통과 목의 선언은 따로 둔다. 두 부품이 모이면 Live Canvas에서 [한 장의 피부](../../examples/procedural-modeling/castella/mantle.ts)를 만들고 [잔털](../../examples/procedural-modeling/castella/groom.ts)을 심는다. 피부와 털은 같은 자세를 따르며 얼룩은 원래 피부 좌표에 고정한다.

**카스테라의 다리와 몸통(2026-12-30).** 사용자는 걸을 때도 다리와 몸통이 목처럼 한 덩어리로 이어지길 요청했다. 네 다리와 몸통의 조립 단위는 유지하고 [표시할 때 피부를 연결](../../examples/procedural-modeling/castella/limbs.ts)한다. 정강이와 발굽은 종전 걸음을 따르고 어깨와 엉덩이에서 다리의 움직임을 몸통과 섞는다. [사용자가 확인한 걸음](../features/progressive-composition/progress.ko.md#castella-limbs)을 유지한다.

**기린과 모터사이클의 공통 모델링 연산(2026-12-30).** 사용자는 가이드에서 대상을 기린으로 부르고 두 예제의 재사용 가치가 높은 연산을 엔진과 스킬에 반영하도록 요청했다. [공개 모델링 함수](../guides/presentation/modeling.ko.md#parts)로 부품·반복·단면과 곡면을 선언하고 표시 단계에서는 경계를 연결하고 표면을 샘플링한다. 기린의 형상과 입력은 [한 파일](../../examples/procedural-modeling/castella/design.ts)에 둔다. 예제별 체형·보행·재질은 각 예제에 남긴다. 가이드에는 `npm run live:giraffe`를 쓰고 기존 실행 명령과 저장한 프로젝트의 식별자는 유지한다.

**기린의 성장과 전신 연결(2026-12-30).** 사용자는 기린이 자라면서 얼굴이 성숙하고 목이 상대적으로 가늘어지길 요청했다. [체형과 보행](../guides/tools/live-runtime.ko.md#giraffe)은 원본을 유지한 채 표시 단계에서 합성한다. 한 부위의 이음새를 지적하면 같은 피부로 이어져야 할 다른 부위까지 함께 살핀다. [Everlight 스킬](../../skills/everlight/references/patterns/continuous-skin.md)에 관절의 움직임에 따른 연결 방식과 전신·근접 화면의 비교 기준을 남긴다.

<a id="실시간-공동-제작"></a>

## Everlight Live Runtime

**상위 기술과 활용 사례 결정(2026-12-29).** 사용자는 실행을 유지한 채 CLI를 여러 번 호출해 JSON 변경을 전달하고, 에디터와 실행 중인 게임 모두에서 그 결과를 활용할 상위 기술을 **Everlight Live Runtime**으로 정했다. **Everlight Live Canvas**는 이를 활용해 작업 중인 선언의 결과를 전체 화면으로 보여 준다. 기존 엔진의 함수 합성과 선언형 아키텍처를 최대한 활용한다. 진행 중에는 현재 작업에 이어서 편집하고, 남기려는 결과를 코드로 내보내는 방향을 검토한다.

**개발 제안(2026-12-29).** [기획안](../features/live-authoring/proposal.ko.md), [P0~P5 개발 계획](../features/live-authoring/development.ko.md), [모드별 프롬프트](../features/live-authoring/prompt.ko.md)를 상위 기술 기준으로 개정했다. [런타임 보충 확인](../features/live-authoring/analysis.ko.md#runtime)과 기존 Canvas 근거를 함께 사용한다. JSON-RPC 채택 여부, 지원할 상태·함수 변경과 코드 출력 형식, 구체적인 수치와 시험 범위는 02에서 정할 제안이다.

**02 Max 통합 설계(2026-12-29).** [P0~P5 계약](../features/live-authoring/contract.ko.md)을 정했다. 기존 월드 호스트의 로컬 HTTP와 WebSocket을 재사용하고 CLI가 같은 대상에 JSON을 반복 전달한다. JSON-RPC와 MCP는 후속 연결 선택지로 남겼다. 변경의 의미와 확정은 각 게임·문서가 소유한다. 기존 구조 편집에 순수 함수 교체를 합성하고 현재 상태를 유지한다. 게임 선언과 호출 관계는 JSON·YAML·TypeScript로, 모델과 UI는 각 전달본으로 내보낸다. 플레이 체크포인트는 별도로 취급한다. 이는 03의 구현 기준이며 [02에서 확인한 기존 동작](../features/live-authoring/progress.ko.md#design)과 제품 인수 결과를 구별한다. 다음 작업은 [03 Ultra 통합 구현 한 번](../features/live-authoring/prompt.ko.md#implementation)이다.

**메시지 규격 결정(2026-12-29).** 사용자가 Live Runtime의 공통 메시지 형식으로 JSON-RPC를, 전송 수단으로 HTTP와 WebSocket을 지정했다. 이에 따라 02의 자체 요청 형식을 [JSON-RPC 2.0](../features/live-authoring/contract.ko.md#rpc)으로 변경한다. 게임과 문서의 선언은 `params`에 유지한다. 양쪽 전송에서 [독립 요청 배치](../features/live-authoring/contract.ko.md#batch)를 지원하도록 설계하고 원자적 편집은 한 `live.apply`가 담당한다. 요청과 응답을 잇는 `id`와 중복 실행을 막는 `changeId`를 구분한다. 기존 `live-world` 호환성은 유지하고 MCP 연결은 후속 범위로 둔다.

**전송 어댑터 확장 결정(2026-12-29).** 사용자는 JSON-RPC 2.0을 공통 프로토콜로 유지하고 HTTP, WebSocket, Unix Socket, stdio를 교체할 수 있게 하기로 했다. 독립 CLI·브라우저·로컬 도구가 같은 실행과 열린 작업을 이어 가도록 [네 어댑터](../features/live-authoring/contract.ko.md#adapters)가 세션 소유자와 변경 장부를 공유한다. 새 Live stdio와 기존 MCP는 별도 명령 경로로 유지한다. [전송 전환 16조합](../features/live-authoring/contract.ko.md#transport-tests)을 [P0~P5 계획](../features/live-authoring/development.ko.md#phases)과 [모드별 요청](../features/live-authoring/prompt.ko.md)에 반영했다. [03 통합 구현](../features/live-authoring/prompt.ko.md#implementation)에서 실제 경로를 검증한다.

**03 Ultra 구현 요청(2026-12-29).** 사용자는 새 워크트리에서 기존 엔진의 함수 합성과 선언형 구조를 최대한 활용해 전체 통합 구현을 요청했다. [구현과 검증 기록](../features/live-authoring/implementation.ko.md)에 작업 범위와 미완료 항목을 구분한다.

**실기 검증과 예제 결정(2026-12-29).** 사용자는 같은 워크트리에서 03의 남은 검증과 04 Persistent 측정·개선을 진행하고, 채팅으로 실제 화면을 주기적으로 보길 원했다. 새 에셋으로 모터사이클을 선택했다. [EMBER 조립과 재편집](../guides/tools/live-runtime.ko.md#ember)은 외부 제작자가 기존 함수를 합성해 변경하는 관람 예제다. 측정의 비교 가능성을 위해 02에서 정한 TALUS 입력은 유지했다. 자동 조립·스크린샷과 실제 사람이 개입한 관찰은 따로 판정한다.

**조립 영상 요청(2026-12-29).** 사용자가 EMBER의 전체 조립 과정과 왼쪽 명령 표시를 요청했다. [영상과 촬영용 명령](../features/live-authoring/ember/commands.ko.md)에 18개 부품 그룹 조립, 시트·전조등 조정, 취소·재적용과 내보내기를 담았다. 명령 패널은 영상에서만 보이며 관람용 Live Canvas에는 작품만 표시한다.

### Everlight Live Canvas

**기획 요청(2026-12-29).** 사용자는 선언과 합성으로 구조화한 모델이 만들어지는 과정을 에디터에서 실시간으로 보고, 도중에 직접 피드백을 주어 다음 작업의 방향을 바꾸고 싶다고 했다.

**이름과 범위 결정(2026-12-29).** 사용자는 Live Authoring으로 검토하던 기술을 **Everlight Live Canvas**로 명명했다. 선언이 만들어지고 바뀌는 과정을 여러 도메인에서 보여 주기 위해 기존 엔진의 함수 합성과 선언형 아키텍처를 최대한 활용한다. 모델링은 첫 데모다.

**관람과 대화 결정(2026-12-29).** 사용자는 뷰포트를 전체 화면으로 보기만 한다. 실시간으로 모델이 만들어지는 도중에도 지금처럼 Codex 등 외부 대화에서 피드백한다. 초안에서 제안한 뷰포트 내 입력과 직접 조작은 데모에서 제외한다. 기존 작업을 이어 가는 흐름이므로 새 메시지가 와도 진행 중인 결과가 화면을 덮어도 된다. 메시지마다 앞선 작업을 취소하거나 화면을 고정하지 않는다.

**관람 카메라 변경(2026-12-29).** 카스테라를 보면서 직접 돌려 보고 싶다는 요청에 따라 위 결정에서 시점 조작 제한을 풀었다. [Live Canvas](../features/live-authoring/contract.ko.md#canvas)는 각 창에서 회전·확대·이동과 기본 구도 복귀를 지원한다. 다른 창의 시점, 모델 원본과 편집 이력은 유지한다. 사용자는 조작 없이 계속 관람할 수 있고, 모델 수정은 외부 대화에서 요청한다.

**제안.** [기획안](../features/live-authoring/proposal.ko.md), [단계별 개발 계획](../features/live-authoring/development.ko.md)과 [모드별 프롬프트](../features/live-authoring/prompt.ko.md)에 TALUS 조립과 UI 비교 계기판 검증을 담았다. 구체적인 예제와 P0~P4 구분, 연결 방식과 측정 한도는 검토안이다. [CPU 재현](../features/live-authoring/talus.probe.mts)은 기존 엔진에서 가능한 범위를 보여 준다.

**01 Ultra 분석 요청과 결과(2026-12-29).** 사용자는 최근 main에 병합된 기능과 기존 함수 합성을 활용할 경로를 조사하도록 요청했다. [전체 시스템 분석](../features/live-authoring/analysis.ko.md)에서 모델과 UI의 선언·편집·출력·복원을 재현했다. 파일 변경을 열린 문서로 전달하는 지점과 문서 변경을 편집기와 출력에 함께 반영하는 지점에서 차이를 확인했다. [검증 현황](../features/live-authoring/progress.ko.md)에 미실행 범위를 기록했다. 접속 방식과 공통 계약은 02 설계에서 정한다.

## 절차적 월드 생성과 주행

**첫 경관과 기술 제안 범위(2026-12-28).** 사용자는 TALUS 픽업트럭으로 달리는 예제에 미국의 메마른 땅을 연상시키는 광활한 대지와 산맥을 선호하고 [세 장의 도로 이미지](../features/procedural-world/references.ko.md)를 제공했다. 기존 엔진을 최대한 활용해 후디니급 절차적 월드 생성에 필요한 추가 기술을 분석하도록 요청했다. [Procedural World 01 제안](../features/procedural-world/proposal.ko.md)은 분지와 굽잇길을 중심에 두고 옆길에서 건축을 검증한다. 코스 규모, 파일 문법과 측정 기준은 02에서 검토할 후보로 남긴다.

**절차적 월드의 통합 설계(2026-12-28).** 사용자는 main의 기존 엔진을 최대한 활용해 P0~P4 전체의 핵심 아키텍처와 공통 계약을 02 Max에서 확정하도록 요청했다. [통합 설계](../features/procedural-world/architecture.ko.md)는 v5 모델, Operation·Collection·Execution과 현재 지형·표시 기능을 재사용한다. 타일별 계산에서 달라졌던 배수와 도로 이음을 보존하기 위해 유역·노선에서 먼저 결정한 결과를 타일이 공유한다. 편집할 때 표시·접촉·선택이 같은 판을 가리키도록 한다. [인수 시험](../features/procedural-world/acceptance.ko.md)은 12초 직접 주행부터 굽이 편집과 복원, 에디터와 독립 앱의 양쪽 그래픽 API까지 한 번의 03 구현에서 잇는다. 02는 설계와 독립 계산 검증까지다.

**붉은 고원 03 구현(2026-12-28).** 사용자는 새 워크트리에서 기존 엔진을 최대한 활용해 P0~P4를 구현하고 단위별 커밋과 렌더링 중간 화면을 남기도록 요청했다. 다른 작업과 장치 사용이 겹칠 때는 단독 실행 가능 여부를 확인한 뒤 재개한다. [실행 방법과 검증 범위](../features/procedural-world/execution.ko.md)에 두 호스트와 장치별 확인 상태를 구분한다.

**붉은 고원 후속 작업 시점(2026-12-28).** 사용자는 [03 구현 결과](../features/procedural-world/execution.ko.md)를 현재 상태로 `main`에 병합하고, 그래픽 개선과 절차적 텍스처 추가가 모두 끝난 뒤에 주행 예제의 후속 작업을 진행하기로 했다.

## 인터페이스와 의도

**공간 스캔 예제 선택 통합(2027-01-01).** 사용자는 거대 구조물과 검은 사막도 기존 예제처럼 목록에서 골라 볼 수 있도록 합치기로 했다. [그래픽 갤러리](../../examples/rendering/demos/gallery.ts)의 렌더링 비교와 [에디터 예제](../../packages/editor/src/main.tsx)가 [같은 두 장면](../../examples/rendering/spatial-scan/choices.ts)을 각각 연다. 갤러리에서는 D25와 D26으로 구분하고 기존 독립 실행 경로도 유지한다.

**공간 스캔 구도 확정(2026-12-28).** 사용자가 선택한 두 시안은 01 거대 구조물과 02 검은 사막이다. 하나의 스캔 파동이 건축물의 단차와 모래의 높이를 각각 드러내도록 [별도 실행 예제](../../examples/rendering/spatial-scan/project.tsx)에서 구현한다. 세 구도와 생성 이미지는 [연출안](../features/examples/spatial-fui/scans/plan.ko.md)에 보관한다. 03 기계 표면은 구현 범위에서 제외한다.

**Spatial FUI 예제 범위(2026-12-28).** 사용자 요청에 따라 별도 이야기나 기획안을 만들지 않고 첨부 이미지 1~3의 표면 신호선, 배열, 은박 등고선을 [실행 예제](../../examples/rendering/spatial-fui/project.tsx)로 구현한다. 같은 장면의 세 시점을 원본 크기로 렌더해 [실제 화면](../features/examples/spatial-fui/results.ko.md)을 확인한다.

**계획과 관측의 경계(2026-12-27).** [P4·P5 통합 구현](../features/interface-intent/integrated-03.ko.md#통합-결정)에서 예측과 원본 적용을 분리했다. 같은 시각과 대기열 길이에도 입력이 달라질 수 있어 실행 직전에 앞선 입력과 승인 범위를 대조한다. 위젯에는 현재 허용한 값만 넘기고 배치에는 권한과 관측값을 저장하지 않는다. 관전 전환이 정산 도중이면 이전 응답을 차단하고 확정한 지출을 보존한 채 회수를 마친다.

**통합 결정(2026-12-26).** 두 작업에서 회복과 구매를 확장한 경로가 달라 한쪽을 덮어쓰면 공개 연결과 시험이 누락된다. 두 결과를 한 워크트리에 합치고 [통합 기록](../features/interface-intent/integration.ko.md)에 차이와 검증 결과를 남긴다. 이후 작업은 [전체 설계 확정](../features/interface-intent/prompt.ko.md#02-max-전체-설계-확정)에서 미결 사항을 함께 결정한 뒤 일괄 구현한다. 이전 단계별 인계는 당시 작업 이력이다.

**방향 결정(2026-12-26).** 화면 중심의 UI만으로는 사람·AI·게임 시스템이 상태를 이해하고 의도를 전달하는 과정을 함께 다루기 어렵다. 엔진의 설계 범위를 인터페이스로 넓히고 [Interface & Intent 제안서 원문](../features/interface-intent/proposal.ko.md)을 피처 문서에 보존한다.

**검토 범위.** [기존 엔진과 대조한 의견과 실험](../features/interface-intent/README.md)을 함께 둔다. 원문에 제시된 헌법 추가 문구, API, 구현 순서와 성능 목표는 제안 단계다.

**분석 요청(2026-12-26).** 제안서 보강을 위해 [01 Ultra 분석](../features/interface-intent/analysis.ko.md)에서 표현, 권한, 목표 판정과 실행을 대조하고 원문 B01~B14의 검증 범위를 정리한다. 분석에서 제시한 설계 선택과 인수 조건은 검토 대상이다.

**설계 요청(2026-12-26).** 01 분석을 바탕으로 [02 Max 제안서 보강본](../features/interface-intent/proposal-v2.ko.md)에 Interface의 관측·행동 계약, Intent의 달성 판정, 사람과 AI 사이의 위임 범위를 구체화한다. [상점 재현과 판정 사례](../features/interface-intent/verification.ko.md)를 함께 둔다. 확정 시점의 표현, 판정 방식, 승인 단위와 첫 구현 범위는 검토할 제안이다.

**첫 구현 대상 결정과 계획 요청(2026-12-26).** 회복과 구매를 첫 구현 대상으로 정한다. 보강본을 바탕으로 [단계별 개발 계획](../features/interface-intent/development.ko.md)과 [모드별 프롬프트](../features/interface-intent/prompt.ko.md)에 단계별 완료 조건과 [Persistent 중단 조건](../features/interface-intent/development.ko.md#persistent-완료와-중단)을 명시한다. 두 사례를 P0·P1 한 회차로 묶는 방식과 측정 횟수·개선 한도는 계획에서 제안한 값이다.

**구현 요청(2026-12-26).** 새 워크트리에서 [첫 구현 03 Ultra](../features/interface-intent/prompt.ko.md#첫-구현-03-ultra)를 진행한다. P0·P1의 회복과 구매를 함께 구현하고 13개 완료 조건과 기존 회귀 시험을 검증하며 작업 단위마다 커밋한다.

**기준 측정 요청(2026-12-26).** 기존 워크트리에서 [첫 구현 04A Persistent](../features/interface-intent/prompt.ko.md#첫-구현-04a-persistent)로 회복과 구매의 기준 성능을 측정하고 작업 단위마다 커밋한다. [측정 결과](../features/interface-intent/progress.ko.md#04a-기준-측정-결과)로 [04B 개선 목표와 중단 조건](../features/interface-intent/development.ko.md#첫-구현의-04b-판정-기준)을 확정한다. 제품 최적화는 04B에서 다룬다.

**개선 요청(2026-12-26).** 기존 워크트리에서 [첫 구현 04B Persistent](../features/interface-intent/prompt.ko.md#첫-구현-04b-persistent)를 진행한다. 회복과 구매의 초과 평가를 각각 0건으로 줄이고 04A에서 확정한 시간 상한과 중단 조건을 지킨다. 13개 완료 조건과 기존 회귀 시험을 확인하고 작업 단위마다 커밋한다. [첫 변경안의 측정과 판정](../features/interface-intent/progress.ko.md#04b-개선-결과)을 남긴다.

**교차 검증 요청(2026-12-26).** 기존 워크트리에서 [첫 구현 05 Ultra](../features/interface-intent/prompt.ko.md#첫-구현-05-ultra)로 회복·구매의 13개 완료 조건, 기존 회귀 시험과 04A·04B 원자료를 독립적으로 대조한다. [B01~B14별 검증 범위와 남은 항목](../features/interface-intent/progress.ko.md#원문-시나리오별-검증-범위)을 기록하고 첫 회차 통과 시 [P2 01 Ultra](../features/interface-intent/prompt.ko.md#p2-01-ultra)로 인계한다. 작업 단위마다 커밋한다.

**P2 분석 요청(2026-12-26).** 기존 워크트리에서 [P2 01 Ultra](../features/interface-intent/prompt.ko.md#p2-01-ultra)로 HUD·CLI·로컬 MCP의 관측·행동 범위와 권한 경계를 분석한다. [P2-A~D별 현재 구현과 누락 항목](../features/interface-intent/p2-analysis.ko.md)을 정리하고 작업 단위마다 커밋한다.

**P2 설계 요청(2026-12-26).** 기존 워크트리에서 [P2 02 Max](../features/interface-intent/prompt.ko.md#p2-02-max)로 매체별 계산과 공개 관측 공유를 비교하고 권한 변경 시 무효화와 원래 주문의 인계 계약을 확정한다. HUD·CLI·로컬 MCP의 기대 출력과 P2-A~D 완료 조건을 구체화하고 작업 단위마다 커밋한다. [공개 관측과 주문 인계 계약](../features/interface-intent/p2-contract.ko.md)은 이 요청에 따른 03 구현 기준이다.

**P2 구현 요청(2026-12-26).** 기존 워크트리에서 [P2 03 Ultra](../features/interface-intent/prompt.ko.md#p2-03-ultra)로 HUD·CLI·로컬 MCP의 공개 관측 공유와 원래 주문 인계, 권한 변경 시 무효화, 입력과 접근성을 구현한다. P2-A~D와 기존 회귀 시험을 검증하고 [04A의 반복 조회 입력](../features/interface-intent/development.ko.md#p2-반복-조회-입력)과 공개 값 구성 횟수를 남긴다. 작업 단위마다 커밋한다.

**P2 기준 측정 요청(2026-12-26).** 기존 워크트리에서 [P2 04A Persistent](../features/interface-intent/prompt.ko.md#p2-04a-persistent)로 HUD·CLI·로컬 MCP의 [반복 조회](../features/interface-intent/development.ko.md#p2-반복-조회-입력)를 한 세트 측정한다. 공개 값 구성 초과 횟수와 p95를 검증하고 04B의 개선 목표와 중단 조건을 확정한다. 작업 단위마다 커밋한다.

**P2 개선 판정 요청(2026-12-26).** 기존 워크트리에서 [P2 04B Persistent](../features/interface-intent/prompt.ko.md#p2-04b-persistent)로 [04A 원자료](../features/interface-intent/progress.ko.md#p2-04a-기준-측정-결과), P2-A~D와 기존 회귀 시험을 재검증한다. K=0과 성능 상한이 유지되면 변경안 0개로 종료하고 [P2 05 Ultra](../features/interface-intent/prompt.ko.md#p2-05-ultra)로 인계한다. 작업 단위마다 커밋한다.

**P2 교차 검증 요청(2026-12-26).** 기존 워크트리에서 [P2 05 Ultra](../features/interface-intent/prompt.ko.md#p2-05-ultra)로 HUD·CLI·로컬 MCP의 P2-A~D, 기존 회귀 시험과 04A·04B의 성능 판정을 독립적으로 대조한다. [교차 검증](../features/interface-intent/progress.ko.md#p2-05-교차-검증-결과)이 통과하면 P2를 완료하고 [P3 01 Ultra](../features/interface-intent/prompt.ko.md#p3-01-ultra)로 인계한다. 작업 단위마다 커밋한다.

**P3 분석 요청(2026-12-26).** 기존 워크트리에서 [P3 01 Ultra](../features/interface-intent/prompt.ko.md#p3-01-ultra)로 공동 편집과 위임의 현행 경로를 분석한다. 계획 수정·취소·재접속 전후의 승인과 예약·사용액을 추적하고 두 계획의 예산 경합과 복구 공백을 재현한다. [P3-A~D별 현재 구현과 누락 항목](../features/interface-intent/p3-analysis.ko.md)을 정리하고 작업 단위마다 커밋한다.

**P3 설계 요청(2026-12-26).** 기존 워크트리에서 [P3 02 Max](../features/interface-intent/prompt.ko.md#p3-02-max)로 고정 계획 승인과 범위 위임을 비교하고 승인에 묶을 판본과 재계획 허용 범위를 확정한다. 두 계획의 예산 경합과 취소·변경·복원 시 확정 순서, 예약 해제와 늦은 결과의 귀속을 구체화하고 작업 단위마다 커밋한다. [공동 편집과 위임 계약](../features/interface-intent/p3-contract.ko.md)은 이 요청에 따른 03 구현 기준이다.

**P3 구현 요청(2026-12-26).** 기존 워크트리에서 [P3 03 Ultra](../features/interface-intent/prompt.ko.md#p3-03-ultra)로 편집기의 계획 검토와 수정, 호스트의 승인·위임·공동 예산, 저장과 복구를 구현한다. 작업 단위마다 커밋하고 [P3-A~D와 회귀 결과](../features/interface-intent/progress.ko.md#p3-03-구현-결과), 패널 이동 8회와 수량 수정 1회의 계획 재생성 횟수를 04A에 남긴다.

**진행 방식 변경(2026-12-26).** 페이즈마다 모드를 다시 나누면서 구현이 끊겼다. [Interface & Intent 개발 계획](../features/interface-intent/development.ko.md#어디서-시작할까)에서 구현을 시작하면 남은 모든 페이즈를 [03 Ultra 한 번](../features/interface-intent/prompt.ko.md#03-ultra-통합-구현)으로 구현·통합한다. 페이즈는 시험과 재개 지점으로 유지한다. P3 구현 이후에는 P4와 P5를 이어서 구현한다. 전체 통합 후 [04 Persistent](../features/interface-intent/prompt.ko.md#04-persistent-최적화와-개선)에서 기준 측정과 필요한 최적화·개선을 함께 진행하고 [05 Ultra](../features/interface-intent/prompt.ko.md#05-ultra-최종-검증)에서 최종 검증한다. 앞서 기록한 페이즈별 요청과 측정 결과는 당시 이력으로 보존한다.

### 연결별 공개 범위와 도구 검증 이력

**구현 요청(2026-12-26).** 새 워크트리에서 [첫 구현 03 Ultra](../features/interface-intent/bound-prompt.ko.md#첫-구현-03-ultra)를 진행한다. P0·P1의 회복과 구매를 함께 구현하고 13개 완료 조건과 기존 회귀 시험을 검증한다. [구현 기록](../features/interface-intent/bound-progress.ko.md)에 기준 판본과 재현 절차를 남긴다.

**첫 회차 검증 요청(2026-12-26).** 03과 같은 워크트리에서 04A 기준 측정, 04B 개선, [05 Ultra 교차 검증](../features/interface-intent/bound-progress.ko.md#첫-구현-05-교차-검증)을 차례로 진행한다. 05에서 원문 시나리오별 확인 범위를 기록하고 P2의 분석에 넘긴다.

**표현과 도구 분석 요청(2026-12-26).** 첫 회차 05를 마친 워크트리에서 [P2 01 Ultra](../features/interface-intent/bound-p2-analysis.ko.md)를 이어간다. 기존 HUD·CLI·로컬 MCP의 실제 조회, 권한 검사와 입력 전달 차이를 기록한다. 매체 간 공유 방식은 다음 설계 단계의 검토 대상이다.

**표현과 도구 설계 요청(2026-12-26).** P2 01과 같은 워크트리에서 [P2 02 Max](../features/interface-intent/p2-design.ko.md)를 진행한다. 같은 반례로 두 방식을 대조한 결과, 03의 설계안은 주체·정책·확정본별 공개 값을 공유하고 주문 조회와 정산을 분리한다. [기대 출력과 검산](../features/interface-intent/bound-p2-contract.ko.md)에 제시한 명령·도구와 로컬 연결은 구현 전 설계다.

**표현과 도구 구현 요청(2026-12-26).** P2 02와 같은 워크트리에서 [P2 03 Ultra](../features/interface-intent/p2-implementation.ko.md)를 진행한다. 기존 상점과 정찰병에 HUD·CLI·로컬 MCP를 연결하고 주체 전환과 입력·알림 재전달, 공개 도구만 사용한 탐색을 확인한다. [03 실행 기록](../features/interface-intent/bound-progress.ko.md#p2-03-ultra-표현과-도구-구현)에 04A용 반복 입력과 검증 범위를 남긴다.

**표현과 도구 기준 측정 요청(2026-12-26).** P2 03과 같은 워크트리에서 [P2 04A Persistent](../features/interface-intent/bound-prompt.ko.md#p2-04a-persistent)를 진행한다. 제품을 유지하고 실제 HUD·CLI·로컬 MCP의 반복 조회를 한 세트 측정한다. [기준 측정 기록](../features/interface-intent/bound-progress.ko.md#p2-04a-persistent-기준-측정)에 초과 구성 합계와 시간 상한, 04B의 완료·중단 조건을 남긴다.

**표현과 도구 개선 검증 요청(2026-12-26).** P2 04A와 같은 워크트리에서 [P2 04B Persistent](../features/interface-intent/bound-prompt.ko.md#p2-04b-persistent)를 진행한다. 저장한 기준 자료와 실제 동작을 대조해 제품 변경이 필요한지 판정하고, [검증 기록](../features/interface-intent/bound-progress.ko.md#p2-04b-persistent-개선-판정)에 채택 근거와 05에서 확인할 범위를 남긴다.

**표현과 도구 교차 검증 요청(2026-12-26).** P2 04B와 같은 워크트리에서 [P2 05 Ultra](../features/interface-intent/bound-progress.ko.md#p2-05-ultra-교차-검증)를 진행한다. 구매와 회복을 세 경로에서 대조하고 새 참가자의 실제 도구 사용, 첫 회차 회귀와 04A 원자료를 검증해 [P3 01 Ultra](../features/interface-intent/bound-prompt.ko.md#p3-01-ultra)에 넘긴다.

**공동 편집과 위임 분석 요청(2026-12-26).** P2 05를 마친 같은 워크트리에서 [P3 01 Ultra](../features/interface-intent/bound-p3-analysis.ko.md)를 진행한다. 기존 검토와 1회 승인, 편집, 공동 예산, 취소와 저장형 방의 복구 한계를 재현해 [실행 기록](../features/interface-intent/bound-progress.ko.md#p3-01-ultra-공동-편집과-위임-분석)에 남긴다. 위임의 범위와 확정 순서는 다음 설계 단계에서 비교한다.

### 후속 인터페이스 피처

**후속 작업 결정(2026-12-26).** [Semantic & Spatial Interface Architecture v2 제안서 원문](../features/semantic-spatial-interface/proposal.ko.md)을 Interface & Intent의 후속 피처로 보존한다. 기존 회복·구매 계획은 유지한다. 후속 제안의 P0~P3 로드맵, 헌법 추가 문구, API와 성능 목표는 검토 단계다.

**후속 제안서 보강 요청(2026-12-26).** 원문을 유지하고 [별도 보강본](../features/semantic-spatial-interface/proposal-revised.ko.md)에 리뷰 결과와 두 피처의 책임, 회복·구매 시험을 이어받는 순서를 정리한다. [리뷰 사례 재현](../features/semantic-spatial-interface/verification.ko.md)에 현행 동작과 검증 방법을 남긴다. 보강본의 입력 처리 규칙, 단계별 완료 조건과 측정 한도는 검토할 제안이다.

**후속 개발 계획과 프롬프트 요청(2026-12-26).** 보강본을 바탕으로 [Semantic & Spatial Interface 단계별 개발 계획](../features/semantic-spatial-interface/development.ko.md)과 [모드별 프롬프트](../features/semantic-spatial-interface/prompt.ko.md)를 작성한다. [Interface & Intent와의 선후 관계](../features/semantic-spatial-interface/development.ko.md#두-피처의-선후-관계)에 두 피처가 공유할 검증 결과와 병행할 수 있는 작업을 명시한다. 후속 회차별 진입 시점과 실험 한도는 검토안이다.

**v3 범위 결정(2026-12-27).** 기존 v2 자료를 보존하고 [Semantic & Spatial Interface v3](../features/semantic-spatial-interface/v3/proposal.ko.md)를 별도 버전 폴더에 둔다. Widget과 UI Authoring을 핵심 기술로 삼는다. 미완성인 제작·편집 기능을 우선하고 기존 엔진을 최대한 활용해 에디터 위젯, 게임 UI, 월드 공간 UI를 같은 선언과 함수 합성으로 제작하고 재사용한다. 기본 제작 흐름은 Intent에 의존하지 않는다.

**파운데이션 범위 결정(2026-12-27).** 엔진은 개발자가 자기 파운데이션을 만들 수 있는 기반을 공개한다. Everlight도 같은 기반으로 엔진의 정체성을 보여 주고 바로 사용할 수 있는 [기본 파운데이션](../features/semantic-spatial-interface/v3/proposal.ko.md#두-가지를-함께-만든다)을 제공한다. UI 선언·레이아웃·스타일의 구분과 React·CSS는 기존 제작 방식의 제약과 웹 생태계의 활용 가능성을 설명한 예시다. 이를 고정된 설계 요구로 해석했던 기록을 바로잡는다.

**파운데이션의 의미 확인(2026-12-27).** 사용자가 Vercel과 OpenAI를 예로 들어 파운데이션의 수준을 짚었다. [v3의 디자인 시스템](../features/semantic-spatial-interface/v3/foundations.ko.md)은 여러 제품에서 공유할 시각 언어, 조작 규칙과 공통 컴포넌트를 다룬다. 앞선 주행 기록 예제는 작업 도구 합성 사례로 분류한다. 구체적인 디자인과 기술 선택은 검토안이다.

**v3 분석 범위(2026-12-27).** 사용자는 Everlight와 외부 팀이 각자의 파운데이션과 제작 환경을 만들 때 필요한 원자적 역량과 합성 연산을 주요 UI 프레임워크의 접근법과 함께 분석하도록 했다. [01 Ultra 분석](../features/semantic-spatial-interface/v3/analysis.ko.md)에서 헌법에 따라 기존 공개 기능, 내부 구현과 새로 필요한 계약을 구분했다. 비교한 프레임워크의 채택과 구체적인 API는 결정하지 않았다.

**v3 통합 설계 요청(2026-12-27).** 사용자는 01 분석에 근거해 두 팀이 동등하게 사용할 원자적 역량과 합성 연산, 편집 가능한 선언과 실행 코드의 경계를 정하고 헌법에 따라 v3 전체를 한 번에 설계하도록 했다.

**02의 설계 선택.** [통합 설계](../features/semantic-spatial-interface/v3/contract.ko.md)는 기존 코어 위에 UI 도메인의 19개 책임과 아홉 합성 연산을 배정한다. 함수 교체가 저장에서 사라지는 문제를 막기 위해 원본 판본과 순서 있는 변경을 보존한다. 실행 구현은 기호와 판본으로 대조하고 권한은 호스트에서 다시 검사한다. [두 팀의 제작·편집·이식](../features/semantic-spatial-interface/v3/acceptance.ko.md#두-산출물의-검증)과 [기존 웹 자산 재사용](../features/semantic-spatial-interface/v3/proposal.ko.md#웹-생태계를-활용하는-예)을 각각 검증한다. API·파일 형식과 [P0~P3 인수 조건·측정 한도](../features/semantic-spatial-interface/v3/development.ko.md)는 구현 기준이다. 제품 검증은 03부터 진행한다.

**v3 구현 결정(2026-12-27).** 사용자는 새 워크트리에서 03 Ultra 한 번으로 P0~P3을 통합하고 작업 단위로 커밋하도록 했다. [구현과 검증 결과](../features/semantic-spatial-interface/v3/progress.ko.md)에 기본판과 별도 파운데이션의 제작 도구, W01~W13과 회귀, 04에 사용할 계측 입력과 미확인 범위를 함께 남긴다. 03 계측 표본과 04의 정식 성능 판정을 분리한다.

**기존 에디터 사용 결정(2026-12-27).** 사용자는 요청하지 않은 별도 페이지를 만들지 않도록 했다. v3 제작 기능은 기존 에디터의 캔버스 객체에 연결한다. 검증용으로 추가한 독립 페이지와 실행 명령을 제거한다. 별도 테스트 호스트에서 확인한 결과는 기본 에디터에서 확인한 결과와 구분한다.

**UI 명칭 결정(2026-12-27).** 에디터, 화면과 월드에서 같은 선언과 합성을 쓰므로 사용자는 캔버스 도구 이름에서 게임이라는 한정을 빼도록 했다. 도구 이름과 안내는 **UI**로 통일한다. 저장된 배치의 `ui` 식별자와 기존 패키지의 import 경로는 유지한다.

**인스펙터 제작 결정(2026-12-27).** 사용자는 Everlight Foundation을 기존 에디터의 구조물 인스펙터에 먼저 적용하도록 했다. 첫 구현은 기본판과 사용자판의 공개 선언을 기존 패널 제작기에 연결했다. 별도 페이지를 만들지 않는다. 필수 문구만 남기고 한 버튼에는 아이콘과 글자 중 하나만 표시하며 입력과 버튼을 정렬한다.

**인스펙터 제작 경로 변경(2026-12-27).** 사용자는 AI에 패널 제작을 맡기므로 인스펙터 제작 화면이 필요 없다고 했다. AI는 [공개 API](../../packages/editor/PANELS.ko.md#구조물-인스펙터-확장)로 기본판에서 파생한 선언을 프로젝트에 등록한다. 에디터에서는 완성된 인스펙터를 기존 캔버스에 추가하고 사용한다. 당시에는 다른 패널의 제작 기능을 유지했다.

**일반 패널 제작 경로 변경(2026-12-27).** 사용자는 일반 패널도 AI가 제작하도록 요청했다. AI는 [공개 API](../../packages/editor/PANELS.ko.md#일반-패널-선언과-공유)로 패널을 선언·합성하고 프로젝트에 등록하거나 공유 파일로 전달한다. 에디터에서 새 패널을 만들거나 정의를 편집하는 화면과 제작 초안을 제거했다. 사용자는 완성된 판본을 기존 캔버스에 추가하고 대상과 설정을 조정한다. 기존 배치의 저장·복원과 공유 파일의 가져오기·내보내기는 유지한다.

**기본 패널 26종의 제작 경로 통합 요청(2026-12-27).** 사용자는 인스펙터에 이어 에디터의 나머지 패널도 Everlight Foundation으로 전환하고, AI가 [같은 공개 API](../../packages/editor/PANELS.ko.md#기본-패널에서-파생하기)로 제작하도록 요청했다. 기본판과 프로젝트 파생판은 모두 기존 캔버스 오브젝트로 사용한다. AI는 공개된 영역과 컨트롤을 조합한다. 렌더링, 편집 확정, 승인과 실행 권한은 기존 호스트가 관리한다. 별도 페이지나 패널 제작 화면은 두지 않는다.

**독립 패널 제작 기준 확인(2026-12-27).** 사용자는 AI가 내장 패널에 의존하지 않고 새 패널을 만드는 데 필요한 원자적 역량과 합성 연산을 분석하도록 했다. [26종 대조](../features/semantic-spatial-interface/v3/panel-inventory.ko.md)에서 파생판 등록과 독립 제작을 구분했다. [01 Ultra 분석](../features/semantic-spatial-interface/v3/panel-analysis.ko.md)은 엔진의 공개 데이터·명령, 에디터가 소유하는 실행 권한·수명, Foundation의 표현·상호작용을 나눠 다룬다. 전면 전환과 새 API 규격은 확정하지 않았다.

**공개 API로 새 패널을 제작하는 기준 확정(2026-12-27).** 사용자는 기존 패널에 의존하지 않는 AI 제작 경로와 엔진·에디터·Foundation의 책임을 정하고 세 가지 신규 도구로 검증하도록 요청했다. [02 Max 통합 설계](../features/semantic-spatial-interface/v3/panel-contract.ko.md)는 엔진의 v3 도구 선언과 효과 요청을 재사용하고, 에디터에 내장 등록 목록을 불러오지 않는 제작 진입점과 권한을 검사하는 실행 연결을 둔다. Everlight와 사용자 Foundation은 같은 관측·출력으로 각자 표현을 구성한다. 선택 엔티티의 입력과 변화, 구조물과 환경 편집·초점, 독립 플레이 사본 비교를 기존 캔버스에서 검증한다. 기존 26종의 파생 성공은 독립 제작의 합격 근거에서 제외한다. 이 결정은 구현에 앞선 설계다.

**독립 패널 통합 결정(2026-12-28).** 성능 개선은 뒤로 미룬다. 빈 캔버스와 기존 배치의 저장·복원 호환성을 유지하고 학습 도구의 실행 권한을 Foundation의 표현 계약과 분리한다. 신규 패널 6종과 [기존 회귀 검증](../features/semantic-spatial-interface/v3/panel-results.ko.md#메인-통합-검증)을 통과한 제품을 메인에 병합하면서 로컬 편집은 미커밋 상태로 보존한다.

## Graphics v3 대규모 월드와 원경

**D22 화산섬 시연(2026-12-29).** VAST WILDERNESS의 배치와 최적화 지식을 다른 장면에 적용할 수 있는지 확인하기 위해, 새 에이전트가 영어 가이드 검색에서 시작해 [BASALT REACH](../../examples/rendering/basalt/verification.ko.md)를 별도 번호로 제작했다. 기존 D21과 북마크는 유지하고 갤러리와 에디터가 같은 레벨을 연다.

**D21 04 Persistent 요청(2026-12-28).** 기존 그래픽스 v3 워크트리에서 [초지의 잔여 문제](../features/graphics/v3/wilderness-persistent.ko.md)를 개선한다. 식생 밀도와 원본 해상도를 유지하고 4K에서도 안정적인 60 FPS를 목표로 한다. 수목 윤곽의 떨림과 걸을 때 풀이 눕는 듯한 변화를 분리해 조사하고 근접 잎의 입체감과 풀잎 표면의 질감을 보강한다. 작업 단위마다 커밋한다.

**식생 데모 교체 결정(2026-12-28).** 사용자는 Valley A·B와 D09 초지를 공개 데모에서 빼고, 제공한 초원 사진을 기준으로 [VAST WILDERNESS](../features/graphics/v3/wilderness.ko.md)를 만들도록 요청했다. 발밑에서 지평선까지 풀과 나무의 밀도를 유지한 채 하나의 월드에서 초원, 야생초 군락, 숲 가장자리와 숲 안, 구릉과 전망대를 자유롭게 이동한다. 원본 FHD·4K에서 실제 성능과 한계를 측정한다. 삭제한 장면의 이전 검증 기록과 새 레벨의 측정값은 구분한다.

**03 통합 구현 요청(2026-12-28).** main을 기준으로 새 워크트리를 만들고 7개 핵심과 83개 기술을 원본 FHD·4K에서 합성한다. 독립 작업은 병렬로 진행하고 단위별 커밋을 남긴다.

**02 통합 설계 요청(2026-12-28).** 사용자는 [일곱 핵심 기술](../features/graphics/v3/architecture.ko.md#seven)과 [추가 자료 83개](../features/graphics/v3/techniques.ko.md)의 구현 방향과 인터페이스를 기존 함수 합성과 선언형 아키텍처를 최대한 활용해 구체적으로 설계하도록 요청했다. FHD·4K 원본 해상도에서 광활한 월드와 대규모 메시 인스턴스의 디테일을 보존한다. [공개 함수와 실행 자료](../features/graphics/v3/interfaces.ko.md), [측정 환경·규모·오차·예산](../features/graphics/v3/acceptance.ko.md)은 02에서 정한 설계 기준이며 구현과 실기 달성 여부는 별도로 검증한다.

**01 분석 요청(2026-12-28).** 사용자는 [일곱 핵심 기술과 추가 자료 83개 전부](../features/graphics/v3/analysis.ko.md#catalogue)를 공용 엔진의 기존 함수 합성과 선언형 아키텍처에 도입할 방법을 분석하고 문서로 남기도록 요청했다. 광활한 월드와 대규모 메시 인스턴스의 디테일을 원본 FHD·4K에서 유지한다. [기존 엔진의 재현 결과](../features/graphics/v3/analysis-verification.ko.md)와 [02에서 결정할 설계 쟁점](../features/graphics/v3/analysis.ko.md#decisions)을 구분한다.

**제안서 작성 결정(2026-12-28).** 사용자는 광활한 월드에서 매우 많은 메시 인스턴스와 다양한 지형·식생·건축물이 원경까지 보이도록 [Graphics v3 제안서](../features/graphics/v3/proposal.ko.md)를 요청했다. 기존 함수 합성과 선언형 아키텍처를 최대한 활용해 HLOD, 가상화 복셀 지오메트리, 깊이 임포스터 통합, 지형 클립맵, 확률적 렌더링, 서브픽셀 점유율 보존, 통계적 재질 표현을 모두 다룬다. FHD와 4K 원본 해상도를 유지한다. [추가 자료와 우선순위](../features/graphics/v3/technology-map.ko.md)를 함께 첨부하고 반영한다. 구현은 이번 범위에서 제외한다.

**제안.** [규모와 판정 기준](../features/graphics/v3/evaluation.ko.md)은 검토할 후보로 둔다. 원본 배치 수, 시야 안에 포함된 수, 한 프레임에서 직접 보이는 메시 수와 집합으로 표현한 면적을 구분한다. 수치와 신규 API는 미확정이다.

## Graphics v2 공용 렌더링 실행

**03 병합 결정(2026-12-28).** 현재 구현과 실기 자료를 커밋해 main에 병합한다. [남은 작업](../features/graphics/v2/execution-implementation.ko.md#handoff)에 D01 색차와 WebGL 2 계측 문제를 기록한다. 갤러리 두 번째·세 번째 줄에서 일부 예제의 목적이 잘 드러나지 않는다는 피드백은 후속 데모 개선에 반영한다.

**03 구현 순서 결정(2026-12-27).** 데모 병합 직후의 main에서 새 워크트리를 만들어 전체 구현과 통합을 먼저 진행한다. 그 뒤 D01과 D20을 원본 해상도에서 대조한다. 더 깊은 최적화는 04 Persistent에서 이어간다.

**결정(2026-12-27).** 데모 전반에서 확인한 [렌더링 문제 열 가지와 공용 기술 일곱 가지](../features/graphics/v2/execution-proposal.ko.md)를 이번 Graphics v2의 전체 구현 범위에 포함한다. 기존 함수 합성과 선언형 아키텍처를 활용하고 그래픽 품질을 유지한다. FHD(1920×1080)와 4K UHD(3840×2160)를 기본 실시간 대상으로 삼는다. 내부 해상도를 낮추는 방법은 성능 개선 수단에서 제외한다. 이번 요청은 제안서 작성까지다.

**후속 결정(2026-12-27).** [01 Ultra 전체 시스템 분석](../features/graphics/v2/execution-analysis.ko.md)에서 열 가지 문제와 일곱 기술 전부를 기존 선언·함수 합성에 연결하고 원본 해상도에서의 제약을 분석한다. 구현과 실기 개선은 별도 단계로 유지한다.

**통합 설계 결정(2026-12-27).** [02 Max](../features/graphics/v2/execution-contract.ko.md)에서 열 가지 문제와 일곱 공용 기술을 함께 설계하고 기존 함수 합성과 선언형 아키텍처를 활용해 [구현 방향과 인터페이스](../features/graphics/v2/execution-api.ko.md)를 구체화한다. 두 해상도에서 원본 격자와 그래픽 품질을 유지한다. 이번 작업은 설계와 문서 검증까지 진행한다.

**적용 범위.** 이전 Graphics v1의 비교 결과와 Graphics v2 자동차 공동 설계는 보존한다. 공용 실행의 [장치·화질·비용·중단 기준](../features/graphics/v2/execution-acceptance.ko.md)에 있는 시험 편성과 수치는 02의 설계 기준이다. 이후 구현과 실측에서 달성 여부를 판정한다.

## Graphics v1

**데모 병합 결정(2026-12-27).** `feat/graphics-v1-demos`의 D01~D20, 가상화 지오메트리와 계측 작업을 `main`에 병합한다. [데모 제작과 평가 기록](../features/graphics/v1/demos/showcase.ko.md)을 함께 보존한다.

**가상화 지오메트리 통합 결정(2026-12-27).** Studio는 레거시다. 그 안의 구현이나 별도 실험을 현행 엔진의 지원 범위에 포함하지 않는다. 먼저 공용 렌더러에 통합하고 실제 데모의 고밀도 에셋에 사용한다. [D01 적용 범위와 실측](../features/graphics/v1/demos/virtual-geometry.ko.md)에 CPU가 결정하는 부분과 GPU가 실행하는 부분, 남은 한계를 구분한다.

**가상화 지오메트리 GPU 실행 결정(2026-12-27).** GPU 계층 순회, 페이지 피드백, 전용 래스터라이저를 공용 엔진에 구현하고 D01에서 실제 성능을 비교한다. [구현 범위와 실측](../features/graphics/v1/demos/gpu-geometry.ko.md)에 기존 CPU 선택, GPU 선택, 하이브리드 경로를 구분한다.

**실시간 데모 프로파일링 결정(2026-12-27).** 프레임 저하를 장면 안에서 확인할 수 있게 한다. 기본 화면은 글자 없이 유지하고 맥박 아이콘이나 `G`로만 여는 프로파일 패널에서 프레임 간격, CPU·GPU와 대기 시간, 패스 비용을 구분한다. [측정 조건과 전후 비교](../features/graphics/v1/demos/profiling.ko.md)를 함께 보관한다.

**데모 조작 결정(2026-12-27).** 실시간 데모는 화면 전체를 사용한다. 장면 전환은 화면 위의 이미지와 아이콘 HUD에 모으고 설명문과 수치 패널은 표시하지 않는다. 플레이어가 장면 안에서 움직이며 직접 체험할 수 있게 한다. [탐색과 장면 전환](../features/graphics/v1/demos/showcase.ko.md#탐색과-장면-전환)에 조작법과 장면별 범위를 기록한다.

**데모 제작과 화면 품질 결정(2026-12-27).** 통합한 `main`에서 새 브랜치와 워크트리를 만들어 D06을 포함한 기존 계획의 20개 장면을 제작한다. 그래픽 데모는 포토리얼리즘을 목표로 외부 자료를 수집하고 지형·재질·셰이더를 실제 화면으로 평가한다. 운반 동작 등 그래픽과 직접 관계없는 기능 시험을 구분한다. [장면별 구현과 평가](../features/graphics/v1/demos/showcase.ko.md)에 근거와 한계를 남긴다.

**통합과 데모 순서 결정(2026-12-27).** 먼저 Graphics v1을 `main`에 병합한다. 다음 작업에서는 통합된 `main`에서 새 브랜치를 만들고 지금까지 구현한 피처로 기존에 계획한 데모를 제작한다. 실제로 플레이하고 평가한 결과에 따라 다음 개선 대상을 정한다.

**결정(2026-12-27).** [04 Persistent 재개](../features/graphics/v1/recovery.ko.md)는 05가 확인한 1~4순위의 미완료 항목을 다룬다. 기존 워크트리에서 WebGL 2 계측과 시간축 복원 품질을 먼저 개선하고 실제 GPU 비용과 화면을 검증한다. 작업 단위마다 커밋한다.

**결정(2026-12-27).** [05 Ultra 독립 검증](../features/graphics/v1/final.ko.md)은 기존 `graphics-v1-03`에서 진행한다. 통합 결과와 실패 예를 검증하고 보관한 04 입력·원자료로 합격선을 다시 계산한다. 미완료와 재개 조건을 정리하고 작업 단위마다 커밋한다.

**결정(2026-12-27).** [04 Persistent 실기 평가](../features/graphics/v1/measurement.ko.md)는 기존 `graphics-v1-03` 워크트리를 이어서 쓴다. 1~4순위의 실제 GPU 시간과 화면을 같은 입력으로 측정하고, 채택 기준을 지키며 개선한다. 작업 단위마다 커밋한다.

**결정(2026-12-26).** [Graphics v1의 03 Ultra](../features/graphics/v1/implementation.ko.md)에서 통합 표면·HDR, 근경 지형과 재질, 시간축과 해상도, 대기·구름·조명·그림자를 함께 구현하고 통합한다. 기존 선언과 함수 합성을 최대한 재사용한다. 별도 워크트리에서 서로 독립적인 작업을 병렬로 진행하고 작업 단위마다 커밋한다. 5~7순위인 캐릭터·애니메이션, 환경 상호작용, 대규모 월드·가상화는 제안서를 바탕으로 다른 세션에서 진행한다. 데모 제작은 기술 구현 뒤에 둔다.

## 지속 평가 벤치마크

**결정(2026-12-26).** 엔진을 지속적으로 평가하기 위해 [벤치마크 제안서 원문](../features/benchmark/proposal.ko.md)을 보존하고 기존 평가 도구를 최대한 활용한 [설계안](../features/benchmark/design.ko.md)과 [단계별 개발 계획](../features/benchmark/development.ko.md)을 작성한다.

**개발 프롬프트(2026-12-26).** 변경된 [개발 모드 선택 기준](../../rules/development-mode/README.md)을 적용해 [벤치마크 개발 프롬프트](../features/benchmark/prompt.ko.md)를 단계별로 나눈다.

**제안.** [Spellimals의 규칙 변경](../features/benchmark/spellimals.ko.md)을 첫 실험으로 삼는다. 과제, 지표의 판정 방식, 비용 한도와 시행 주기는 검토 대상이다.

## Networking과 전용 서버

**설계 요청(2026-12-26).** 기존 Network, 멀티 월드 런타임, Execution을 분석해 [Networking, World Hosting & Dedicated Server 아키텍처 제안서](../features/world-hosting/proposal.ko.md)를 먼저 작성한다. [기존 동작과 재현 절차](../features/world-hosting/verification.ko.md)를 함께 기록한다. 방의 소유권, 입력 처리 방식, 저장과 배포 구조는 검토할 제안이다.

**개발 계획과 프롬프트 요청(2026-12-26).** 설계 제안서를 바탕으로 [단계별 개발 계획](../features/world-hosting/development.ko.md)과 [개발 모드 선택 기준](../../rules/development-mode/README.md)에 맞춘 [단계별 프롬프트](../features/world-hosting/prompt.ko.md)를 작성한다. H0~H6 구분과 완료 시험은 검토안이다.

## 멀티 월드 시뮬레이션과 강화학습

**범용 월드 멀티코어 실행 제안 요청(2026-12-29).** 사용자는 마을 100개가 진행되는 예제를 확인한 뒤 기존 워커 풀을 최대한 활용해 범용 `WorldRuntime`의 월드들을 여러 코어에서 실행하는 방안을 요청했다. [기술 제안서](../features/multi-world-runtime/multicore-proposal.ko.md)에 기존 풀의 재사용 범위와 [Node 비교 실험](../features/multi-world-runtime/multicore.probe.mjs)을 기록했다. 비동기 API, 배치 정책과 성능 목표는 검토안이다.

**설계 요청(2026-12-26).** 공동 행동, 종료 시 채점, 저장과 병렬 실행을 검토한 결과를 [기존 제안서](../features/multi-world-runtime/multi-world-reinforcement-learning.md)에 반영하고 [P0~P5 개발 계획](../features/multi-world-runtime/simulation-development.ko.md)을 작성한다.

**개발 프롬프트(2026-12-26).** [개발 모드 선택 기준](../../rules/development-mode/README.md)에 따라 [P0~P5 각 단계의 프롬프트](../features/multi-world-runtime/simulation-prompt.ko.md)를 분석·설계·구현·실험·교차 검증으로 나누고 다음 작업에 넘길 근거를 명시한다.

**연동 방식 결정(2026-12-26).** [Unity ML-Agents 검토](../features/multi-world-runtime/multi-world-reinforcement-learning.md#ml-agents)를 제안서·개발 계획·개발 프롬프트에 반영한다. 첫 실험부터 실제 학습에 사용할 통신 경로를 검증하기 위해 Everlight와 Python은 [gRPC로 연결한다](../features/multi-world-runtime/multi-world-reinforcement-learning.md#grpc). 기존 표준 입출력 파이프 선행안은 폐기한다. 서버와 클라이언트의 역할, 메시지 형식과 학습기 선택은 설계 제안이다.

**강화학습 에디터 구성 결정(2026-12-27).** 일반 월드 도구 옆에 필요한 기능만 배치하고 여러 실행을 비교할 수 있도록 강화학습 기능을 각각 캔버스 오브젝트로 제공한다. 전용 페이지 개념을 없애고 기존 화면 구성은 기본 레이아웃 템플릿으로 제공한다. 펼친 뒤에는 각 오브젝트와 연결을 독립적으로 편집할 수 있어야 한다. [캔버스 오브젝트 설계 제안](../features/reinforcement-learning-editor/v2/proposal.ko.md)의 도구 수, 연결 형식과 배치는 검토안이다.

**탭과 레이아웃 분리 결정(2026-12-27).** 템플릿이 많아져도 탭 생성에 선택 단계가 늘어나지 않도록 새 탭은 새 캔버스를 바로 추가한다. 사용자는 그 캔버스에서 무엇을 어디에 배치할지 결정한다. 필요할 때만 레이아웃 템플릿을 가져온다. [새 캔버스의 동작](../features/reinforcement-learning-editor/v2/proposal.ko.md#canvas-first)을 따른다.

**캔버스 우클릭 삽입 결정(2026-12-27).** 사용자가 먼저 배치할 위치를 정할 수 있도록 [캔버스 빈 곳을 우클릭해 삽입](../features/reinforcement-learning-editor/v2/proposal.ko.md#insert)하는 동작을 기본으로 한다. 같은 위치에 개별 오브젝트나 레이아웃 템플릿을 넣을 수 있다. 탭 제목의 우클릭은 기존 탭 관리에 사용한다. 사용자가 바로 구현하기로 결정해 [일반 에디터에 통합하고 기존 실행으로 검증했다](../features/reinforcement-learning-editor/v2/implementation.ko.md).

**삽입 메뉴의 기본 탐색 방식(2026-12-27).** 오브젝트가 수백 개로 늘어도 찾아보기 쉽도록 캔버스를 우클릭하면 접힌 분류를 먼저 보여 준다. 분류를 펼치거나 이름으로 전체 항목을 검색해 삽입할 수 있다. 학습 중 필요한 정보와 예제 분석의 구분은 [현재 14개 도구의 역할 검토](../features/reinforcement-learning-editor/v2/implementation.ko.md#roles)에 기록했다. 당시 기본 배치 개편은 검토안이었다.

**범용 강화학습과 예제 분리 결정(2026-12-27).** 사용자가 학습 중 보는 정보와 특정 게임을 분석할 때 필요한 정보를 구분하도록 요청했다. Live World와 기존 강화학습 에디터를 분석해 공통 모니터링은 일반 캔버스에서 제공하고, 손패·전투·게임별 정책 검사는 Spellimals 예제로 분리한다. 기존 화면 전체를 기본 배치로 제공하던 결정을 이 범위에서 변경한다. [구현과 검증](../features/reinforcement-learning-editor/v3/implementation.ko.md)에 정리한 기본 도구 6개와 예제 14개 구성은 이 결정을 반영한 구현 선택이다.

**선택한 학습 월드 관전 결정(2026-12-27).** 사용자는 Live World처럼 선택한 월드에서 강화학습이 진행되는 실제 게임 화면을 요청했다. 기본 배치의 **환경 관전**은 화면을 제공하는 실행에서 선택한 워커의 게임 화면을 먼저 보여 준다. 월드 선택과 카메라는 관전자에게만 적용한다. 진행 중인 화면, 확정된 스텝의 재생, 관측값을 구분한다. [첫 적용 대상과 동작](../features/reinforcement-learning-editor/v3/implementation.ko.md#watch)은 관리자가 시작한 Spellimals 학습이다.

**월드 렌더링과 뷰포트 설계 요청(2026-12-27).** 사용자는 게임마다 강화학습용 화면을 따로 만드는 문제를 지적하고, 월드를 선택하면 기존 게임 화면을 볼 수 있는 설계를 먼저 요청했다. [World Rendering & Viewport 제안](../features/world-rendering-viewport/proposal.ko.md)은 월드 런타임, 월드 관리자, 월드 뷰포트와 강화학습 에디터의 현재 경로를 대조한다. `live-world`는 월드 관리자 예제의 코드 위치다. 공통 선택 포트와 기본 시점 선언, 이행 방법은 검토할 제안이다.

**월드 렌더링과 뷰포트 개발 계획 요청(2026-12-28).** 사용자는 `main`에서 제안서를 바탕으로 [단계별 개발 계획](../features/world-rendering-viewport/development.ko.md)과 [개발 모드별 프롬프트](../features/world-rendering-viewport/prompt.ko.md)를 작성하도록 했다. P0~P5의 구분, 인수 시험 18개와 관전 비용의 측정 조건은 계획에서 제안한 값이다. 전체 설계를 마치면 03 Ultra 한 번으로 모든 페이즈를 구현한다.

**월드 렌더링과 뷰포트 01 분석 요청(2026-12-28).** 사용자는 `main`에서 공통 지침에 따라 전체 시스템을 분석하고 주요 작업마다 커밋하도록 했다. [분석 결과](../features/world-rendering-viewport/analysis.ko.md)에 선택 포트 누락, 세션별 같은 슬롯의 충돌, 관전자 없이 발행되는 표본과 게임·관전 화면의 차이를 기록했다. [진행 기록](../features/world-rendering-viewport/progress.ko.md)에 재현 방법과 미검증 범위를 남겼다. 새 계약은 02에서 결정한다.

**월드 렌더링과 뷰포트 02 통합 설계 요청(2026-12-28).** 사용자는 `main`에서 공통 지침에 따라 P0~P5를 함께 설계하고 주요 작업마다 커밋하도록 했다. [02 계약](../features/world-rendering-viewport/contract.ko.md)은 게임 프로젝트의 선택적 화면 선언과 월드 선택 참조를 연결한다. 같은 공개 범위의 출력은 읽기를 공유하고 마지막 구독이 끝나면 생산을 멈춘다. [18개 시험의 입력과 기대값](../features/world-rendering-viewport/fixtures/02/cases.json), [04 표시·지연·화질 및 비용 기준](../features/world-rendering-viewport/development.ko.md#measure)을 구현 전에 고정했다. 실기 인수와 비용 측정은 남아 있다. 다음 [03 Ultra 요청](../features/world-rendering-viewport/prompt.ko.md#implementation) 하나로 모든 페이즈를 구현한다.

**제안.** [검토 실험](../features/multi-world-runtime/simulation-verification.ko.md)에서 GAS 월드의 실행과 저장 지원 범위가 달랐다. 기존 P3의 복원·분기 검증을 P1로 옮겨 지속형 월드 풀과 학습기 연결에 앞서 확인한다. 단계별 기술 선택과 인수 기준은 검토 대상이다.

## 폴더 구조

**라이브러리와 팩 분리(2027-01-02).** 사용자는 엔진에 포함하기 어려운 유용한 에셋을 여러 프로젝트에서 조합하고 독립적으로 관리할 수 있도록 [폴더 구조 규칙](../../rules/folder-structure/README.md)을 정했다. 엔진은 제작 수단을 제공한다. [재질 라이브러리](../../libraries/materials/README.md)에 Poly Haven 878개와 추가 25개, 재합성 IR, 용암암 재질과 공유 함수를 모았다. [팩](../../packs/README.md)은 필요한 선언을 선택한다. 구체 미리보기와 안뜰 배치는 예제에, 실험 과정과 평가 자료는 문서에 둔다. 2026-12-25의 완성 결과물 배치 기준을 이 범위에서 갱신한다.

**결정.** 엔진을 이루는 제품 코드는 `packages/`에, 엔진으로 만든 작품은 `examples/`에 둔다. `src/`는 아래 순서로 비운 뒤 없앤다. 패키지끼리는 최종적으로 상대 경로 대신 패키지 이름으로 가져다 쓴다.

```text
packages/        엔진을 이루는 제품 코드
├─ engine/       ← src/engine
├─ rendering/    새 렌더링
├─ scene/        선언한 장면의 WebGL 렌더러
├─ game-ui/      ← src/game-ui
├─ reference/    ← src/reference
└─ cli/  editor/  compose/  capability/  terrain-deformation/
libraries/       재사용할 에셋과 도메인 합성 함수
packs/           환경과 용도에 맞춰 선택한 에셋과 설정
examples/        엔진으로 만든 작품
├─ foxglove/ …
└─ studio/       레거시 보관소
```

| 순서 | 할 일 | 상태 |
| --- | --- | --- |
| 1 | 에디터, CLI, Foxglove가 Studio에서 빌려 쓰던 코드를 분리한다. | 완료 |
| 2 | Studio, Player, Walk, Meridian, Polar Relay, 지형 변형 실험실과 월드·에셋을 `examples/studio/`로 옮긴다. | 완료 |
| 3 | 데모 전용 스크립트와 테스트, `package.json` 명령을 나눈다. | 완료 |
| 4 | `REALTIME.md`, `GUIDE.md`, 최초 명세는 `examples/studio/docs/`로, `TODO.md`는 `docs/roadmap/`으로 옮기고 링크를 고친다. | 완료 |
| 5 | `src/engine`과 남은 폴더를 `packages/`로 옮긴다. | 완료 |

기존 렌더러 `src/three`와 월드 생성 워커 `src/host/worker.ts`는 에디터의 3D 화면이 새 렌더러를 쓸 때까지 남긴다.

1단계에서는 에디터가 파일 읽기·내려받기와 편집 이력 코드를 직접 갖게 했다. [경계 검사](../../packages/editor/tests/boundary.mjs)가 에디터 없이도 나머지 저장소가 빌드되는지 확인하므로, Studio가 에디터의 코드를 가져다 쓰지 않는다.

2단계에서 정한 내용은 다음과 같다.

- `works/`에는 엔진 기능의 견본과 게임 데이터가 남고, 월드 11개의 원본(`00-rime.ts`–`10-brimvik.ts`)만 [`examples/studio/works/`](../../examples/studio/README.md#구성)로 옮겼다. 데모에 있던 순수 선언 셋은 CLI와 견본이 함께 쓰므로 [`works/polar-walk.ts`](../../works/polar-walk.ts), [`works/meridian.ts`](../../works/meridian.ts), [`works/footsteps.ts`](../../works/footsteps.ts)로 꺼냈다.
- 배포 패키지 안의 위치는 그대로다. 견본 월드는 계속 `everlight-engine/worlds/*.json`으로 불러온다.
- CLI의 `--world 01-boreal`은 프로젝트의 `worlds/`에서 찾는다. 저장소에서는 `--project examples/studio`를 함께 쓴다.
- `src/three`는 `examples/studio/assets/`의 자료를 읽고, 에디터의 기본 문서는 `examples/studio/worlds/01-boreal.json`이다. 이 두 의존은 에디터가 새 렌더러를 쓸 때 함께 없앤다.

3단계에서는 데모의 화면, `src/three`, 특정 월드 하나나 데모 스크립트를 다루는 테스트와 스크립트를 `examples/studio/tests/`와 `examples/studio/scripts/`로 옮겼다.

- 엔진을 다루는 테스트는 데모의 월드를 표본으로 읽더라도 루트의 `tests/`에 남는다.
- 루트의 `npm test`는 엔진만, `npm --prefix examples/studio test`는 데모와 기존 렌더러를 검사한다. 둘 다 저장소 루트를 작업 폴더로 삼는다. 데모 명령은 `npm --prefix examples/studio run <명령>`으로 실행한다.
- 데스크톱 앱은 에디터도 실행하므로 `desktop/`과 `dev`, `start`, `player`, `package` 명령은 루트에 남긴다.

4단계에서 `TODO.md`는 내용에 맞춰 [`docs/roadmap/reference.ko.md`](../roadmap/reference.ko.md)로 이름을 바꿨다. `docs/guides/`의 월드와 렌더링 실험 문서는 엔진 문서의 목차에 연결돼 있어 옮기지 않았다.

루트에는 `README.md`와 `AGENTS.md`만 문서로 남는다. 루트의 `npm run build`는 엔진의 타입 검사와 코어만 다루며, Studio와 Player 앱은 `npm --prefix examples/studio run build`로 만든다.

5단계에서 정한 내용은 다음과 같다.

- 소스는 다른 패키지처럼 `src/` 아래에 둔다. `src/engine`은 [`packages/engine/src`](../../packages/engine/README.md), `src/game-ui`는 [`packages/game-ui/src`](../../packages/game-ui/README.md), `src/reference`는 [`packages/reference/src`](../../packages/reference/README.md)가 됐다.
- 배포 이름 `everlight-engine`과 공개 경로는 루트의 `package.json`에 남는다. npm 워크스페이스를 쓰지 않으므로, 이름을 `packages/engine`으로 옮기면 저장소 안에서 `everlight-engine`을 불러오는 코드가 엔진을 찾지 못한다. 패키지끼리는 아직 상대 경로로 가져다 쓰며, 이름으로 바꾸는 일은 남아 있다.
- 엔진 제품이 아니라 견본인 코드는 패키지에 넣지 않았다. `src/plugins/impact.ts`와 견본 HUD 둘은 [`works/`](../../works/impact.ts)로, Player만 쓰는 HUD 연결 코드는 [`examples/studio/player/`](../../examples/studio/player/game-hud.tsx)로 옮겼다.
- 기준 렌더러의 [기록 도구](../../scripts/reference/record.ts)에서 Polar Relay 코드를 떼어 냈다. Polar Relay는 `npm run reference -- --scene=polar-relay` 대신 `npm --prefix examples/studio run reference:polar:path`로 추적한다.
- `src/`에는 `src/three`와 `src/host`만 남는다. 새 렌더러가 에디터의 3D 화면을 맡으면 `src/`를 없앤다.

## 실행의 독립성과 합성

**결정(2026-12-26).** [헌법 제14.2절](../../rules/constitution/README.md#142-실행의-독립성과-합성-composable-execution)에 다음 세 원칙을 추가한다.

> 실행은 월드에 종속되지 않는다.
>
> 모든 실행 단위는 독립적인 시간축, 실행 조건, 의존성 및 생명주기를 가질 수 있다.
>
> 복합 실행 구조는 원시 실행 단위의 합성으로 구성한다.

[Execution](../features/execution/README.md)과 [렌더링 v2](../features/rendering/v2/execution.ko.md)에 각각 구현 방안을 문서화했다. 03에서 [공동 개발 순서](../features/execution/development.ko.md)에 따라 두 피처를 함께 구현한다.

**엔진 코어의 멀티코어 실행 검토(2026-12-29).** 사용자가 여러 월드의 처리량에 더해 엔진 코어에서 멀티코어를 활용할 방법과 측정·실험을 통한 선택 절차를 논의했다. [제안서](../features/multicore-execution/proposal.ko.md)와 [실험 설계서](../features/multicore-execution/experiments.ko.md)에 라이브 월드 한 틱의 직렬 기준과 실행 방식별 비교 절차를 기록했다. 분할 단위, 메모리 공유 방식과 성능 기준은 검토안이다. 기존 개발 모드 규칙은 유지한다.

**엔진 코어 멀티코어 실행의 01 분석(2026-12-29).** 사용자가 다음 단계 진행을 요청해 [Node와 Chrome 비교 실험](../features/multicore-execution/analysis.ko.md)을 수행하고 [재현 절차와 원자료](../features/multicore-execution/01/README.md)를 남겼다. 독립 월드의 상주 실행과 단일 월드의 직렬 일괄 처리를 02 설계 후보로 남겼다. 행 분할은 연속한 두 크기에서 기준을 충족하지 못해 자동 전환을 보류했다. 제품의 실행 계약과 기본값은 변경하지 않았다.

**엔진 코어 멀티코어 실행의 02 통합 설계(2026-12-29).** 사용자가 01 분석 뒤 다음 단계 진행을 요청했다. [통합 설계](../features/multicore-execution/contract.ko.md)에서 수치 방송의 일괄 처리와 [월드 상주 실행](../features/multicore-execution/resident.ko.md)을 구분하고 기존 동기 호출의 순서와 실패 동작을 보존하도록 했다. 공개 API 이름, 선택 조건, 자원 한도와 [인수 시험](../features/multicore-execution/verification.ko.md)은 02에서 정한 구현 기준이다. [03 Ultra 한 번](../features/multicore-execution/development.ko.md#implementation)으로 P0~P4를 이어서 구현한다. 제품 코드와 공개 기본값은 아직 바뀌지 않았다.

**멀티코어 연구를 Execution으로 확대(2026-12-29).** 사용자가 월드 밖의 실행 단위까지 [제안서](../features/multicore-execution/proposal.ko.md)와 [실험 설계](../features/multicore-execution/experiments.ko.md#execution)를 확장하고 측정하도록 결정했다. [E5~E8](../features/multicore-execution/execution.ko.md)에서 독립 세션, 같은 시각의 준비, 실제 절차적 필드 계산, 월드와 공유하는 워커 예산, 실패·취소의 의미를 비교한다. 월드가 소유한 상태와 Execution의 확정 규칙은 분리한다. 실험용 배치와 수치는 제품 기본값으로 확정하지 않았다.

**멀티코어 02 설계 보완(2026-12-29).** 사용자가 Execution 추가 실험 뒤 통합 설계 보완을 요청했다. [공통 CPU 예산](../features/multicore-execution/cpu.ko.md)과 [Execution의 독립 세션·준비 계약](../features/multicore-execution/execution-contract.ko.md)을 월드 설계와 [하나의 구현 순서](../features/multicore-execution/development.ko.md#implementation)에 연결했다. 측정한 두 환경에서 고정 배분의 이득이 재현되지 않아 호스트가 폭을 지정한 경우만 분리한다. [중복 반납 반례](../features/multicore-execution/02/reservation.probe.mjs)는 현행 풀에서 실패한다. 03의 P2에서 수정할 항목이다. 제품 코드와 공개 기본값은 그대로다.

**멀티코어 실행 03 Ultra 구현(2026-12-29).** 사용자는 별도 워크트리에서 [P0부터 P4까지 한 번에 구현](../features/multicore-execution/development.ko.md#phase03)하도록 요청했다. 기존 동기 호출을 유지하고 월드와 Execution의 실행 위치를 호스트가 정하게 했다. [사용 가이드](../guides/architecture/multicore.ko.md)에 명시적 배치, 자원 반납과 마을 실험실 실행 방법을 기록한다. 04 성능 판정과 05 독립 검증은 뒤에 진행한다.

**멀티코어 04 Persistent 측정과 개선(2026-12-29).** 사용자가 별도 워크트리의 통합 구현에서 [04 측정과 개선](../features/multicore-execution/development.ko.md#phase04)을 진행하도록 결정했다. [고정한 판정 기준](../features/multicore-execution/verification.ko.md#measure)에 따라 P0와 03을 보존하고, 조건마다 독립된 대조군으로 다섯 쌍을 측정한다. 04B는 피처 전체 변경안 세 개, 조건별 누적 스무 쌍 이내다. 보류 입력과 배포 프로필 승인은 05에 남겨 둔다. [04 결과](../features/multicore-execution/04/results.ko.md)에는 세 변경안의 채택·복귀 근거와 남은 미달을 기록했다.

**멀티코어 04 이후 원인 분석(2026-12-29).** 사용자가 [미달·미확인 원인 분석](../features/multicore-execution/followup.ko.md)을 진행하기로 했다. 04에서 변경안 세 개를 모두 사용해 측정 자료와 소스 경로를 대조하고 [후속 실험안](../features/multicore-execution/experiments.ko.md#followup)을 정리했다. 추가 측정과 한도 확대는 제안 단계다. B3를 유지하고 05는 계속 보류한다.

**멀티코어 04 Persistent 후속 실험(2026-12-29).** 사용자가 [P0부터 P3까지의 후속 실험](../features/multicore-execution/experiments.ko.md#followup)을 진행하기로 했다. 기존 04에서 쓴 횟수를 포함해 조건별 20쌍 이내를 지킨다. 같은 경로의 반복성과 Chrome 시계부터 확인하고 선행 조건을 충족한 경우만 재측정한다. 기존 세 변경안에 새 제품 변경을 더하지 않는다. 별도 워크트리에 [검산 절차](../features/multicore-execution/04/followup/reproduce.ko.md)를 보존한다. [후속 결과](../features/multicore-execution/04/followup/results.ko.md)에서 Node 대조 20쌍과 Chrome 시계 점검이 선행 기준을 충족하지 못했다. P1·P2는 보류하고 P3에서 변경 후보 없이 B3를 유지했다. 04는 미완료이며 05와 배포용 자동 선택은 계속 보류한다.

**멀티코어 02 Max 재측정 설계(2026-12-30).** 사용자가 [환경과 통계적 판정 방식](../features/multicore-execution/measurement.ko.md)을 보완하고 [실험 한도](../features/multicore-execution/measurement.ko.md#limits)를 재설계하도록 요청했다. 시작 전 점검을 통과한 뒤에도 부하가 바뀌고 전체 틱을 합치면 일부 미달이 가려졌다. 기존 810쌍과 변경안 3개를 보존한다. 다음 04의 남은 아홉 조건은 순서별로 판정하며 Node 추가 최대 300쌍·180분, Chrome은 시계가 통과할 때만 최대 224쌍·90분으로 설계했다. 이번 02는 보관 자료와 산식을 검산한 단계다. 추가 실측·제품 변경·배포 승인과 05 검증은 하지 않았다.

**멀티코어 04 Persistent 재측정(2026-12-30).** 사용자가 [새 기준](../features/multicore-execution/measurement.ko.md)에 따라 P0부터 P3까지 재측정을 요청했다. Node 호스트의 연속 시각 차이 양수 p95가 417 ns로 상한 250 ns를 넘었다. Chrome은 기존 격리 시계의 중단 결과를 적용했다. P1·P2 실행을 보류하고 P3에서 원자료와 한도를 [독립 검산](../features/multicore-execution/04/retest/reproduce.ko.md)했다. [추가 0쌍, 누적 810쌍](../features/multicore-execution/04/retest/results.ko.md)으로 종료했다. 기존 B3, 04 미완료와 05 보류를 유지한다.

**멀티코어 04 측정치 해석과 나머지 실험(2026-12-30).** 사용자는 고정 수치로 실험을 막는 방식이 지나치게 엄격하다고 지적하고 나머지 조건도 모두 측정한 뒤 관측값을 그대로 받아들이도록 결정했다. 250 ns는 Chrome의 5 µs짜리 호출에서 5% 차이를 구분하기 위한 점검선이었다. Node를 포함한 모든 호스트에 적용한 공통 중단선을 철회한다. [후속 관측](../features/multicore-execution/experiments.ko.md#observed)에서는 시계, 부하, 동일 경로 편차, 5% 지연과 1.5배 처리량을 참고값으로만 보고한다. 속도 때문에 표본을 지우거나 제품 비교를 중단하지 않는다. 기존 중단 기록은 보존하고 출력·실행 경로·회복·자원 검증은 유지한다. B3에서 [아홉 조건을 524쌍 더 관측](../features/multicore-execution/04/observed/results.ko.md)하고 두 언어로 검산했다.

**멀티코어 04 Persistent 체크포인트 개선(2026-12-30).** 사용자가 [상주 월드 체크포인트 처리 개선과 전후 비교](../features/multicore-execution/development.ko.md#checkpoint)를 요청했다. 직전 마을 100개 관측에서 두 저장 라운드가 지연에 미치는 영향이 컸다. 같은 4워커 배치에서 저장 주기와 복구 범위를 고정하고 B3와 변경본을 비교한다. 이전 1,334쌍과 제품 변경안 3개는 보존한다. [측정 결과](../features/multicore-execution/04/checkpoint/results.ko.md)에서 Node 46쌍과 Chrome 8쌍 모두 주기 저장 라운드가 단축됐다. 저장본 호환성과 손실 복구를 확인하고 C2를 적용했다. 대조·탐색을 포함한 추가 62쌍과 변경안 2개를 합쳐 누적 1,396쌍과 변경안 5개다.

**멀티코어 05 Ultra 최종 검토와 통합(2026-12-30).** 사용자가 최종 리뷰에서 확인한 결함을 고치고 같은 피처 폴더에 [결과 보고서](../features/multicore-execution/final.ko.md)를 남긴 뒤 커밋을 정리해 메인에 통합하도록 요청했다. 상주 월드의 확정·저장과 Execution 배치 복구를 수정하고, 기존 입력과 새 입력으로 Node와 Chrome에서 확인했다. 체크포인트를 포함한 두 라운드는 최종 비교 10쌍에서 모두 짧아졌다. 전체 시간의 변동과 직렬 대체 비용도 함께 기록했다. 자동 선택과 배포 설정은 유지한다.

**Execution Policy와 CPU 자원 관리 방향(2026-12-30).** 사용자는 CPU 가용량에 맞춰 멀티코어를 활용하는 기본값과 프로젝트·컴파일된 플랜·개별 Execution에서 실행 방식을 선택하는 방향을 정했다. 컴파일 옵션에 `maxWorkers`를 추가하지 않고 선언을 합성하고 함수를 주입해 배분 알고리즘을 교체한다. 초기 후보에 적응형을 포함한다. [제안서](../features/execution-policy/proposal.ko.md)와 [실험 설계서](../features/execution-policy/experiments.ko.md)에 기존 호출의 이행과 검증 방법을 기록했다. 구체적인 API, 학습 규칙과 기본 계수는 실험할 제안이며 현재 제품 설정은 유지한다.

**Execution Policy 01 Ultra 실험(2026-12-30).** 사용자가 실제 워커를 연결해 알고리즘별 비교를 요청했다. [Node·Chrome 실험 결과](../features/execution-policy/analysis.ko.md)에 10쌍의 전체 시간과 라운드 지연, 선택 이력을 남겼다. 반복 지형 계산에서는 적응형이 워커 생성을 줄였고, 공동 실행에서는 먼저 연 월드에 네 자리를 모두 주는 방식보다 두 자리씩 나눌 때 전체 시간이 짧았다. 02 설계에서 검토할 근거이며 제품의 기본 선택은 유지했다.

**Execution Policy 02 Max 통합 설계(2026-12-30).** 사용자가 01 실측에 이은 통합 설계를 요청했다. [통합 설계](../features/execution-policy/contract.ko.md)는 가용 CPU에 맞춘 적응형을 표준 호스트 기본값으로 두고 프로젝트·플랜·개별 호출에서 정책을 합성한다. 먼저 연 작업이 모든 자리를 차지하는 문제와 반복 생성 비용을 따로 검증하도록 [공동 열기와 정리가 확인된 워커 재사용](../features/execution-policy/resources.ko.md)을 설계했다. [04 비교](../features/execution-policy/verification.ko.md#measure)는 누적 184쌍 안에서 두 효과를 각각 확인한다. 제품 적용과 실제 동작 검사는 [03 Ultra 통합 구현](../features/execution-policy/development.ko.md#implementation)에서 진행한다.

**Execution Policy 03 Ultra 구현(2026-12-30).** 사용자가 P0~P4 통합과 실제 워커 검증을 요청했다. 표준 호스트에 적응형 기본 정책, 프로젝트·플랜·실행별 합성, 공동 배분과 양쪽이 동의한 워커 재사용을 적용했다. 기존 동기 호출과 마을의 기본 실행은 유지하고 마을에서 `?policy=auto`로 새 경로를 연다. [구현·검증 보고서](../features/execution-policy/implementation.ko.md)에 Node 및 일반·격리 Chrome의 설치 패키지 결과와 남은 전체 API 분류 문제를 기록했다. 성능 비교는 04에서 진행하며 05 독립 입력은 아직 생성하지 않았다.

**Execution Policy 04 Persistent 측정과 개선(2026-12-30).** 사용자가 성능 측정과 개선을 요청했다. [설치본 176쌍과 검산 결과](../features/execution-policy/04/results.ko.md)를 남겼다. 반복 지형에서 최대 폭의 첫 생성 비용이 재사용 시점의 선택에 오래 남았다. [처리량 우선 단독 실행](../features/execution-policy/resources.ko.md#adaptive)은 최초 탐색에서 작은 폭이 재사용으로 앞서고 최대 폭 전부를 재사용할 수 있을 때 한 번 일찍 다시 확인한다. 두 환경에서 후속 누적 시간은 줄고 라운드 p95는 늘었다. 지연 우선과 공동 배분, 재사용 동의 조건은 유지했다. 05 독립 입력은 생성하지 않았다.

**Execution Policy 05 Ultra 최종 독립 검증(2026-12-30).** 사용자가 04 개선판의 독립 검증을 요청했다. 기존 입력에서 복구 후 학습, 최초 협상 시 자동 대체, 상위 한도 및 해제 오류 진단을 수정하고 설치본 F1을 고정했다. [새 입력 24쌍과 복원 결과](../features/execution-policy/final.ko.md)에서 논리 결과와 자원 회수를 확인했다. 이번 마을과 지형은 각각 직렬과 가용 폭의 전체 시간이 짧았다. 적응형 기본값과 사용자의 개별 정책 선택은 유지했다. 같은 입력을 재실행해 독립 표본을 늘리지 않는다.

**Execution Policy의 기준 런타임과 사용 안내(2026-12-30).** 사용자는 [짧은 실행](../features/execution-policy/bun/results.ko.md)과 [워커를 미리 준비한 동일 세션 10,000틱](../features/execution-policy/steady/results.ko.md) 비교를 검토하고 Node.js를 기준 런타임으로 유지하기로 했다. Bun 결과는 참고 자료로만 남긴다. [Everlight 스킬](../../skills/everlight/references/guides/multicore.md)에 월드와 독립 Execution의 정책 선택, 공동 CPU 배분, 워커 재사용과 실제 참여 확인 방법을 추가했다.

### Execution v2와 렌더링 v3

**결정(2026-12-26).** 후속 과제를 [Execution v2](../features/execution/v2/README.md)와 [렌더링 v3](../features/rendering/v3/README.md)에 각각 우선순위별로 정리한다. 두 피처를 병렬로 개발한 뒤 실제 게임에서 함께 검증할 수 있도록 [모드별 공동 프롬프트](../features/execution/v2/integration-prompt.ko.md)를 작성한다. 기존 소금등대는 2D 게임이어서 3D 렌더링을 검증하기에 모호하다. 실시간 통합 검증용으로 완전히 새로운 3D 게임 레벨을 만든다.

**결정(2026-12-26).** 멀티레이트 렌더링의 궁극적인 목표는 사용자가 공유한 [BLACK SAND](https://www.youtube.com/watch?v=VH3x7Suqvrs)와 같은 검은 모래 지형의 실시간 표현이다. 새 레벨에서 앞서 제안한 드론 전투는 제외한다.

**결정(2026-12-26).** [통합 검증용 3D 레벨](../features/execution/v2/integration.ko.md)은 엔진 기능을 보여 주는 기술 예제다. 앞서 제안한 작품명과 부제는 쓰지 않는다. 별도 제목 화면 없이 바로 지형을 보여 준다.

**진행 순서 변경(2026-12-26).** 완료한 작업을 먼저 `main`에 반영한다. 기존에는 두 피처의 공동 구현과 함께 데모를 만들 계획이었다. 통합된 엔진이 낼 수 있는 최고의 품질과 설계 방향을 평가하기 위해 지금 개발 중인 기능이 모두 합쳐진 뒤 [기술 데모를 구현한다](../features/execution/v2/demo-prompt.ko.md).

**작업 범위 확인(2026-12-27).** 이번 작업에서 `main`에 통합할 범위는 Execution v2와 렌더링 v3다. Graphics v1의 통합은 별도 작업에서 맡는다. [기술 데모 착수 조건](../features/execution/v2/integration.ko.md#데모-착수-조건)은 유지한다.

**제안.** 지상 탐사차와 표본 채집, [장면별 목표와 주기 실험](../features/rendering/v3/black-sand.ko.md)의 수치는 데모 02에서 검토한다. 이전 05의 결과는 기존 예제에 대한 기록으로 보존한다.

## 렌더링

**하이브리드 조명의 통합 설계(2026-12-30).** 사용자가 01 분석에 이어 02 통합 설계를 요청했다. [실측에서 드러난 차이](../features/rendering/precomputed-lighting/analysis.ko.md#handoff)를 바탕으로 [H0~H7 계약과 검증 입력](../features/rendering/precomputed-lighting/contract.ko.md)을 정리했다. 기존 래스터를 보존하고 하늘과 그림자를 맞춘 비교군을 따로 둔다. 자원 배치와 예산은 [03 통합 구현](../features/rendering/precomputed-lighting/prompt.ko.md#implementation)에서 검증할 설계안이다.

**하이브리드 조명의 개발 범위(2026-12-30).** 사용자는 별도 베이킹 없이 런타임 캐싱으로 네이티브 FHD 이상에서 60 fps 이상을 목표로 하고, 기존 선언과 함수 합성을 최대한 활용하도록 요청했다. [단계별 개발 계획](../features/rendering/precomputed-lighting/development.ko.md)과 [모드별 프롬프트](../features/rendering/precomputed-lighting/prompt.ko.md)에 빈 캐시에서 시작하는 실행·편집·재방문과 두 장면의 검증 절차를 정리했다. H0~H7의 세부 구현과 예산은 실측할 제안이다.

**하이브리드 조명의 개선 순서(2026-12-31).** 두 장면의 네이티브 FHD 이상 조건과 60 fps 목표를 유지한다. 사용자는 반복적인 프레임 최적화보다 화면 품질과 나머지 개선 사항을 먼저 빠르게 진행해 달라고 요청했다.

**하이브리드 조명의 제작 흐름과 성능 목표(2026-12-30).** 사용자는 Halo 3의 방향성 조명을 현대적으로 재해석하고 기존 엔진의 선언과 함수 합성을 활용하는 [Precomputed Lighting & Hybrid Rendering 제안](../features/rendering/precomputed-lighting.ko.md)을 요청했다. 컴파일 대기를 거의 없애려는 방향에 맞춰 제작자가 조명을 별도로 굽는 단계 없이 실행하고 편집하는 것을 목표로 한다. 런타임에 계산한 조명을 캐싱하는 방향을 우선 검토한다. 하이브리드 출력은 네이티브 FHD 이상에서 60 fps 이상을 목표로 한다. 아래의 30 fps는 전체 화면 경로 추적 실험에 적용한 기존 목표다. 캐시 표현, 갱신 예산, 세부 시험 수치와 공개 API는 제안이다.

**두 장면의 실시간 성능 목표(2026-12-30).** 사용자는 04 Persistent에서 거대 구조물과 검은 사막 각각 실시간 30 fps 이상을 목표로 정했다. FHD 하한을 지키고 기존 선언과 합성을 유지한다. [측정 규약](../features/rendering/offline-path-tracing/contract.ko.md#budget)에 따라 새로 계산한 화면의 제출부터 표시까지 걸린 시간과 연속 표시 간격을 각각 측정한다. 두 장면의 평균으로 합치지 않는다.

**경로 추적의 해상도 하한과 성능 개선(2026-12-30).** 사용자는 저해상도에서 관찰한 5~7 fps의 병목과 성능 P0~P7을 [기존 제안서](../features/rendering/offline-path-tracing.ko.md#bottlenecks)와 개발 계획·모드별 프롬프트에 통합하도록 요청했다. 해상도는 반드시 FHD 이상으로 유지하며 성능을 위해 낮추지 않는다. [집행 기준](../features/rendering/offline-path-tracing.ko.md#native-resolution)은 가로·세로 구도 모두 실화면의 짧은 변 1080, 긴 변 1920 이상으로 잡고 요청한 격자를 추적·복원·출력까지 보존한다. 축소 후 확대와 동적 해상도는 제외한다. 기존 저해상도 측정은 원인 분석용으로 보존하고 새 조건에서 비용과 화질을 다시 검증한다. 장면별 크기와 단계별 구현 방법은 설계안이다.

**Everlight Unified Path Tracing으로 범위 확대(2026-12-29).** 사용자는 기존 영상과 비교해 심해진 노이즈와 제작 시간 문제를 제기했다. 현재 워크트리에서 [기존 제안서](../features/rendering/offline-path-tracing.ko.md)와 [통합 설계](../features/rendering/offline-path-tracing/contract.ko.md#unified)를 직접 보강한다. 실시간·오프라인 경로 추적은 기존 엔진의 선언형 구조와 함수 합성을 활용해 GPU 가속과 디노이징을 공유한다. 장면은 한 번 작성하고 출력 정책을 교체한다. 별도 개선 제안서는 만들지 않는다. P5~P8 구분, 표본 수·성능 목표와 구체적인 필터 선택은 구현·측정으로 검증할 설계안이다.

**오프라인 패스 트레이싱 개발 계획과 프롬프트 요청(2026-12-29).** 사용자는 기존 엔진의 선언형 구조와 함수 합성을 최대한 활용하도록 [단계별 개발 계획](../features/rendering/offline-path-tracing/development.ko.md)과 [개발 모드별 프롬프트](../features/rendering/offline-path-tracing/prompt.ko.md)를 요청했다. 전체 설계를 마치면 03 Ultra 한 번으로 남은 P0~P4를 구현·통합한다. 페이즈별 시험과 04의 개선 목표·실험 한도는 제안서에 따른 검토안이다.

**제안 보강 요청(2026-12-29).** 사용자는 기존 제안에서 [재질·공간 필드·형상·빛·시간 신호·렌더러의 선언과 합성](../features/rendering/offline-path-tracing.ko.md#composition)을 구체화하고 [거대 구조물](../features/rendering/offline-path-tracing.ko.md#structure)과 [검은 사막](../features/rendering/offline-path-tracing.ko.md#desert)의 장면 선언 예시를 넣도록 요청했다. 현재 API로 실행한 예와 후속 구현을 위한 출력 API 제안을 구분한다.

**제안 요청(2026-12-29).** 사용자는 기존 선언과 함수 합성을 최대한 활용해 동일한 장면을 렌더러만 바꿔 출력하는 [오프라인 패스 트레이싱 제안서](../features/rendering/offline-path-tracing.ko.md)를 요청했다. 구조와 환경에 따른 절차적 재질, 카메라에 따른 적응형 변위, 물리 기반 전역 조명, 오프라인 표본 누적을 함께 다룬다. CPU 우선 개발, 공개 API와 수치 기준은 검토안이다.

**문서 구분 결정(2026-12-26).** [v1](../features/rendering/v1/README.md)에 기존 제안서와 설계, 개발 중단 시점의 기록을 보존한다. [v2](../features/rendering/v2/README.md)에는 기존 엔진의 연산과 합성 체계를 활용해 선언 편집, 의미 검증, Field 공유를 개선하는 방안을 설계한다. 기술 선택은 검토할 제안이며 구현 재개는 이번 결정에 포함하지 않는다.

### 제안서를 읽는 방법

**결정.** 사용자가 2026-12-25에 공유한 「AAA Real-Time Rendering Architecture Proposal」은 현재 프로젝트의 상태를 아는 상태에서 쓴 **전체 아키텍처의 큰 그림**이다. 렌더러를 처음부터 새로 만드는 계획으로 읽지 않는다. 이미 구현된 기능이 제안서에 있다는 점을 결함으로 보지 않는다.

원문은 [렌더링 피처 폴더](../features/rendering/v1/proposal.ko.md)에 있다. 핵심은 다음과 같다.

- **목표** — 특정 효과를 구현하는 데 그치지 않고, 그 효과를 가능하게 한 원리를 재사용 가능한 엔진의 역량으로 만든다. Death Stranding은 시각적 목표, BLACK SAND는 적은 연산으로 높은 품질을 내는 기술적 참고 사례다.
- **네 가지 기반** — Render Feature Contract, Render Graph와 자원 모델, 공간 해상도와 갱신 주기를 독립적으로 정하는 스케줄링, 관측 가능한 렌더링.
- **P0–P4** — 일정이 아니라 기술 사이의 의존 관계와 우선순위다. 한 단계를 모두 끝내야 다음으로 가는 것은 아니다.

| 단계 | 범위 |
| --- | --- |
| P0 | Render Graph, GPU 자원, 셰이더 합성, 관측, 갱신 주기와 해상도 정책 |
| P1 | PBR, HDR, IBL, 그림자, GPU 컬링, LOD |
| P2 | 환경 Field, 지형, 대기, 구름, 안개, 물, 시간축 렌더링 |
| P3 | 날씨, 파티클, 식생과 지형의 상호작용, GI, 반사, 체적 광원 |
| P4 | 월드 분할, 스트리밍, Virtual Texture, Virtual Geometry, 적응형 품질 |

제안서의 `P0`–`P4`, `M01`–`M31`은 [REALTIME.md](../../examples/studio/docs/REALTIME.md)의 `P0`–`P8`, 재질 항목 `M01`–`M31`과 뜻이 다르다. 번호를 인용할 때 어느 문서인지 밝힌다.

### 개발 범위와 진행 방법

**결정.** 목표는 제안서의 P0부터 P4까지 모두 구현하는 것이다. 진행하면서 사용자에게 따로 묻지 않는다. 모호한 부분은 언리얼 엔진, 유니티, 후디니, 엔비디아처럼 잘 알려진 3D 렌더링 기술을 찾아 그 방식으로 정한다. 선택과 출처는 [렌더링 피처 폴더](../features/rendering/README.md)에 남긴다.

다른 세션과 겹치지 않도록 별도 워크트리에서 작업한다.

**중단(2026-12-26).** 사용자가 개발을 멈추고 그때까지의 결과를 `main`에 합치도록 했다. P0와 P1, P2 일부까지 구현했다. 상태와 남은 일은 [진행 상황](../features/rendering/v1/progress.ko.md)에 있다. 사용자가 다시 요청하기 전에는 이어서 하지 않는다.

**공동 개발 재개(2026-12-26).** 사용자가 [03 Ultra](../features/execution/prompt.ko.md#ultra-implementation)를 요청했다. 실행 시점과 입력 판을 연결하기 위해 Execution E0~E4와 렌더링 v2 0~D의 개발을 재개한다. 독립 작업을 병렬로 구현하고 공동 예제와 회귀 검사까지 진행한다. v1 P3·P4 전체와 Studio 이관은 별도 작업으로 유지한다.

### 엔진과 예제의 경계

**결정(2027-01-02 갱신).** 엔진은 재질을 만들 수 있는 기반을 제공한다. [폴더 구조](#폴더-구조)에 따라 재사용할 재질은 라이브러리에서 관리하고, 목적별 팩과 예제에서 선택해 쓴다.

지형, 하늘, 물, 파티클의 완성된 결과물에도 같은 기준을 적용한다. 자세한 구분은 [렌더링 설계](../features/rendering/v1/design.ko.md#엔진과-예제의-경계)에 있다.

### 기존 실시간 렌더러

**결정.** [REALTIME.md](../../examples/studio/docs/REALTIME.md)와 기존 실시간 렌더러는 엔진의 정체성을 확립하기 전에 어떤 표현이 가능한지 보려고 만든 렌더링 기술 데모다. 그래서 여러 기술이 어느 정도 구현돼 있다. 엔진의 설계 기준이나 개발 순서로 삼지 않는다. 알고리즘, 실패 기록과 측정 방법을 참고한다.

### WebGPU, WebGL 2와 이후의 렌더링

**결정.** 새 렌더링은 WebGPU와 WebGL 2를 모두 지원한다. 나중에 다른 렌더링도 지원할 것이므로 유연한 구조는 당연한 전제다. 구조를 단순하게 만들려고 한쪽 지원을 빼자고 제안하지 않는다.

**제안.** 이 전제를 만족하는 구조로 다음을 제시했다.

- 월드의 의미, 기능 계약, 구현, 백엔드를 나눈다. 기능 하나에 구현을 여러 개 두고 장치의 역량에 맞는 것을 고른다. [구름 Optical Depth](../../src/three/cloud-shadow.ts)는 컴퓨트를 쓸 수 있으면 컴퓨트로, 없으면 화면 사각형으로 같은 값을 만든다.
- 계약에는 컴퓨트나 래스터 패스처럼 특정 방식의 개념을 넣지 않는다. 선택한 구현과 지원하지 못하는 기능을 CLI와 에디터에서 조회한다.
- 셰이더도 엔진의 데이터로 선언한다. 처음에는 Three.js의 TSL로 변환해 WGSL과 GLSL을 만들고, 필요하면 생성기를 교체한다.
- 같은 선언을 [CPU 패스 트레이서](../../packages/reference/src/render.ts)도 읽을 수 있는지 따져 계약의 독립성을 확인한다.

## 연산과 실행 계획

**후속 기록 요청(2026-12-26).** Collections v3 M8.4까지 병합한 뒤 남은 개선 과제를 [Collections v4 후속 개선 사항](../features/composable-operation/v4/README.md)에 모은다. 우선순위와 검증 방법은 검토안이다.

**병합 결정(2026-12-26).** Collections v3의 M0부터 M8.4까지를 `main`에 병합하고 원격에 푸시한 뒤 전용 워크트리를 정리한다. [최초 실행 측정](../features/composable-operation/v3/m8-results.ko.md)에서 일부 변경의 p95가 허용선을 넘은 결과는 그대로 기록한다.

**구현 결정(2026-12-26).** 기존 Collections v3 워크트리에서 [최초 실행 최적화 M8.0–M8.4](../features/composable-operation/v3/initial-open.ko.md)를 순서대로 구현한다. 완료 단위마다 커밋하고 변경 전후의 성능을 비교한다.

**설계 요청(2026-12-26).** Collections v3의 후속 단계로 [최초 실행 비용 최적화](../features/composable-operation/v3/initial-open.ko.md)를 설계한다. M8의 구체적인 최적화 방법과 성능 기준은 검토할 제안이다.

**구현 결정(2026-12-26).** [Collections v3 계획](../features/composable-operation/v3/development.ko.md)의 M0부터 M7까지 별도 워크트리에서 순서대로 구현하고 완료 단위마다 커밋한다.

**설계 요청(2026-12-26).** Collections의 출발점인 Lodash의 함수 합성과 MongoDB의 집계 파이프라인을 살려 [v3 제안과 구현 계획](../features/composable-operation/v3/README.md)을 작성한다. 분할·묶음·위치 대응·키 조회·집합 연산과 `some`·`every`의 조건 체계를 우선 검토하고 기존 프로젝션 사용법을 구분한다. 구체적인 API와 동작은 검토안이다.

**구현 결정(2026-12-26).** 기존 공개 API를 유지하고 내부 코어를 강화한다. [v2 계획](../features/composable-operation/v2/development.ko.md)의 M0부터 M6까지 별도 워크트리에서 순차적으로 진행하고 완료 단위마다 커밋한다.

**문서 구분 결정(2026-12-26).** 기존 RFC와 구현 기록은 [v1](../features/composable-operation/v1/README.md)에 보존하고, 컬렉션 비교에 따른 기술 제안과 단계별 구현 계획은 [v2](../features/composable-operation/v2/README.md)에 둔다. 이 구분은 문서에 적용한다. v2의 기술 선택과 구현 순서는 검토할 제안이다.

**결정.** (2026-12-26) [Composable Operation RFC](../features/composable-operation/v1/proposal.ko.md)를 기반으로 리팩토링한다. 선언형 연산은 계산하지 않고 합성할 수 있는 연산을 반환하며, 한 계획을 여러 실행에서 재사용한다. 기존 IR, 컴파일러, 실행기와 증분 평가를 최대한 재사용하고 같은 의미의 체계를 두 벌 만들지 않는다. 설계 문서를 기계적으로 구현하기보다 기존 엔진의 단순성, 합성 가능성, 독립성과 분석 가능성을 우선한다.

**제안.** 이 기준에 따라 AI가 다음과 같이 구현했다. 사용자가 확정하지는 않았다.

- 별도의 노드 IR 대신 기존 레코드 식을 연산으로 쓴다. 도메인은 읽기 포트와 `algebra`로 연결한다.
- 갱신 방법은 옵션이 아니라 입력의 종류로 정한다. 전역 계획 캐시, 워커와 GPU 실행은 도입하지 않았다.
- 다르게 구현한 이유와 측정값은 [피처 문서](../features/composable-operation/v1/README.md#rfc와-다르게-구현한-부분)에 있다.

## Studio

**결정.**

- Studio는 렌더링 기술 데모 시기의 별도 명칭이며, 그 안의 작업은 레거시로 보관한다.
- Studio 전체를 [`examples/studio/`](../../examples/studio/README.md)에 옮겨 보관한다. 새 렌더링이 어느 정도 완성되면 프로젝트를 하나씩 꺼내 `examples/`의 독립된 예제로 만든다. 처음에는 렌더링이 완성될 때까지 옮기지 않기로 했으나, 엔진 코드와 섞여 헷갈리므로 보관 위치를 먼저 옮기기로 바꿨다.
- 기존 Studio와의 하위 호환과 동작 호환은 무시한다. 새 설계를 기존 월드 스키마, `render.passes`와 화면 결과에 맞추지 않는다.

**확인한 사실 (2026-12-25).**

- [`packages/editor`](../../packages/editor/README.md)는 `examples/studio/app`의 코드를 쓰지 않는다. 다만 에디터의 [3D 화면](../../packages/editor/src/host/view.ts)은 Studio와 같은 [ThreeRenderer](../../src/three/renderer.ts)를 쓴다.
- 일부 문서는 새 제작 환경도 Studio라고 부른다. 문맥에 따라 레거시 Studio와 지금의 에디터를 구분한다.

**해석.** 호환성을 무시한다는 결정은 Studio를 두고 한 말이다. 지금의 에디터와 `examples/`의 게임은 언급되지 않았으므로 계속 동작하게 유지한다.

**제안.** 월드 11개의 설정만 보고 잡은 이전 순서 초안이다. 새 렌더링에서 기능이 완성되는 순서에 따라 바꾼다.

1. Solace, Namib
2. Boreal, Rime
3. Landmannalaugar, Krossá, Stokksnes
4. Jungfrau
5. Romsdalen, Matterhorn
6. Brimvík

Meridian, Polar Relay와 지형 변형 실험실은 각자 전용 렌더러를 쓴다. 이들의 처리 방침은 정하지 않았다.

## 작업 방식

**결정(2026-12-26).** 주제별로 규칙을 찾아 수정할 수 있도록 이력에 적던 작업 규칙을 [`rules/`](../../rules/README.md) 아래의 개별 폴더로 옮긴다. 이력에는 결정 날짜와 변경 이유를 남긴다.

**추가 결정(2026-12-26).** 별도로 관리하던 [설계 헌법](../../rules/constitution/README.md)도 같은 폴더 구조에 맞춰 `rules/constitution/`으로 옮긴다. 헌법의 내용과 최상위 설계 기준으로서의 지위는 그대로 유지한다.

**추가 결정(2026-12-26).** 작업 규칙을 주제별로 한 곳에서 관리하기 위해 [엔진 사용법 찾기](../../rules/engine-usage/README.md)와 [README 작성 규칙](../../rules/readme/README.md)을 각각 분리한다. `AGENTS.md`에는 두 규칙의 링크만 남긴다.

### 루트 README

**루트 README의 시각 방향(2026-12-28).** 사용자는 고래와 은하를 그린 콘셉트 아트를 제외하고 Everlight가 게임 월드 안에 직접 그린 화면으로 선언과 함수 합성의 구조를 보여주길 원한다. 선호하는 표현은 게임 신호에 반응하는 공간형 홀로그램 UI다. 헤드라인은 [설계 헌법](../../rules/constitution/README.md)의 문구에서 추려도 된다.

**루트 README의 첫 화면(2026-12-28).** 사용자가 Everlight로 렌더링한 [홀로그램 지형 스캔 GIF](../stills/everlight-spatial.gif)를 선택하고 바로 아래에 [엔진 전체 구조도](../stills/everlight-architecture.svg)를 배치하기로 했다. 하나의 신호로 다이얼 회전과 지형 투영, 고도 표시를 연결하는 모습을 먼저 보여주고 그 아래에서 선언이 실행 계획으로 이어지는 구조를 설명한다.

### 창작 콘셉트 제한

**결정(2026-12-27).** 모션 데모를 구상하면서 사용자가 천문대, 등대, 관측소를 앞으로도 제외하도록 요청했다. 다른 세션에서 같은 소재를 다시 제안하지 않도록 [창작 콘셉트 제한](../../rules/creative-concepts/README.md)을 별도 규칙으로 관리한다.

### 기술 데모 기획과 제작

**결정(2026-12-27).** [모션 데모 회고](../features/motion-deformation/one-beat-ahead-retrospective.ko.md)에서 장면의 설득력과 자산·음향 품질, 에디터에서의 재현을 확인하지 않고 실행 시험만으로 완성도를 과대평가한 문제를 정리했다. 사용자 요청에 따라 같은 실패가 다른 분야에서도 반복되지 않도록 [기술 데모 기획과 제작](../../rules/technical-demos/README.md)을 별도 공통 규칙으로 정했다. 아이디어 제안부터 대표 장면 검토, 선언별 비교와 재사용, 완료 보고까지 적용한다.

### Git 작업

**결정(2026-12-25).** 여러 작업이 같은 폴더를 쓰므로 브랜치를 바꾸면 다른 작업도 함께 옮겨진다. 이에 따라 [Git 작업 규칙](../../rules/git/README.md)을 정했다.

### 개발 모드 선택

**결정(2026-12-26).** 개발 과제의 성격에 따라 작업을 다섯 단계로 나누고 [단계별 모드 선택 기준](../../rules/development-mode/README.md)을 정했다.

**추가 결정(2026-12-26).** 최적화와 품질 개선을 어디까지 진행할지 알 수 있도록 제안서와 모드별 작업에 검증 가능한 완료 조건을 명시한다. 특히 Persistent는 목표 달성으로 완료할 때와 목표에 미달한 채 실험을 멈출 때를 구분한다.

**추가 결정(2026-12-26).** 반복 실험에 쓸 수 있는 시간이 정해진 경우 Persistent에 ‘작업 시작 후 1시간 이내’ 또는 ‘2시간 이내’처럼 완료 기한을 지정할 수 있다. 기한은 과제에 따라 선택한다.

**04 시간 관리 변경(2027-01-02).** Virtualized Radiance에서 장치 대기를 포함한 개선 작업이 수 시간 이어져, 사용자는 실험과 최적화를 유지하면서 소요 시간을 줄이도록 요청했다. 선택 사항이던 기한을 [04의 기본 예산](../../rules/development-mode/README.md#persistent의-종료-조건)으로 바꾼다. 일반 작업은 30~60분, 대규모 렌더링은 1~2시간 안에서 계획하고 기각한 안을 포함해 피처당 최대 4개를 비교한다. 유효한 기준 자료를 재사용하고 변경안마다 영향 범위를 검증한다. 채택안을 합친 뒤 04 전체 검증을 한 번 수행한다. 피처별 필수 조건과 05의 독립 검증은 유지하며, 시간이 부족해 필수 검증을 마치지 못하면 미완료로 남긴다.

**적용 단위 변경(2026-12-26).** 새 세션에서 이미 설계한 피처도 페이즈마다 분석부터 다시 시작해 구현이 끊겼다. [개발 모드](../../rules/development-mode/README.md)는 한 피처 전체에 적용한다. 전체 설계를 마쳤으면 03 Ultra 한 번으로 남은 페이즈를 모두 구현·통합한다. 페이즈는 의존 순서와 시험·재개 지점으로 유지한다. 이후 04 Persistent에서 기준 측정과 필요한 개선을 함께 진행하고 05 Ultra에서 최종 검증한다. 기존 페이즈별 프롬프트의 실행 순서도 이 기준을 따른다.

**월드 호스팅 적용(2026-12-27).** 페이즈마다 조사와 설계를 반복하며 구현이 지연돼 [통합 기술 설계](../features/world-hosting/architecture.ko.md)에 남은 계약과 실패 조건을 모았다. H0~H2의 검증 결과를 재사용하고 [03 Ultra](../features/world-hosting/prompt.ko.md#03-ultra-통합-구현) 한 번으로 H3부터 남은 구현과 시험을 이어 간다. 통합 뒤 [04 Persistent](../features/world-hosting/development.ko.md#measure)에서 필요한 항목을 측정·개선하고 전체 05에서 최종 교차 검증한다.

**멀티 월드 강화학습 적용(2026-12-27).** 사용자가 모든 페이즈 구현을 요청해 [P0~P5](../features/multi-world-runtime/simulation-03.ko.md)를 한 번의 03 Ultra에서 통합한다. 기존 호스팅 gRPC로 Python 학습과 재투입을 검증한다. 장시간 최적화 판정은 04에서, 최종 교차 검증은 05에서 진행한다.

**강화학습 후속 예제 요청(2026-12-27).** 멀티 월드 강화학습은 [05 교차 검증](../features/multi-world-runtime/simulation-05.ko.md)으로 마무리한다. 다음에는 예제 하나로 실제 사용성을 평가할 [제안서](../features/reinforcement-learning-example/proposal.ko.md)를 먼저 작성한다. Spellimals 선정과 평가 기준은 검토안이다.

**Spellimals 강화학습 예제 개발 계획 요청(2026-12-27).** `main`에서 Spellimals 제안서를 바탕으로 [단계별 개발 계획](../features/reinforcement-learning-example/development.ko.md)과 [개발 모드별 프롬프트](../features/reinforcement-learning-example/prompt.ko.md)를 작성한다. 예제의 P0~P5 구분과 실험 예산·판정 기준은 계획에서 제안한 값이다.

**Spellimals 강화학습 예제 통합 설계(2026-12-27).** `main`에서 [02 Max 통합 설계](../features/reinforcement-learning-example/contract.ko.md)를 마쳤다. 기존 아레나와 별도로 예제에서 공개 학습 세션과 방 워커를 조합한다. 정책 추천은 읽기 전용 gRPC로 조회하고 플레이어가 적용할 때만 여정을 진행한다. [03 Ultra 한 번](../features/reinforcement-learning-example/prompt.ko.md#implementation)으로 P0~P5를 구현하고, 성능과 사용성은 후속 시험에서 평가한다.

**Reinforcement Learning Editor 개발 계획 요청(2026-12-27).** 기존 Live World와 Spellimals 학습을 분석한 [에디터 제안서](../features/reinforcement-learning-editor/proposal.ko.md)를 바탕으로 [단계별 개발 계획](../features/reinforcement-learning-editor/development.ko.md)과 [피처 전체의 모드별 프롬프트](../features/reinforcement-learning-editor/prompt.ko.md)를 작성한다. P0~P5 구분과 인수 시험·성능 목표는 계획에서 제안한 값이다.

**Reinforcement Learning Editor 통합 설계(2026-12-27).** `feat/spellimals-rl`에서 [02 Max 설계](../features/reinforcement-learning-editor/contract.ko.md)를 마쳤다. 두 세션의 같은 슬롯이 관전 화면에서 겹치고 환경 확정과 버퍼 반영 시점이 달라 [조회 모델과 증거를 분리](../features/reinforcement-learning-editor/contract.ko.md#boundary)한다. Live World의 화면 구성을 공유하고 학습 계측·제어에는 별도 로컬 gRPC를 쓴다. [03 Ultra 한 번](../features/reinforcement-learning-editor/prompt.ko.md#implementation)으로 P0~P5를 구현한다. 전송 상한과 측정 조건은 이 피처의 시험 기준이다.

## 엔진 사용법 조회

**결정(2026-12-25).** DESK WAR를 만들 때 엔진을 어떻게 쓰는지부터 막혔다. 그래서 CLI의 조회 범위를 함수에서 사용법까지 넓힌다. 메서드와 타입을 조회하고 가이드를 검색하며, 새 게임을 시작하는 안내를 둔다. 증분 빌드와 조회 캐시, 에디터와 MCP 연동은 이번 범위에서 뺀다. 구현과 제안서에서 달라진 점은 [API Document v1](../features/api-document/v1/README.md)에 있다.

**문서 구분과 설계 방향 결정(2026-12-26).** [기존 제안서](../features/api-document/v1/proposal.ko.md)와 구현 기록을 v1에 보존한다. Passage를 사례로 [v2 제안서](../features/api-document/v2/proposal.ko.md)를 작성한다. 창작자의 자연어 요구를 해석하고 합성을 선택하는 일은 작업 에이전트가 맡는다. 다양한 예제와 그 사용법을 설명하는 위키를 축적하고 기존 엔진과 CLI에서 찾을 수 있게 하는 일을 우선한다.

**제안.** [해안 가이드 초안](../features/api-document/v2/shore.ko.md)과 [검색·합성 실험](../features/api-document/v2/verification.ko.md)을 첫 사례로 삼는다. 예제 식별자, 색인 형식, 새 명령과 도입 순서는 검토안이다.

**개발 계획과 프롬프트 요청(2026-12-26).** API Document v2 제안서를 바탕으로 [단계별 개발 계획](../features/api-document/v2/development.ko.md)과 [모드별 개발 프롬프트](../features/api-document/v2/prompt.ko.md)를 작성한다. P0~P2를 한 번의 구현 회차로 묶는 방식과 Persistent의 비교 조건·실험 한도는 계획에서 제안한 값이다.

**통합 설계 요청(2026-12-27).** [01에서 재현한 Passage의 반례](../features/api-document/v2/analysis.ko.md)를 바탕으로 [02에서 P0~P2의 데이터·조회·검증·평가 계약](../features/api-document/v2/contract.ko.md)을 한 번에 정한다. 색인 형식, 예제 선정, 모델과 예산 수치는 02에서 정한 구현 기준이다. 실제 모델 실행과 비용 승인은 이번 설계 요청에 포함되지 않는다.

**통합 구현 요청(2026-12-27).** [03 구현과 검증](../features/api-document/v2/evidence.ko.md)에 맞춰 [엔진 사용법 찾기](../../rules/engine-usage/README.md)에 예제와 검증 근거를 조회하는 절차를 추가했다. 공통 함수의 호출이 모든 입력에서 실행된다고 오해하기 쉬워 호출 경로, 선택된 계획과 관측 수준을 함께 확인한다. 03의 평가 범위는 모의 제출까지다.

**절차적 텍스처 제작을 Everlight 스킬에 통합(2027-01-02).** 독립된 작업 세션에서도 동일한 도구로 재질을 만들고 검증할 수 있도록 단일 스킬에 [재질 IR 작성](../../skills/everlight/references/guides/procedural-material.md), 공간 관측, 함수 재합성, GPU 실행과 [원본 없는 재생](../../skills/everlight/references/verification/material-reconstruction.md)을 연결했다. 공통 시편은 채널 관계만 검산한다. 특정 재질의 해법을 미리 제공하지 않고 제작자가 관측과 사용자 피드백에 따라 가설과 함수를 고른다.

**텍스처 실험 마무리와 재사용 범위(2027-01-02).** 사용자는 [다섯 재질 비교](../benchmarks/composable-learning-model-capability/README.md)를 여기서 마치고 생성·평가 방법과 재사용 가능한 함수만 엔진 기반으로 제공하기로 했다. [텍스처 함수 선택과 재합성](../../skills/everlight/references/patterns/material-composition.md), [관측 프로파일](../../skills/everlight/references/guides/spatial-analysis.md), [사용자 피드백 반영](../../skills/everlight/references/guides/composable-learning.md)을 기존 Everlight 스킬에 남겼다. 원본 이미지·완성 재질·평가 순위는 기본 라이브러리에서 제외한다. 판정 당시의 고정 배포본과 이후의 함수 라이브러리를 구분한다.

**스킬 개발과 검증 요청(2026-12-27).** [04A 행동 기록](../features/api-document/v2/discovery.ko.md)에서 에이전트가 도움말 이후 예제 조회로 이어가지 않았다. [엔진 사용법 찾기](../../rules/engine-usage/README.md)에 단일 [Everlight 스킬](../../skills/everlight/SKILL.md)을 연결했다. 단서에 따라 가이드·API·예제에서 시작하며 기존 CLI의 상세 결과는 필요한 범위로 요약한다. [검증 기록](../features/engine-skills/validation.ko.md)에서 스킬 발견, 과제 실행과 비교 효과를 구분한다.

**가이드 검색과 제작 노하우 결정(2026-12-29).** 가이드 검색이 언어 간 자동 변환을 지원하지 않아 [엔진 사용법 찾기](../../rules/engine-usage/README.md)와 Everlight 스킬에서 짧은 영어 기술어를 먼저 쓴다. [VAST WILDERNESS](../guides/rendering/wilderness.ko.md)의 배치·최적화 판단 기준은 필요한 메모에서 골라 읽고, 공용 API와 장면 전용 정책, 기록 장치 제출과 실기 측정을 구분한다.

**BASALT REACH 제작 경험 반영(2026-12-29).** 제작 에이전트가 추가로 소스를 확인해야 했던 셰이더 입출력과 부분 전송을 [D22 가이드](../guides/rendering/basalt.ko.md)와 단일 Everlight 스킬에 연결했다. CLI에서 같은 장면의 고정·회전·횡단 제출을 조회한다. 저장된 실기 간격·픽셀 검산과 새 기록 장치 제출을 구분하며 자동 연결 분석은 [후속 제안](../features/engine-skills/basalt-reach-proposal.ko.md)에 둔다.

**남은 결정.** `api`가 `function`의 내용을 모두 포함한다. `function` 명령을 없앨지는 정하지 않았다.

## 렌더링 분석에서 확인한 내용

2026-12-25에 제안서를 헌법과 코드에 대조한 결과다. 결정이 아니라 설계할 때 참고할 자료다.

- **렌더링 경로가 다섯 개다.** Three.js [WebGPU 렌더러](../../src/three/renderer.ts)(WebGL 2 대체 경로 포함)와 [WebGL 장면 렌더러](../../packages/scene/src/scene.ts), 직접 작성한 [Polar Relay](../../examples/studio/polar-relay/renderer.ts), [Meridian](../../examples/studio/meridian/main.ts), [지형 변형 실험실](../../examples/studio/deformation/render.ts)이다.
- **렌더 그래프는 일부 작업만 관리한다.** [그래프](../../packages/scene/src/render-graph.ts)는 의존성, 순환, 자원 재사용을 다룬다. 그림자, 하늘, 반사와 구름 계산은 그래프 밖에서 실행된다. 하늘과 반사가 같은 텍스처를 덮어써 [구름이 사라진 사례](../guides/studies/rendering/sky-views.ko.md)가 있다.
- **데모 전용 설정이 많다.** [월드 스키마](../../packages/engine/src/world.ts)의 `render.passes`에 켜고 끄는 설정이 41개 있다. 기능 계약이 필요한 근거다.
- **Field는 아직 2차원 스칼라 격자다.** [현재 Field](../../packages/engine/src/field/scalar.ts)로는 바람 벡터나 3차원 밀도를 표현하지 못한다.
- **그리기 호출을 줄여도 빨라지지 않을 수 있다.** [Romsdalen 실측](../../examples/studio/docs/REALTIME.md)에서 GPU 메시릿은 강둑의 호출을 176회에서 75회로 줄였지만 이동 시간의 중앙값은 28.65ms에서 30.25ms로 늘었다.

### 아직 정하지 않은 것

- **월드와 렌더러의 경계** — 제안서는 FFT 파도를 13.1절에서는 월드에, 13.2절에서는 렌더러에 둔다. 바다와 바람은 월드에, 그리는 방법은 렌더러에 두자고 제안했다.
- **Field의 범위** — 렌더링 전용으로 둘지, 물리·AI·게임 규칙도 함께 쓰는 개념으로 둘지 정해야 한다. 헌법에 따라 공통 개념으로 두자고 제안했다.
- **이전 프레임에 의존하는 기능의 재현** — TAA와 분할 갱신을 쓰면서도 지정한 프레임을 똑같이 촬영하는 규칙이 필요하다.
- **Three.js의 역할** — 처음에는 백엔드로 쓰자고 제안했다.
- **첫 구현** — 새 렌더링 패키지에서 구름으로 기능 계약을 시험하자고 제안했다. 데모와 화면이 같아야 한다는 조건은 두지 않는다.

### 거둔 의견

다시 제안하지 않도록 남긴다.

- 제안서가 기존 구현을 모르고 렌더러를 새로 만든다고 가정했다는 평가
- `REALTIME.md`의 172개 항목에 제안서를 맞추자는 의견
- 새 렌더러의 성공 기준을 데모와 같은 화면으로 두자는 의견
- WebGPU만 지원하자는 의견
