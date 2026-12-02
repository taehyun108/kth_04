# CLAUDE.md

@AGENTS.md

위 `AGENTS.md`의 규칙이 기본이다. 아래는 Claude Code에서만 추가로 적용하는 내용이다.

## 먼저 읽을 문서

1. `DESIGN.md` — 결정 사항(Q1~Q27), 확인된 사실, 아키텍처, 가드레일
2. `PLAN.md` — 단계별 계획과 완료 조건, 사용자가 직접 할 일

## 작업 방식

- 사용자에게는 한국어로 답한다.
- 결정은 `DESIGN.md`의 표가 기준이다. 표와 다르게 하려면 먼저 사용자에게 묻고, 합의되면 `DESIGN.md`를 같이 고친다.
- 한 번에 `PLAN.md`의 한 단계만 진행한다. 단계가 끝나면 체크박스와 "진행 기록"을 갱신한다.
- 모델 선택은 아직 미정이다(`PLAN.md` 3단계의 시험으로 정함). 모델 이름을 코드에 박지 말고 설정으로 뺀다.
- 외부 서비스 정보(모델 목록, 한도, 약관)는 바뀔 수 있다. 구현 중 쓸 때는 다시 확인하고, 확인하지 못했으면 "미확인"이라고 적는다.
- 실제 키가 필요한 시험(NVIDIA, OpenAlex)은 사용자가 `.env.local`에 키를 넣은 뒤에만 한다. 키를 대신 발급받거나 사용자 이메일을 외부에 보내지 않는다. 저장소는 GitHub Private이지만 키는 커밋하지 않는다.

## 환경 메모

- 이 세션은 클라우드 컨테이너다. skills.sh는 네트워크 정책으로 막혀 있어 `npx skills find`가 동작하지 않는다. 스킬 검색은 웹 검색으로 한다.
- `npx skills add`로 스킬 설치는 된다(GitHub 접근 가능).
- 컨테이너는 임시이므로 작업은 커밋하고 `claude/compassionate-dijkstra-p802aw` 브랜치에 푸시한다. 다른 브랜치로 푸시하지 않는다. 사용자가 요청하지 않으면 PR을 만들지 않는다.
- Playwright와 Chromium이 미리 설치되어 있다. 다시 설치하지 않는다. E2E는 `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npm run test:e2e`로 돌린다.
- 환경 `논문분석`의 네트워크 허용 목록에 `arxiv.org`, `export.arxiv.org`를 추가했다(사용자 승인, 2026-12-01). Node의 `fetch`는 프록시를 쓰지 않으므로 컨테이너에서는 `NODE_USE_ENV_PROXY=1`을 붙인다 (예: `NODE_USE_ENV_PROXY=1 npm run fetch:papers`). 일반 PC에서는 필요 없다.

## 커밋

- 메시지는 영어, 한 줄 요약 + 필요하면 본문. 단계 번호를 앞에 붙인다 (예: `step1: extract page text with pdf.js`).
- 비밀 값이나 `data/` 내용이 스테이징되지 않았는지 `git status`로 확인하고 커밋한다.
