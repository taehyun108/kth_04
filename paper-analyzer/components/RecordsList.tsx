"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Category, RecordRow } from "@/lib/records";
import ui from "./ui.module.css";

type Props = { initial: RecordRow[]; categories: Category[] };

export default function RecordsList({ initial, categories }: Props) {
  const [rows, setRows] = useState(initial);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [relevant, setRelevant] = useState(false);
  const first = useRef(true);

  // Search as the user types (after a short pause); the first render already has the full list.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(async () => {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (category) params.set("category", category);
      if (relevant) params.set("relevant", "1");
      const res = await fetch(`/api/records?${params}`, { cache: "no-store" });
      if (res.ok) setRows((await res.json()).records);
    }, 250);
    return () => clearTimeout(t);
  }, [q, category, relevant]);

  // Grouped by category, in the order of the category list; uncategorised papers last.
  const groups = useMemo(() => {
    const map = new Map<string, RecordRow[]>();
    for (const r of rows) map.set(r.categoryName ?? "미분류", [...(map.get(r.categoryName ?? "미분류") ?? []), r]);
    const order = [...categories.map((c) => c.name), "미분류"];
    return [...map.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  }, [rows, categories]);

  return (
    <div data-testid="records">
      <div className={ui.row}>
        <label className={ui.field}>
          <span>검색 (제목, 키워드, 메모, 요약 내용)</span>
          <input className={ui.input} type="search" value={q} onChange={(e) => setQ(e.target.value)} data-testid="records-q" />
        </label>
        <label className={ui.field}>
          <span>카테고리</span>
          <select className={ui.select} value={category} onChange={(e) => setCategory(e.target.value)} data-testid="records-category">
            <option value="">전체</option>
            <option value="none">미분류</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.count})
              </option>
            ))}
          </select>
        </label>
        <label className={ui.row}>
          <input type="checkbox" checked={relevant} onChange={(e) => setRelevant(e.target.checked)} data-testid="records-relevant" />
          <span>내 연구와 관련 있는 논문만</span>
        </label>
      </div>

      <p className={ui.muted} data-testid="records-count">
        {rows.length}편
      </p>
      {rows.length === 0 && <p data-testid="records-empty">조건에 맞는 논문이 없습니다.</p>}

      {groups.map(([name, list]) => (
        <section key={name} data-testid={`group-${name}`}>
          <h2>
            {name} <small className={ui.muted}>({list.length})</small>
          </h2>
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {list.map((r) => (
              <li key={r.id} className={ui.card} data-testid={`record-${r.id}`}>
                <div className={ui.row}>
                  <Link href={`/papers/${r.id}`} style={{ fontWeight: 600 }}>
                    {r.relevant ? "★ " : ""}
                    {r.title ?? r.fileName}
                  </Link>
                  <span className={ui.muted}>
                    {r.year ? `${r.year} · ` : ""}
                    {r.pageCount}쪽
                  </span>
                  {r.sensitive && <span className={ui.chip}>미발표·민감</span>}
                  {r.ocrPages > 0 && <span className={ui.chip}>OCR {r.ocrPages}쪽</span>}
                  {!r.analyzed && <span className={ui.chip}>분석 전</span>}
                </div>
                {r.keywords.length > 0 && <div style={{ marginTop: 6 }}>{r.keywords.map((k) => <span key={k} className={ui.chip}>{k}</span>)}</div>}
                {r.memo && <p className={ui.muted} style={{ margin: "6px 0 0" }}>{r.memo.slice(0, 100)}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
