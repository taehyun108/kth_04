import { describe, expect, it } from "vitest";
import { extractJson } from "@/lib/ai/json";
import { sanitizePages } from "@/lib/ai/sanitize";
import { normalizeForMatch, verifyQuote } from "@/lib/ai/verify";

const page = (n: number, text: string, source: "text" | "ocr" = "text") => ({ page: n, text, source });

describe("sanitizePages", () => {
  const first = [
    "Detecting Widgets with Tiny Models",
    "",
    "Jane Doe1, John Smith2",
    "1Department of Things, Example University, jane.doe@example.edu",
    "ORCID 0000-0002-1825-0097",
    "",
    "Abstract",
    "We study widgets. Contact +82 10 1234 5678 for data.",
  ].join("\n");

  it("removes e-mail addresses, phone numbers and ORCID iDs and counts them", () => {
    const { pages, report } = sanitizePages([page(1, first)]);
    expect(pages[0].text).not.toMatch(/example\.edu|1234|0097/);
    expect(pages[0].text).toContain("[전화번호]");
    expect(report).toMatchObject({ emails: 1, phones: 1, orcids: 1 });
  });

  it("drops the author block between the title and the abstract but keeps the title and the abstract", () => {
    const { pages, report } = sanitizePages([page(1, first)]);
    expect(report.authorBlockRemoved).toBe(true);
    expect(pages[0].text).toContain("Detecting Widgets with Tiny Models");
    expect(pages[0].text).toContain("We study widgets.");
    expect(pages[0].text).not.toMatch(/Jane Doe|Department of Things/);
  });

  it("finds the author block even without a blank line after the title", () => {
    const text = ["A Study of Gadgets", "Max Mustermann, Erika Musterfrau", "Institute of Examples, Berlin, max@example.org", "Abstract", "Gadgets are studied here at length."].join("\n");
    const { pages, report } = sanitizePages([page(1, text)]);
    expect(report.authorBlockRemoved).toBe(true);
    expect(pages[0].text).toContain("A Study of Gadgets");
    expect(pages[0].text).toContain("Gadgets are studied");
    expect(pages[0].text).not.toMatch(/Mustermann|Musterfrau|Institute of Examples|max@/);
  });

  it("handles the IEEE layout: names with 'Member, IEEE', then 'Abstract—' on the same line as the text", () => {
    const text = [
      "JOURNAL OF EXAMPLES, VOL. 11, NO. 1, JANUARY 2026 1",
      "A Study of Widgets in",
      "Collaborative Settings",
      "Ann Example , Graduate Student Member, IEEE, Bob Sample , Senior Member,",
      "IEEE, and Carl Test Member, IEEE",
      "Abstract—In this letter, we investigate widgets and their effects on teams.",
      "Index Terms—widgets",
      "(Corresponding author: Ann Example.)",
      "This work was supported by a grant.",
    ].join("\n");
    const { pages, report } = sanitizePages([page(1, text)]);
    expect(report.authorBlockRemoved).toBe(true);
    expect(pages[0].text).toContain("A Study of Widgets in");
    expect(pages[0].text).toContain("we investigate widgets");
    expect(pages[0].text).not.toMatch(/Ann Example|Bob Sample|Carl Test|Corresponding/);
    expect(pages[0].text).toContain("This work was supported");
  });

  it("handles a bare names line and papers without an 'Abstract' heading", () => {
    const withNames = ["How Many Bytes Has a Model Seen?", "Liwei Zhang ZhiMing Tong Linzhe Li∗", "Example Lab", "Abstract", "Byte-level vocabularies keep single-byte tokens as a fallback."].join("\n");
    const a = sanitizePages([page(1, withNames)]);
    expect(a.pages[0].text).not.toMatch(/Liwei|ZhiMing|Example Lab/);
    expect(a.pages[0].text).toContain("How Many Bytes Has a Model Seen?");

    const noHeading = [
      "Statistical Analysis of Physics Programs",
      "in Korean Universities",
      "Gahyoun Gim · Sang Hoon Lee",
      "Department of Physics, Example National University, Jinju 52828, Korea",
      "(Submitted July 1, 2024)",
      "We report on the temporal changes in undergraduate-level physics programs at Korean universities.",
    ].join("\n");
    const b = sanitizePages([page(1, noHeading)]);
    expect(b.report.authorBlockRemoved).toBe(true);
    expect(b.pages[0].text).not.toMatch(/Gahyoun|Department of Physics|Submitted July/);
    expect(b.pages[0].text).toContain("in Korean Universities");
    expect(b.pages[0].text).toContain("We report on the temporal changes");
  });

  it("removes Korean and Chinese author blocks", () => {
    const ko = ["C-ITS 환경 및 공격 모델링", "고려대학교 정보보호대학원 해킹대응기술연구실", "(최재웅, 송민근, 이효선, 사공채연)", "November 2023", "Abstract", "기술이 발전하면서 많은 데이터를 처리할 수 있게 되었다."].join("\n");
    const a = sanitizePages([page(1, ko)]);
    expect(a.pages[0].text).not.toMatch(/최재웅|고려대학교/);
    expect(a.pages[0].text).toContain("C-ITS 환경 및 공격 모델링");
    expect(a.pages[0].text).toContain("기술이 발전하면서");
    const zh = ["字节级模型的训练暴露量估计", "张三，李四，王五", "某某大学计算机学院", "摘要", "本文估计了字节词元在预训练中的曝光量。"].join("\n");
    const b = sanitizePages([page(1, zh)]);
    expect(b.pages[0].text).not.toMatch(/张三|计算机学院/);
    expect(b.pages[0].text).toContain("本文估计了");
  });

  it("drops an author-affiliation footnote on page 1 but keeps ordinary sentences", () => {
    const text = [
      "A Title",
      "Abstract",
      "Participants are with the robot at all times, said the report.",
      "Ann Example, Bob Sample, and Carl Test are with the",
      "Department of Cognitive Robotics, Example University, 2628 CD Delft, The",
      "Netherlands (e-mail:",
      "a@example.org; b@example.org).",
      "Dana Other is with the Lab of Things, Berlin.",
      "The study continues here with more text.",
    ].join("\n");
    const out = sanitizePages([page(1, text)]).pages[0].text;
    expect(out).not.toMatch(/Ann Example|Bob Sample|Carl Test|Dana Other|Cognitive Robotics/);
    expect(out).toContain("Participants are with the robot at all times");
    expect(out).toContain("The study continues here");
  });

  it("recognises Korean and Chinese abstract headings, but not a sentence that starts with 요약", () => {
    const ko = ["한국어 논문 제목", "홍길동, 김철수", "서울대학교 물리학과", "초록", "본문 요약이 여기에 이어집니다."].join("\n");
    expect(sanitizePages([page(1, ko)]).pages[0].text).toContain("본문 요약이 여기에 이어집니다.");
    expect(sanitizePages([page(1, ko)]).pages[0].text).not.toContain("홍길동");
    const sentence = ["한국어 논문 제목", "요약하면 이 연구는 매우 중요한 결과를 보여 준다는 것이다.", "다음 문장."].join("\n");
    expect(sanitizePages([page(1, sentence)]).report.authorBlockRemoved).toBe(false);
  });

  it("does not mistake a Korean title for an affiliation just because it mentions universities", () => {
    const text = ["대학생 학습 행동에 대한 연구", "Abstract", "본문 요약이 여기에 이어집니다 충분히 긴 문장으로."].join("\n");
    expect(sanitizePages([page(1, text)]).pages[0].text).toContain("대학생 학습 행동에 대한 연구");
  });

  it("does not turn years and table values into phone numbers, but removes real ones", () => {
    const table = "Year 2008 2013 2018 2023 and values 54 66.67 20 24.69 1950 1959 14 17.28";
    expect(sanitizePages([page(2, table)]).pages[0].text).toBe(table);
    const phones = "Call +82 10 1234 5678 or 010-1234-5678 or (02) 123-4567 today";
    const r = sanitizePages([page(2, phones)]);
    expect(r.report.phones).toBe(3);
    expect(r.pages[0].text).toBe("Call [전화번호] or [전화번호] or [전화번호] today");
  });

  it("leaves page 1 alone when there is no abstract heading to anchor on", () => {
    const text = "A title\nSome Author\nBody text without an abstract marker";
    const { pages, report } = sanitizePages([page(1, text)]);
    expect(report.authorBlockRemoved).toBe(false);
    expect(pages[0].text).toContain("Some Author");
  });

  it("cuts the reference list but keeps an appendix that follows it", () => {
    const { pages, report } = sanitizePages([
      page(1, "Intro text\nResults here"),
      page(2, "Conclusion.\nReferences\n[1] A. Author, Paper one.\n[2] B. Author, Paper two.\nAppendix A\nExtra table"),
    ]);
    expect(report.referencesCut).toBe(true);
    expect(pages[1].text).toContain("Conclusion.");
    expect(pages[1].text).not.toContain("Paper one");
    expect(pages[1].text).toContain("Extra table");
  });

  it("recognises Korean and Chinese headings", () => {
    const ko = sanitizePages([page(1, "본문\n참고문헌\n[1] 홍길동")]);
    expect(ko.pages[0].text).not.toContain("홍길동");
    const zh = sanitizePages([page(1, "正文\n参考文献\n[1] 张三")]);
    expect(zh.pages[0].text).not.toContain("张三");
  });

  it("flags OCR pages and reports the size change", () => {
    const { pages, report } = sanitizePages([page(1, "text", "text"), page(2, "scan", "ocr")]);
    expect(pages.map((p) => p.ocr)).toEqual([false, true]);
    expect(report.charsBefore).toBe(8);
  });
});

