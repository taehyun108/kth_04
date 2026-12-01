# Paper Lens (paper-analyzer)

논문 PDF를 올리면 초록·서론·실험방법·측정방법·결과·향후 연구를 한국어로 정리하는 개인용 웹 앱입니다.
설계와 계획은 저장소 루트의 `DESIGN.md`, `PLAN.md`를 보세요.

## 준비

- Node.js 22 이상 (`node -v`)
- `.env.example`을 `.env.local`로 복사해 키를 채웁니다. `.env.local`은 Git에 올리지 않습니다.

```bash
cp .env.example .env.local
npm install
npm run dev
```

## 명령

| 명령 | 설명 |
|------|------|
| `npm run dev` | 개발 서버 (http://localhost:3000) |
| `npm run build` | 프로덕션 빌드 |
| `npm run lint` | ESLint |
| `npm run typecheck` | 타입 검사 |
| `npm test` | 단위 테스트 (vitest) |
| `npm run test:e2e` | 브라우저 테스트 (Playwright). 브라우저가 따로 설치된 환경이면 `PW_CHROMIUM_PATH`로 경로 지정 |
| `npm run make:fixture` | `fixtures/hello.pdf` 다시 생성 |
