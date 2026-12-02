// Checks that this machine is ready to run the app. Prints only whether a key exists, never the key itself.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// .env.local is optional; system environment variables take precedence over it, like in Next.js.
const fromFile = {};
const envFile = path.join(root, ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[2]) fromFile[m[1]] = m[2];
  }
}
const where = (name) => (process.env[name] ? "시스템 환경변수" : fromFile[name] ? ".env.local" : null);

const rows = [];
const add = (ok, label, detail = "", level = ok ? "ok" : "fail") => rows.push({ level, label, detail });

const major = Number(process.versions.node.split(".")[0]);
add(major >= 22, "Node.js 22 이상", `현재 ${process.versions.node}${major >= 22 ? "" : " (https://nodejs.org 에서 22 이상을 설치하세요)"}`);
add(existsSync(path.join(root, "node_modules", "next")), "패키지 설치", existsSync(path.join(root, "node_modules", "next")) ? "" : "npm install 을 실행하세요");
add(existsSync(path.join(root, "public", "vendor", "tesseract")), "OCR·PDF 자원 복사", existsSync(path.join(root, "public", "vendor", "tesseract")) ? "" : "npm run setup:vendor 를 실행하세요");

let any = false;
for (const [name, label] of [["OPENAI_API_KEY", "OpenAI"], ["ANTHROPIC_API_KEY", "Anthropic Claude"], ["NVIDIA_API_KEY", "NVIDIA"]]) {
  const w = where(name);
  any ||= !!w;
  add(!!w, `${label} 키 (${name})`, w ? `있음 (${w})` : "없음", w ? "ok" : "warn");
}
if (!any) add(false, "AI 키", "하나도 없어도 앱은 열리지만 AI 요약은 못 합니다", "warn");
const model = ["OPENAI_MODEL", "ANTHROPIC_MODEL", "NVIDIA_MODEL"].filter((n) => where(n));
add(model.length > 0, "모델 ID 환경변수", model.length ? model.join(", ") : "없음 (설정 화면 /settings 에서 고를 수 있습니다)", model.length ? "ok" : "warn");
add(!!where("OPENALEX_API_KEY"), "OpenAlex 키 (선택)", where("OPENALEX_API_KEY") ? "있음" : "없음 (없어도 기본 조회는 됩니다)", where("OPENALEX_API_KEY") ? "ok" : "warn");

const icon = { ok: "✅", warn: "⚠️ ", fail: "❌" };
for (const r of rows) console.log(`${icon[r.level]} ${r.label}${r.detail ? ` — ${r.detail}` : ""}`);
const failed = rows.some((r) => r.level === "fail");
console.log(failed ? "\n❌ 위 항목을 해결한 뒤 다시 실행하세요." : "\n✅ 준비됐습니다. npm run dev 로 시작하세요 (http://localhost:3000).");
process.exit(failed ? 1 : 0);