describe("normalizeForMatch / verifyQuote", () => {
  const pages = [
    { page: 1, text: "The ﬁrst results show that sig-\nnificant gains (p < 0.05) were found." },
    { page: 2, text: "한국어 문장: 학과 수는 2000년대에 정점을 찍은 뒤 감소하였다." },
    { page: 3, text: "Completely different content about robots and humans." },
  ];

  it("ignores case, spacing, punctuation, ligatures and line-break hyphenation", () => {
    expect(normalizeForMatch("The ﬁrst RESULTS!")).toBe("thefirstresults");
    expect(verifyQuote("the first results show that significant gains (p<0.05) were found", pages, 1)).toEqual({ verified: true, page: 1, corrected: false });
  });

  it("verifies CJK quotes", () => {
    expect(verifyQuote("학과 수는 2000년대에 정점을 찍은 뒤 감소하였다", pages, 2).verified).toBe(true);
  });

  it("corrects the page when the quote is on another page", () => {
    expect(verifyQuote("Completely different content about robots", pages, 1)).toEqual({ verified: true, page: 3, corrected: true });
  });

  it("rejects invented quotes and quotes that are too short to mean anything", () => {
    expect(verifyQuote("This sentence is nowhere in the paper", pages, 1).verified).toBe(false);
    expect(verifyQuote("results", pages, 1).verified).toBe(false);
    expect(verifyQuote("", pages, 1).verified).toBe(false);
  });

  it("accepts a quote with an ellipsis when every fragment occurs", () => {
    expect(verifyQuote("The first results show ... were found", pages, 1).verified).toBe(true);
    expect(verifyQuote("The first results show ... never happened here", pages, 1).verified).toBe(false);
  });

  it("accepts a quote that runs across a page break", () => {
    const two = [
      { page: 1, text: "the experiment was repeated twelve" },
      { page: 2, text: "times under identical conditions" },
    ];
    expect(verifyQuote("the experiment was repeated twelve times under identical conditions", two, 1).verified).toBe(true);
  });
});

describe("extractJson", () => {
  it("reads plain, fenced and think-wrapped JSON", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('<think>let me see {not json}</think>\n{"a":{"b":[1,2]}}')).toEqual({ a: { b: [1, 2] } });
  });
  it("is not fooled by braces inside strings", () => {
    expect(extractJson('Here: {"t":"a } brace","u":"q\\"uote"} thanks')).toEqual({ t: "a } brace", u: 'q"uote' });
  });
  it("returns null when there is nothing usable", () => {
    expect(extractJson("no json here")).toBeNull();
    expect(extractJson('{"a":')).toBeNull();
  });
});
