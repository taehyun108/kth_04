"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { Category, SidebarPaper } from "@/lib/records";
import styles from "./CategorySidebar.module.css";

type Scope = "all" | "none" | number;
type Props = { categories: Category[]; papers: SidebarPaper[] };

const ID_IN_PATH = /^\/papers\/([0-9a-f]{24})/;
const PAGE_SIZE = 60;

/**
 * The left pane: the category tree (battery > cathode > NCM ...) and, under it, the papers in the chosen category,
 * including those in its sub-categories. Searching looks through titles, keywords, memos and the AI summaries.
 */
export default function CategorySidebar({ categories, papers }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const activeId = ID_IN_PATH.exec(pathname)?.[1] ?? null;

  const [scope, setScope] = useState<Scope>(() => {
    const mine = papers.find((p) => p.id === activeId);
    return mine ? (mine.categoryId ?? "none") : "all";
  });
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const [q, setQ] = useState("");
  const [found, setFound] = useState<SidebarPaper[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newParent, setNewParent] = useState("");
  const [error, setError] = useState("");

  // Opening a paper from somewhere else (a link, the back button) shows its category if it is not in the list.
  // Adjusted while rendering, as React recommends for state that follows a prop.
  const [seenActive, setSeenActive] = useState(activeId);
  if (seenActive !== activeId) {
    setSeenActive(activeId);
    const mine = papers.find((p) => p.id === activeId);
    if (mine && !inScope(mine, scope, scopeIds(categories, scope))) setScope(mine.categoryId ?? "none");
  }

  // Search after a short pause. Clearing the box is handled where it is typed, so nothing is set here synchronously.
  useEffect(() => {
    const text = q.trim();
    if (!text) return;
    const controller = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/records?q=${encodeURIComponent(text)}`, { cache: "no-store", signal: controller.signal });
        if (res.ok) {
          const rows = (await res.json()).records as { id: string; title: string | null; fileName: string; categoryId: number | null; relevant: boolean; pageCount: number; year: number | null }[];
          setFound(rows.map((r) => ({ id: r.id, title: r.title ?? r.fileName, categoryId: r.categoryId, relevant: r.relevant, pageCount: r.pageCount, year: r.year })));
        }
      } catch {
        /* a newer search replaced this one */
      }
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [q]);

  const hidden = useMemo(() => hiddenIds(categories, collapsed), [categories, collapsed]);
  const withKids = useMemo(() => new Set(categories.map((c) => c.parentId)), [categories]);
  const listed = useMemo(() => {
    if (found) return found;
    const ids = scopeIds(categories, scope);
    return papers.filter((p) => inScope(p, scope, ids));
  }, [found, papers, categories, scope]);
  const uncategorised = useMemo(() => papers.filter((p) => p.categoryId === null).length, [papers]);
  // Hundreds of papers are not all put on screen at once; the rest is one click away (or a search).
  const [limit, setLimit] = useState(PAGE_SIZE);
  const scopeName = scope === "all" ? "전체" : scope === "none" ? "미분류" : (categories.find((c) => c.id === scope)?.path ?? "전체");

  function pick(next: Scope) {
    setScope(next);
    setQ("");
    setFound(null);
    setLimit(PAGE_SIZE);
  }

  function toggle(id: number) {
    setCollapsed((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function addCategory() {
    if (!newName.trim()) return;
    setError("");
    const res = await fetch("/api/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName, parentId: newParent === "" ? null : Number(newParent) }),
    });
    const body = await res.json();
    if (!res.ok) return setError(body.error ?? "만들지 못했습니다.");
    setNewName("");
    setAdding(false);
    setScope(body.category.id);
    router.refresh();
  }

  return (
    <nav className={styles.sidebar} aria-label="분류와 논문" data-testid="sidebar">
      <Link href="/" className={styles.upload} data-testid="sb-upload">
        + 새 논문 올리기
      </Link>
      <label className={styles.search}>
        <span className={styles.sr}>검색</span>
        <input type="search" value={q} onChange={(e) => {
            setQ(e.target.value);
            setLimit(PAGE_SIZE);
            if (!e.target.value.trim()) setFound(null); // an empty box shows the category again
          }}
          placeholder="제목·키워드·메모·요약 검색" data-testid="sb-q" />
      </label>

      <ul role="tree" className={styles.tree} aria-label="분류">
        <li role="none">
          <button type="button" role="treeitem" aria-selected={scope === "all" && !found} className={`${styles.row} ${scope === "all" && !found ? styles.on : ""}`} onClick={() => pick("all")} data-testid="cat-all">
            <span className={styles.name}>전체</span>
            <span className={styles.count}>{papers.length}</span>
          </button>
        </li>
        {categories.map((c) => {
          if (hidden.has(c.id)) return null;
          const hasKids = withKids.has(c.id);
          const open = !collapsed.has(c.id);
          const on = scope === c.id && !found;
          return (
            <li role="none" key={c.id} style={{ paddingLeft: c.depth * 14 }}>
              <div className={`${styles.row} ${on ? styles.on : ""}`}>
                {hasKids ? (
                  <button type="button" className={styles.chev} onClick={() => toggle(c.id)} aria-label={`${c.name} ${open ? "접기" : "펼치기"}`} data-testid={`cat-toggle-${c.id}`}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d={open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"} />
                    </svg>
                  </button>
                ) : (
                  <span className={styles.chev} />
                )}
                <button
                  type="button"
                  role="treeitem"
                  aria-selected={on}
                  aria-expanded={hasKids ? open : undefined}
                  className={styles.nameBtn}
                  onClick={() => pick(c.id)}
                  data-testid={`cat-node-${c.id}`}
                  title={c.path}
                >
                  {c.name}
                </button>
                <span className={styles.count}>{c.total}</span>
              </div>
            </li>
          );
        })}
        <li role="none">
          <button type="button" role="treeitem" aria-selected={scope === "none" && !found} className={`${styles.row} ${scope === "none" && !found ? styles.on : ""}`} onClick={() => pick("none")} data-testid="cat-none">
            <span className={styles.name}>미분류</span>
            <span className={styles.count}>{uncategorised}</span>
          </button>
        </li>
      </ul>

      {adding ? (
        <div className={styles.addBox}>
          <input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void addCategory()} placeholder="예: 배터리 > 양극재 > 삼원계" aria-label="새 분류 이름" data-testid="sb-new-cat" />
          <select value={newParent} onChange={(e) => setNewParent(e.target.value)} aria-label="새 분류의 위치" data-testid="sb-new-cat-parent">
            <option value="">최상위에 만들기</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.path} 아래에
              </option>
            ))}
          </select>
          <div className={styles.addButtons}>
            <button type="button" onClick={addCategory} data-testid="sb-add-cat">
              추가
            </button>
            <button type="button" onClick={() => (setAdding(false), setError(""))}>
              취소
            </button>
          </div>
          {error && (
            <p role="alert" className={styles.error} data-testid="sb-error">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className={styles.addRow}>
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => {
              setAdding(true);
              setNewParent(typeof scope === "number" ? String(scope) : "");
            }}
            data-testid="sb-open-add"
          >
            + 분류 추가
          </button>
          <Link href="/settings#categories" className={styles.linkBtn}>
            분류 관리
          </Link>
        </div>
      )}

      <div className={styles.divider} />
      <h2 className={styles.listHead} data-testid="sb-list-head">
        {found ? `검색 결과` : scopeName} · 논문 <span data-testid="sb-count">{listed.length}</span>편
      </h2>
      <ul className={styles.papers} data-testid="sb-papers">
        {listed.slice(0, limit).map((p) => (
          <li key={p.id}>
            <Link href={`/papers/${p.id}`} className={`${styles.paper} ${p.id === activeId ? styles.active : ""}`} aria-current={p.id === activeId ? "page" : undefined} data-testid={`sb-paper-${p.id}`}>
              <span className={styles.title}>{p.title}</span>
              <span className={styles.meta}>
                {[p.year, `${p.pageCount}쪽`].filter(Boolean).join(" · ")}
                {p.relevant && <strong className={styles.rel}> · 내 연구와 관련</strong>}
              </span>
            </Link>
          </li>
        ))}
        {listed.length > limit && (
          <li>
            <button type="button" className={styles.more} onClick={() => setLimit((n) => n + PAGE_SIZE)} data-testid="sb-more">
              더 보기 ({listed.length - limit}편 남음)
            </button>
          </li>
        )}
        {listed.length === 0 && <li className={styles.empty}>{found ? "찾은 논문이 없습니다." : "이 분류에는 아직 논문이 없습니다."}</li>}
      </ul>
    </nav>
  );
}

/** The chosen category and everything below it. The list is in tree order, so those are the nodes right after it that are deeper. */
function scopeIds(categories: Category[], scope: Scope): Set<number> | null {
  if (typeof scope !== "number") return null;
  const start = categories.findIndex((c) => c.id === scope);
  if (start < 0) return new Set();
  const out = new Set([scope]);
  for (let i = start + 1; i < categories.length && categories[i].depth > categories[start].depth; i++) out.add(categories[i].id);
  return out;
}

function inScope(p: SidebarPaper, scope: Scope, ids: Set<number> | null): boolean {
  if (scope === "all") return true;
  if (scope === "none") return p.categoryId === null;
  return p.categoryId !== null && !!ids?.has(p.categoryId);
}

/** Ids of categories that are hidden because an ancestor is collapsed. */
function hiddenIds(categories: Category[], collapsed: Set<number>): Set<number> {
  const hidden = new Set<number>();
  for (const c of categories) {
    if (c.parentId !== null && (collapsed.has(c.parentId) || hidden.has(c.parentId))) hidden.add(c.id);
  }
  return hidden;
}
