# 정규화된 모델 IR

[합성 규칙](composition-algebra.ko.md) · [컴파일러](compiler-and-runtime.ko.md)

## 원본, 의미, 실행을 따로 보관한다

| 표현 | 필수 내용 | 포함하지 않을 것 |
| --- | --- | --- |
| 편집 원본 | 파일과 버전, 원본 경로, 주석, 조각, 파생·교체 이력, 표시 순서 | 실행 중 상태 |
| 의미 IR | 타입과 필드, 컴포넌트, 스키마, 템플릿, 생성 선언, 관계, 제약, 식, 질의, 연산, 규칙, 정책, 버전이 고정된 의존성 | 메모리 주소, JS 함수, GPU 핸들 |
| 출처 대응표 | 의미 ID별 원본 위치, 이전 정의와 확장 경로, 인스턴스별 값의 공급처 | 게임 실행 의미에 영향을 주는 경로 의존성 |
| 실행 계획 | 필드·관계별 저장 위치, 인덱스, 계산 순서, 접근 범위, 구독과 무효화 조건 | 사용자 원본에 저장할 물리 슬롯 번호 |

예를 들어 [Encounter](examples/character/encounter.ts)에서 `compileGame(encounter).sourceOf(ref('Rowan', 'Health', 'current'))`를 조회하면 다음 결과를 얻는다. Health가 필드를 정의했고 Elite가 150을 정했으며 Rowan이 120으로 교체했다.

```json
{
  "ref": { "kind": "ref", "entity": "Rowan", "component": "Health", "path": ["current"] },
  "definition": ["types", "Health", "fields", "current"],
  "placement": ["entities", 0],
  "bases": ["Character", "Elite", "Rowan"],
  "inputs": [
    ["templates", "Elite", "values", "Health", "current"],
    ["entities", 0, "values", "Health", "current"]
  ]
}
```

위 경로는 current 한 필드의 예시다. 여러 선언을 합성한 개체는 필드별 출처와 모든 기반 참조를 그래프로 보존한다. 의미 IR을 펼치기 전에 참조를 기록한다. 이미 펼쳐진 기존 문서에서 알 수 없는 출처는 추측하지 않는다. 기반 합성의 순환은 거부하고 관계 그래프의 순환은 관계 정책으로 판단한다.

`plan.fields('Rowan')`은 출처와 타입, 지정한 초기값을 보여 준다. 현재값은 `run.value(ref('Rowan', 'Health', 'current'))`로 조회한다. [배치 순서를 바꾸는 시험](../../../tests/composition-entity-state.test.ts)은 원본의 배열 인덱스가 달라져도 같은 개체의 값과 사건이 일치하는지 검사한다.

## 정규화 규칙

중복 키를 파싱 단계에서 거절한다. 스키마의 독립 항목은 안정적인 심볼 순서로 정규화하고 시퀀스, 배열과 명시한 정렬 우선순위는 유지한다. 숫자 교환에서 음수 0과 0의 처리, 정수 정밀도, 부재와 null의 차이를 문서화한다. 의미 비교에서 파일 위치와 레이아웃을 제외한다. 의존 패키지의 ID와 버전은 포함한다.

형식 버전, 사용자 모델 버전, 런타임 저장 버전은 독립적이다. 실행기에서 재현 가능한 선언과 참조만 IR에 넣는다. 편집기는 출처가 여러 개인 필드에 대해 원본 조각 편집과 지역 재정의를 명시적으로 구별한다.
