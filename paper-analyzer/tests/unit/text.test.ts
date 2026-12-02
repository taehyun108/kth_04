import { describe, expect, it } from "vitest";
import { composeText, countChars, detectScript, MIN_TEXT_CHARS, needsOcr, ocrBeatsTextLayer, ocrLangsFor, summarizeScripts } from "@/lib/pdf/text";

const KO = "본 연구에서는 국내 대학 물리학과의 규모와 지역 분포를 통계물리학의 척도 이론으로 분석하였다. 결과적으로 학과 수는 정점 이후 감소하였다.";
const ZH = "本文研究了字节级分词模型在预训练阶段见过多少字节，并从语料统计与嵌入范数两个角度进行估计，结果表明合法字节均处于高频区间。";
const EN = "We estimate how many bytes a tokenizer-free language model has seen during pretraining using corpus statistics and embedding norms.";

describe("countChars / needsOcr", () => {
  it("ignores whitespace", () => {
    expect(countChars(" a b\n c\t")).toBe(3);
  });
  it("sends pages with almost no text to OCR", () => {
    expect(needsOcr(0)).toBe(true);
    expect(needsOcr(MIN_TEXT_CHARS - 1)).toBe(true);
    expect(needsOcr(MIN_TEXT_CHARS)).toBe(false);
    expect(needsOcr(5000)).toBe(false);
  });
});

describe("detectScript", () => {
  it("recognises Korean, Chinese and English", () => {
    expect(detectScript(KO)).toBe("ko");
    expect(detectScript(ZH)).toBe("zh");
    expect(detectScript(EN)).toBe("en");
  });
  it("classifies a Korean page that contains English terms as Korean", () => {
    expect(detectScript(`${KO} ${KO} (scaling exponent, Kolmogorov-Smirnov test)`)).toBe("ko");
  });
  it("classifies a Chinese page with embedded English terms as Chinese", () => {
    expect(detectScript(`${ZH} Qwen3.8 BPE embedding byte token ${ZH}`)).toBe("zh");
  });
  it("returns none for tiny or empty text", () => {
    expect(detectScript("")).toBe("none");
    expect(detectScript("Fig. 3")).toBe("none");
    expect(detectScript("1234567890 ... 1234567890")).toBe("none");
  });
  it("flags Japanese as unsupported", () => {
    expect(detectScript("これは日本語の文章です。これは日本語の文章です。これは日本語の文章です。")).toBe("other");
  });
});

describe("summarizeScripts", () => {
  it("counts pages and finds the dominant script", () => {
    const s = summarizeScripts([{ script: "en" }, { script: "en" }, { script: "zh" }, { script: "none" }]);
    expect(s.counts).toMatchObject({ en: 2, zh: 1, none: 1, ko: 0 });
    expect(s.dominant).toBe("en");
    expect(s.mixed).toBe(true);
  });
  it("reports none when no page has a script", () => {
    expect(summarizeScripts([{ script: "none" }])).toMatchObject({ dominant: "none", mixed: false });
  });
});

describe("ocrLangsFor", () => {
  it("never combines more than two packs", () => {
    expect(ocrLangsFor("ko")).toEqual(["kor", "eng"]);
    expect(ocrLangsFor("zh")).toEqual(["chi_sim", "eng"]);
    expect(ocrLangsFor("en")).toEqual(["eng"]);
    expect(ocrLangsFor("none")).toEqual(["eng"]);
  });
});

describe("composeText", () => {
  it("breaks lines at hasEOL and trims trailing spaces", () => {
    expect(composeText([{ str: "Hello ", hasEOL: false }, { str: "world  ", hasEOL: true }, { str: "next", hasEOL: true }])).toBe(
      "Hello world\nnext",
    );
  });
  it("collapses runs of blank lines", () => {
    expect(composeText([{ str: "a", hasEOL: true }, { str: "", hasEOL: true }, { str: "", hasEOL: true }, { str: "b" }])).toBe("a\n\nb");
  });
});

describe("ocrBeatsTextLayer", () => {
  it("keeps a short but real text layer when OCR finds about the same amount", () => {
    expect(ocrBeatsTextLayer(14, 14)).toBe(false);
    expect(ocrBeatsTextLayer(20, 30)).toBe(false);
  });
  it("uses OCR for a scan whose layer only holds a stamp or page number", () => {
    expect(ocrBeatsTextLayer(18, 2000)).toBe(true);
    expect(ocrBeatsTextLayer(0, 400)).toBe(true);
  });
  it("ignores OCR output that is itself almost empty", () => {
    expect(ocrBeatsTextLayer(0, 3)).toBe(false);
  });
});
