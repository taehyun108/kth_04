// Copies the browser-side assets (pdf.js cmaps/fonts, tesseract worker/core/language data) from
// node_modules into public/vendor/ so the app never downloads them from a CDN at runtime.
// Runs on postinstall, predev and prebuild. The copies are git-ignored.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const out = join(root, "public", "vendor");

// Language packs the app supports (Korean, English, Chinese simplified/traditional).
const LANGS = ["kor", "eng", "chi_sim", "chi_tra"];
const LANG_VARIANT = "4.0.0_best_int";

function copyDir(from, to, filter) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (filter && !filter(name)) continue;
    cpSync(join(from, name), join(to, name), { recursive: true });
  }
}

function newestMtime(dir) {
  let t = 0;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    t = Math.max(t, s.isDirectory() ? newestMtime(p) : s.mtimeMs);
  }
  return t;
}

const marker = join(out, ".complete");
const sources = [join(nm, "pdfjs-dist"), join(nm, "tesseract.js-core"), join(nm, "@tesseract.js-data")];
if (!sources.every(existsSync)) {
  console.warn("copy-vendor: dependencies not installed yet, skipping");
  process.exit(0);
}
if (existsSync(marker) && statSync(marker).mtimeMs > Math.max(...sources.map(newestMtime))) {
  process.exit(0); // up to date
}

rmSync(out, { recursive: true, force: true });

// pdf.js: character maps (needed for CJK PDFs with non-embedded fonts), standard fonts, image decoders.
const pdfjs = join(nm, "pdfjs-dist");
copyDir(join(pdfjs, "cmaps"), join(out, "pdfjs", "cmaps"));
copyDir(join(pdfjs, "standard_fonts"), join(out, "pdfjs", "standard_fonts"));
copyDir(join(pdfjs, "wasm"), join(out, "pdfjs", "wasm"));
copyDir(join(pdfjs, "iccs"), join(out, "pdfjs", "iccs"));
// Un-bundled copies, used only by scripts that drive the browser directly (scripts/make-scanned.mjs).
cpSync(join(pdfjs, "build", "pdf.min.mjs"), join(out, "pdfjs", "pdf.min.mjs"));
cpSync(join(pdfjs, "build", "pdf.worker.min.mjs"), join(out, "pdfjs", "pdf.worker.min.mjs"));

// tesseract.js: worker script, WASM cores (all variants, it picks one per device), language data.
copyDir(join(nm, "tesseract.js", "dist"), join(out, "tesseract"), (n) => n === "worker.min.js");
copyDir(join(nm, "tesseract.js-core"), join(out, "tesseract", "core"), (n) => n.endsWith(".wasm.js"));
for (const lang of LANGS) {
  const src = join(nm, "@tesseract.js-data", lang, LANG_VARIANT, `${lang}.traineddata.gz`);
  if (!existsSync(src)) throw new Error(`missing language data: ${src}`);
  mkdirSync(join(out, "tesseract", "lang"), { recursive: true });
  cpSync(src, join(out, "tesseract", "lang", `${lang}.traineddata.gz`));
}

writeFileSync(marker, new Date().toISOString());
console.log("copy-vendor: public/vendor ready");
