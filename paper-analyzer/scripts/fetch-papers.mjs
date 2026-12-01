// Downloads the arXiv test papers listed in fixtures/papers.manifest.json into fixtures/papers/.
// The PDFs are NOT committed (arXiv's default license does not allow redistribution; see .gitignore).
// Usage: npm run fetch:papers
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "fixtures/papers.manifest.json"), "utf8"));
const outDir = join(root, "fixtures/papers");
mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let downloaded = 0;

for (const p of manifest.papers) {
  const file = join(outDir, `${p.id}.pdf`);
  if (!existsSync(file)) {
    if (downloaded > 0) await sleep(4000); // arXiv asks automated clients to go slowly
    const res = await fetch(`https://arxiv.org/pdf/${p.id}${p.version}`, {
      headers: { "User-Agent": "paper-lens-test-fetch/0.1" },
      redirect: "follow",
    });
    if (!res.ok) {
      console.error(`FAIL ${p.id}${p.version}: HTTP ${res.status}`);
      failed++;
      continue;
    }
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    downloaded++;
  }
  const sha = createHash("sha256").update(readFileSync(file)).digest("hex");
  const ok = sha === p.sha256;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "HASH MISMATCH"} ${p.id}${p.version} ${p.lang} ${p.license}`);
}

if (failed > 0) {
  console.error(`${failed} problem(s). A hash mismatch usually means the paper was revised; re-check before updating the manifest.`);
  process.exit(1);
}
console.log("all test papers present and verified");
