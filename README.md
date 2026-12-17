# ERD Studio

오프라인 ERD 편집기. Tauri 2(Rust) + React 19 + TypeScript로 만들고 Windows·macOS에 배포한다.

> **English** — ERD Studio is an offline desktop ERD (entity-relationship diagram) editor for MySQL, using Barker notation. You draw tables, columns and relationships on a canvas, save them as `.erd.json` project files, and export MySQL DDL or PNG images. It runs fully offline; only the optional SQL/JSON import and the agent chat go through the user's own Claude Code. Licensed under the [MIT License](LICENSE). See [Code signing policy](#code-signing-policy) and [Privacy](#privacy).

- 기준 DBMS: MySQL
- 표기법: 바커(Barker)
- 원칙: 앱(화면)은 네트워크를 쓰지 않고, 앱 권한은 필요한 만큼만 연다

## 개발 환경

| 도구    | 버전                                | 비고                                 |
| ------- | ----------------------------------- | ------------------------------------ |
| Node.js | 24                                  | npm 사용                             |
| Rust    | stable (1.92 이상)                  | [rustup](https://rustup.rs)으로 설치 |
| macOS   | Xcode Command Line Tools            | `xcode-select --install`             |
| Windows | Microsoft C++ Build Tools, WebView2 | WebView2는 Windows 10·11에 기본 포함 |

macOS 설치 파일은 Mac에서만 만들 수 있다. Windows 설치 파일은 Windows에서 만들거나, Mac에서 `cargo-xwin`으로 교차 빌드한다 (아래 "배포" 참고).

## 명령

```bash
npm install            # 의존성 설치
npm run tauri dev      # 개발 실행 (창이 뜬다)
npm run tauri build    # 설치 파일 생성 → src-tauri/target/release/bundle/

npm run check          # 화면 코드 검사: lint, 타입, 테스트, 포맷
npm run rust:check     # Rust 검사: fmt, clippy, 테스트
cd src-tauri && cargo deny check   # Rust 의존성 취약점·라이선스 점검 (cargo install cargo-deny 필요)
```

## 배포

main에 push하면 CI가 검사를 통과한 뒤 설치 파일을 만들어 GitHub Releases의 [`latest`](https://github.com/toughmon/erd-studio/releases/tag/latest)에 덮어 올린다 (10~20분). `v*` 태그를 push하면 그 이름의 릴리스를 따로 만든다.

빌드마다 버전이 올라간다: main push는 `<package.json의 주.부>.<CI 실행 번호>`(예: `0.2.38`), `v*` 태그는 태그 버전(package.json 버전과 같아야 한다). 앱 상태 표시줄 오른쪽에 `v버전 · 커밋`이 보인다. 설치 스크립트는 설치 전후 버전을 보여 주고, 앱이 닫히지 않거나 예전 버전이 그대로 남으면 크게 실패를 알린다.

팀원에게는 파일 대신 설치 명령을 준다. 명령으로 받은 파일에는 "인터넷에서 받은 파일" 표시가 붙지 않아, Apple 공증·Windows 코드 서명이 없어도 "열지 않음"·SmartScreen 경고가 뜨지 않는다. 같은 명령을 다시 실행하면 최신 버전으로 바뀐다.

```bash
# macOS (터미널)
curl -fsSL https://raw.githubusercontent.com/toughmon/erd-studio/main/scripts/install-mac.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/toughmon/erd-studio/main/scripts/install-windows.ps1 | iex
```

이 명령은 OS의 다운로드 검사를 거치지 않으므로, 이 저장소와 main에 push할 수 있는 사람을 믿는다는 전제다. 브라우저·메신저로 DMG를 받으면 macOS에서 "열지 않음"이 뜨는데, 이때는 시스템 설정 → 개인정보 보호 및 보안 → "그래도 열기"로 연다.

로컬에서 직접 만들 때:

```bash
# macOS 유니버설 DMG (인텔·애플 실리콘)
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run tauri build -- --target universal-apple-darwin --bundles dmg

# Mac에서 Windows 설치 파일 (처음 한 번 MSVC 라이브러리 약 2GB를 내려받는다)
rustup target add x86_64-pc-windows-msvc
brew install nsis llvm lld && cargo install --locked cargo-xwin
PATH="$(brew --prefix llvm)/bin:$(brew --prefix lld)/bin:$PATH" \
  npm run tauri build -- --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis
```

## 폴더 구조

```text
├─ src/                      # 화면 (React)
│  ├─ app/                   # 레이아웃, 툴바, 상태 표시줄
│  ├─ canvas/                # 캔버스 (React Flow)
│  ├─ panels/                # 테이블 목록, 속성 패널
│  ├─ model/                 # 문서 상태(zustand)
│  ├─ i18n/                  # 화면 문구 (ko.ts가 기준, en.ts는 같은 키를 모두 채운다)
│  ├─ lib/ipc.ts             # Rust 커맨드 호출은 모두 여기를 거친다
│  └─ bindings/              # [생성 파일] Rust 모델에서 만든 TypeScript 타입
├─ src-tauri/                # 앱 코어 (Rust)
│  ├─ src/model.rs           # ERD 문서 모델 (erd-schema v1) — 타입의 단일 기준
│  ├─ src/validate.rs        # 외부에서 들어온 문서 검증
│  ├─ src/files.rs           # 파일 크기 제한, 확장자 확인, 인코딩 변환(EUC-KR 등)
│  ├─ src/commands.rs        # 화면에서 호출하는 IPC 커맨드
│  ├─ src/i18n.rs            # 대화상자·메뉴·오류 문구의 언어 (tr!, pick)
│  ├─ capabilities/main.json # 화면에 허용한 권한 목록
│  ├─ tauri.conf.json        # CSP, 창, 번들 설정
│  └─ deny.toml              # 의존성 점검 규칙
├─ schema/erd-schema.v1.json # [생성 파일] JSON 가져오기·ACP 결과 형식 (외부 공개용)
└─ fixtures/json/            # 테스트용 예제 문서 (쇼핑몰 7개 테이블)
```

### 생성 파일

`src/bindings/*.ts`와 `schema/erd-schema.v1.json`은 `src-tauri/src/model.rs`에서 만들어진다. 직접 고치지 말고 `model.rs`를 고친 뒤 `cd src-tauri && cargo test`를 실행한다. CI는 생성 파일이 최신인지 확인한다.

## 화면 언어 (한국어 / English)

툴바와 시작 화면의 **한 | EN** 버튼으로 바꾼다. 고른 언어는 이 PC에 기억하고, 처음에는 OS 언어를 따른다(한국어가 아니면 영어).

- 화면 문구는 `src/i18n/ko.ts`(기준)와 `en.ts`에 있다. 컴포넌트는 `useT()`, 스토어·액션처럼 컴포넌트 밖에서는 `tr()`로 읽는다. 값이 바뀌는 문구는 함수로 둔다(`tables: (n) => ...`).
- 새 문구는 `ko.ts`에 넣고 `en.ts`에도 채운다. 빠지면 타입 검사가, 영어 문구에 한글이 섞이면 `i18n.test.ts`가 잡는다.
- Rust 쪽(파일 대화상자, 창 닫기 확인, macOS 메뉴, 오류·검증 메시지, 에이전트 적용 내역)은 화면이 `set_locale`로 알려 준 언어를 쓴다. `tr!("한국어 {x}", "English {x}")`, `pick("한국어", "English")`.
- 문서 내용(테이블 이름·논리명·코멘트)은 번역하지 않는다. 에이전트는 요청을 쓴 언어로 답한다.

## 보안 규칙

1. **네트워크·셸 플러그인을 넣지 않는다.** `http`, `shell`, `opener` 등. 화면의 CSP는 `connect-src`를 IPC로만 허용한다. 외부 프로세스는 ACP 에이전트(가져오기·에이전트 대화)만, Rust에 고정된 명령으로 실행한다.
2. **새 Rust 커맨드는 두 곳에 등록해야 호출된다.** `src-tauri/build.rs`의 커맨드 목록과 `capabilities/main.json`의 `allow-<커맨드명>` 권한. 권한 추가는 보안 검토를 거친다.
3. **화면이 파일 경로를 넘기지 않는다.** 파일은 Rust가 OS 대화상자로 직접 받은 경로만 읽고 쓰며, `files.rs`의 크기 제한(20MB)과 확장자 확인을 거친다.
4. **HTML 문자열을 DOM에 넣지 않는다.** `dangerouslySetInnerHTML`, `innerHTML` 등은 ESLint가 막는다. 테이블명·코멘트는 항상 텍스트로 렌더링한다.
5. **외부에서 들어온 문서는 검증 후 반영한다.** 파일 열기, JSON 가져오기, ACP 에이전트 결과 모두 `validate.rs`를 통과해야 화면 상태(`loadDocument`)에 들어간다. 에이전트 대화의 편집 명령도 하나씩 적용한 뒤 검증을 통과해야 반영된다.
6. **의존성은 꼭 필요한 것만 추가한다.** CI가 `npm audit`와 `cargo deny`로 취약점·라이선스를 점검한다.

참고: Tauri의 `freezePrototype`(Object.prototype 동결)은 React Flow가 쓰는 d3-color와 충돌해 화면이 뜨지 않으므로 끄고 있다.

## ACP 연동 (SQL·JSON 가져오기)

SQL 스크립트·JSON으로 ERD를 만드는 작업은 ACP(Agent Client Protocol v1)로 Claude Code에 맡긴다. 앱(Rust)이 ACP 클라이언트다. 코드는 `src-tauri/src/acp/`.

```text
화면(WebView) ──IPC──▶ Rust 코어 ──stdio JSON-RPC (ACP v1)──▶ claude-agent-acp ──▶ Anthropic API
     ▲                    │
     └── loadDocument ◀── validate.rs ◀── 에이전트 답 (erd-schema v1 JSON)
```

1. 사용자가 SQL·JSON을 붙여 넣거나 파일을 고른다. 파일은 Rust가 대화상자로 받아 읽고 UTF-8로 바꾼다. 원문은 256KB까지.
2. Rust가 에이전트를 실행하고 `initialize` → `session/new` → `session/prompt` 순서로 원문과 출력 형식(`schema/erd-schema.v1.json`)을 넘긴다.
3. 답에서 JSON을 꺼내 `validate.rs`로 검증한다. 문제가 있으면 같은 세션에서 한 번 고쳐 달라고 요청하고, 그래도 안 되면 오류를 보여 준다.
4. 진행 상황은 Tauri Channel로 화면에 보내며, 화면에서 취소할 수 있다.

**사용 조건 (사용자 PC)**

- Claude Code가 설치돼 있고 로그인돼 있어야 한다 (터미널에서 `claude` 실행 → 로그인).
- 어댑터: `claude-agent-acp`가 PATH에 있으면 그것을 쓰고, 없으면 `npx --yes @agentclientprotocol/claude-agent-acp@0.113.0`(버전 고정)을 실행한다. npx를 쓰려면 Node.js 22 이상이 필요하고, 처음 한 번 npm에서 내려받는다. 여러 PC에 배포할 때는 어댑터를 미리 설치해 두는 것을 권장한다.
- macOS에서 Finder로 연 앱은 셸 PATH를 모르므로, 로그인 셸에 PATH만 물어 에이전트 실행에 쓴다.

**보안 장치**

- 실행 명령·인자·환경 변수는 Rust에 고정돼 있다. 화면은 원문 텍스트와 종류(sql/json)만 넘긴다.
- 에이전트에게 파일·터미널 기능을 주지 않고(`clientCapabilities` 모두 false), 도구 사용 권한 요청은 모두 "이번만 거절"로 답한다. "항상 거절"은 에이전트 설정 파일에 기록될 수 있어 쓰지 않는다.
- 변환에는 도구가 필요 없으므로, 에이전트가 도구를 쓰려 하면(권한 요청 없이 실행되는 읽기 도구 포함) 즉시 취소하고 가져오기를 실패로 끝낸다. 입력에 숨긴 지시문으로 로컬 파일 내용이 결과에 섞이는 것을 막는다.
- 작업 폴더는 매번 새로 만든 빈 임시 폴더이며 끝나면 지운다. MCP 서버는 넘기지 않는다.
- 원문은 지시문 안에서 경계 문자열로 감싸고 "데이터로만 다루라"고 지시한다(프롬프트 주입 완화). 결과는 어떤 경우에도 `validate.rs`를 통과해야 반영된다.
- 끝나면 stdin을 닫고, 2초 안에 끝나지 않으면 프로세스 그룹째 종료한다.

**외부 전송**: 원문(스키마)은 Claude Code를 거쳐 Anthropic 서버로 전송된다. "완전 오프라인" 원칙의 예외이므로 가져오기 창에 안내를 띄운다. 외부로 보내도 되는 스키마인지 확인하고 쓴다. 사용자의 Claude Code 설정(`~/.claude`)은 어댑터가 그대로 읽으므로, 조직에 배포할 때는 관리형 설정으로 도구·MCP를 제한하는 것을 검토한다.

**테스트**: `src-tauri/src/acp/testdata/fake_agent.mjs`는 모델 없이 ACP 규약만 흉내 내는 가짜 에이전트다. `cargo test`가 Node로 실행해 정상 변환, 권한 거절, 재요청, 로그인 오류, 비정상 종료, 취소를 확인한다 (Node가 없으면 건너뛴다).

## 에이전트 대화 (모델 실시간 수정)

편집 화면 오른쪽의 **에이전트** 패널(툴바 버튼 또는 `⌘K`/`Ctrl+K`)에서 말로 모델 수정을 요청한다. 예: "회원 테이블에 탈퇴일시 컬럼 추가해 줘", "이 테이블을 식별 관계로 바꿔 줘"(선택한 테이블을 가리킨다). 가져오기와 같은 ACP 연결·계정·보안 장치를 쓴다. 코드는 `src-tauri/src/acp/chat.rs`(세션·스트리밍), `src-tauri/src/acp/ops.rs`(편집 명령), `src/agent/`(화면).

````text
화면 ──agent_chat(요청, 지금 문서)──▶ Rust ──session/prompt──▶ Claude Code
  ▲                                     │ 답을 받는 대로 줄 단위로 읽어
  └──── Channel: 바뀐 문서·적용 내역 ◀── ```ops 블록의 명령 한 줄 → ops::apply → validate
````

1. 첫 요청에서 에이전트를 실행하고 세션을 만든다. 세션은 요청 사이에 유지해 대화가 이어진다 ("새 대화", 다른 문서 열기, 계정 변경 시 끝낸다).
2. 요청마다 사용자 요청·선택한 테이블과, 지난 요청 이후 바뀌었을 때만 지금 문서(좌표·메모 제외)를 보낸다.
3. 에이전트는 문서 전체 대신 편집 명령(`add_table`, `update_column`, `add_relationship` 등)을 한 줄에 하나씩 쓴다. Rust는 줄이 끝날 때마다 문서 사본에 적용하고 `validate`를 통과한 것만 반영해 화면에 보낸다. 캔버스가 실시간으로 바뀌고, 새 테이블은 관련 테이블 옆에 자리를 잡는다.
4. 실패한 명령은 이유와 함께 같은 세션에서 한 번 고쳐 달라고 요청한다.
5. 요청 하나는 되돌리기 한 번으로 묶인다. 진행 중에는 직접 편집·자동 저장을 멈춘다. 멈추기를 누르면 그때까지 적용한 변경은 남는다.
6. 에이전트는 좌표를 모르므로 카드는 `place_table`(다른 테이블의 왼쪽·오른쪽·위·아래)로 옮기고, `add_note`로 메모를 남긴다.
7. 15분 동안 요청이 없으면 에이전트 프로세스를 정리한다. 다음 요청은 새 세션으로 시작한다(대화 기록은 화면에 남는다).
8. 창이 1600px보다 넓으면 속성 패널과 에이전트 패널을 나란히 보여 준다.

**보안 장치** (가져오기와 같다): 파일·터미널 기능 없음, 빈 임시 작업 폴더, MCP 서버 없음. 에이전트가 도구를 쓰려 하면 그 즉시 턴을 취소하고 **그 요청의 변경을 통째로 되돌린다**. 문서 내용은 경계 문자열로 감싸 데이터로만 다루게 한다. 요청은 16KB, 문서는 256KB, 한 요청의 명령은 2,000개까지.

**외부 전송**: 요청과 문서의 테이블 구조(이름·타입·설명)가 Anthropic 서버로 전송된다. 패널에 안내를 띄운다.

**테스트**: `fake_agent.mjs`의 `chat`·`chat-tool` 모드로 실시간 적용, 실패 명령 재요청, 세션 유지, 도구 사용 중단을 확인한다. 실제 Claude Code로 확인하려면 `cd src-tauri && cargo test real_agent -- --ignored --nocapture` (로그인·사용량 필요).

## Code signing policy

Windows installers of ERD Studio are signed for free through SignPath.

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- Signed artifacts are built only by the GitHub Actions workflow in this repository ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) from the source in this repository.
- Every signing request is approved manually by an approver.
- The product name in signed binaries is always "ERD Studio".

Team roles:

| Role                     | Members                                 |
| ------------------------ | --------------------------------------- |
| Committers and reviewers | [toughmon](https://github.com/toughmon) |
| Approvers                | [toughmon](https://github.com/toughmon) |

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

The two features below send data only when the user runs them:

- **SQL / JSON import**: the schema text the user pastes or opens is sent through the user's own Claude Code installation to Anthropic. The import dialog says so before sending.
- **Agent chat**: the user's request and the table structure of the open document (names, types, descriptions) are sent the same way.

If the ACP adapter (`claude-agent-acp`) is not installed, the first use of either feature downloads it from the npm registry with `npx`.

These requests are governed by the user's own Claude Code account and [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy). Without Claude Code installed, both features are unavailable and nothing is sent. All other features work offline and keep files on the user's computer.

## License

[MIT](LICENSE)
