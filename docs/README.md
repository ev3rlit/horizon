# Everlight 문서

모든 구현과 절차는 [설계 헌법](../rules/constitution/README.md)을 따릅니다. 엔진을 처음 사용한다면 [새 게임 시작하기](guides/start.ko.md)를 따라 작은 게임을 하나 만든 뒤 [함수 합성으로 게임 만들기](guides/language/composition.ko.md)를 읽으세요.

| 폴더 | 담는 내용 |
| --- | --- |
| [guides](guides/README.md) | 엔진의 구조와 사용법, 실험과 분석을 모은 위키 |
| [ideas](ideas/README.md) | 개발 여부를 아직 정하지 않은 아이디어 |
| [features](features/README.md) | 개발하기로 한 피처의 제안서, 설계, 진행 기록 |
| [benchmarks](benchmarks/README.md) | 같은 조건에서 모델·도구·제작 방법을 비교하는 실험과 회차별 결과 |
| [개선 사항](improvements/README.md) | 사용 중 드러난 품질 문제와 개선 여부를 확인할 기준 |
| [roadmap](roadmap/README.md) | 장기 방향과 단계 |
| [records](records/README.md) | 릴리스와 지난 버전의 검증, 엔진 개발 기록 |

아래 폴더에는 문서가 참조하는 자료가 있습니다.

| 폴더 | 담는 내용 |
| --- | --- |
| [schemas](schemas/) | `npm run schema`가 생성하는 JSON 스키마. 직접 편집하지 않습니다. |
| [measurements](measurements/) | 측정 원본 |
| [references](references/README.md) | 참고 사진과 비교용 월드 |
| [stills](stills/) | 문서에 쓰는 이미지 |

## 새 문서를 둘 위치

| 문서가 답하는 질문 | 위치 |
| --- | --- |
| 지금 엔진이 어떻게 동작하고 어떻게 쓰는가 | `guides/<주제>/` |
| 이런 기능을 만들면 어떨까 | `ideas/<아이디어>/` |
| 이 피처를 어떻게 만들고 어디까지 했는가 | `features/<피처>/` |
| 무엇을 고정하고 어떤 차이를 측정했는가 | `benchmarks/<실험 주제>/` |
| 반복해서 조정하거나 우회해야 하는 문제는 무엇인가 | `improvements/<주제>/` |
| 앞으로 어디로 갈 것인가 | `roadmap/` |
| 그때 무엇을 확인하고 배포했는가 | `records/` |

- `docs/`에는 이 파일만 둡니다. 문서를 추가하면 해당 폴더의 목차에도 연결합니다.
- 피처 폴더는 `README.md`에서 시작합니다. 필요에 따라 `proposal`(제안), `design`(설계), `development`(완료 기준), `prompt`(개발 지시), `progress`(진행 기록)를 둡니다.
- 피처가 완성되면 사용법은 `guides/`에 쓰고 개발 과정은 `features/`에 남깁니다.
- 파일 위치와 링크는 `node --import tsx --test tests/docs.test.ts`로 검사합니다.
