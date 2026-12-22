# 공유 인벤토리

Node.js 24에서 저장소 루트의 `npm run demo:context`를 실행하고 `artifacts/reactive-context/demo/index.html`을 연다. HTML 하나에 예제와 자원이 들어 있다. 별도 서버나 번역 서비스는 필요 없다. `OUT`으로 출력 디렉터리를 바꿀 수 있다.

1. 상단의 **−**를 누른다. 철검 수량이 2개에서 1개로 바뀌고 영어 문장이 *1 item left*가 된다.
2. **미리보기 2** 아래 조절 버튼을 열고 표시 언어를 English, 테마를 밝게, 글자 크기를 150%로 선택해 **한 번에 적용**한다. 다른 두 화면은 유지된다.
3. **플레이**의 세부 설정에서 음성 언어를 한국어, 자막 언어를 일본어로 바꾼다. 표시 언어를 영어로 바꿔도 Equip 버튼을 누르면 한국어 음성과 일본어 자막이 나온다. 재생 중인 클립은 끝까지 유지된다.
4. Tab으로 표시 언어 선택기 다음의 장착 버튼에 포커스를 두고 Enter로 한 번 장착한다. 일시정지 중에는 표현 설정만 바꿀 수 있다. 초기화는 수량과 화면 설정, 표시한 장착 횟수를 되돌린다.

## 원본과 실행 경계

- [원문](source.ts)과 [대응표 및 번역](catalog.json)은 같은 영구 ID를 공유한다. [선언](declaration.ts)은 표시·음성·자막 언어, 입력 안내와 자원 선택을 합성한다. [실행](inventory.ts)은 Forge 게임 하나에 연결한다. 한 화면의 장착도 이 예제에서는 같은 게임에 전달된다. 편집기의 격리된 미리보기에는 이 입력 연결이 없다.
- 이 저장소에서 [SVG 철검과 문양](sword.ts)을 작성했다. 그림은 언어에 따른 각인과 간소화 버전을 포함한다. 외부 이미지를 가져오지 않는다.
- [글꼴 후보](main.ts)는 기기에 설치된 Apple SD Gothic Neo, Arial, Hiragino Sans, Geeza Pro 등을 이름으로 찾는다. 실패하면 시스템 글꼴을 사용한다. 글꼴 파일을 복제하거나 배포하지 않는다.
- macOS용 [빌드](build.mjs)는 `say`로 예제 자막 5개를 Yuna, Samantha, Kyoko, Anna, Majed로 로컬 합성한다. 이 결과와 음성을 포함한 HTML은 개인 로컬 검증용으로만 사용한다. 저장소·공개 패키지에 음성 파일을 넣지 않는다. 별도 배포에는 사용 권한이 있는 클립을 지정한다.
- `VOICE_DIR`에 `ko-KR.wav`, `en-US.wav`, `ja-JP.wav`, `de-DE.wav`, `ar-EG.wav`를 제공해 로컬 합성을 대체할 수 있다. `npm run demo:context -- --text-only` 또는 음성 폴더가 없는 비 macOS 환경은 자막 미리보기다. 음성 검사를 통과하려면 실제 클립이 필요하다.

## 재현

`npm run test:context`로 인벤토리 9개 시나리오와 Impact 비교를 실행한다. `OUT=artifacts/reactive-context/browser npm run test:context:browser`는 배포용 HTML과 검사용 HTML을 별도로 빌드하고 새 Chrome 프로필에서 입력, 접근성 트리, 글자 경계, 지연·실패와 재생 수명을 검사한다. 브라우저 경로는 `CHROMIUM_PATH`로 선택한다. `browser.json`과 전환 전·중·후 PNG가 출력된다. [전체 검증 기록](../../docs/implementation/reactive-context-progress.ko.md)에서 사용한 환경과 결과를 확인할 수 있다.

음성 파일이 없는 기기에서는 아래 명령으로 자막 전용 배포본을 따로 검사할 수 있다. 이 경우 로컬 음성을 합성하지 않는다. 영어 화면에서 Tab과 Enter로 장착하면 일본어 자막이 나오고 장착 횟수는 1이 된다. 이 시험은 전체 브라우저 검사에도 포함된다.

```sh
OUT=artifacts/reactive-context/captions node --test --test-name-pattern=text-only tests/context-browser.mjs
```

같은 입력을 소프트웨어 렌더링으로 다시 검사하려면 별도 출력 디렉터리를 지정한다. `SOFTWARE_GPU=1`에서는 Chrome이 SwiftShader와 소프트웨어 Canvas 경로를 실제로 선택했는지 확인한다. 기본 실행은 브라우저가 고른 경로를 사용한다. 각 `browser.json`의 `environment.gpu`와 `environment.canvas`를 보고 실행 환경을 구별한다.

```sh
SOFTWARE_GPU=1 OUT=artifacts/reactive-context/software npm run test:context:browser
```

두 실행을 비교할 때는 같은 소스와 Chrome에서 같은 다섯 클립을 사용한다. 앞선 기본 실행이 출력한 `Local speech` 경로를 두 번째 실행의 `VOICE_DIR`로 지정하면 다시 합성하지 않는다. 아래 검사는 두 HTML과 컨텍스트 문서가 일치하는지 먼저 확인한다. 이후 15개 화면의 문구·줄바꿈·버전, 접근성 이름, 소리와 자막, 입력 영역을 대조한다. 버튼과 입력 영역은 차이가 1 CSS px 미만이어야 한다.

```sh
node tests/context-browser-compare.mjs artifacts/reactive-context/browser artifacts/reactive-context/software
```
