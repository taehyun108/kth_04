"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Category } from "@/lib/records";
import ui from "./ui.module.css";

type Props = {
  paperId: string;
  categories: Category[];
  categoryId: number | null;
  relevant: boolean;
  memo: string;
  sensitive: boolean;
  /** The category the model suggested because none of the user's fit. */
  proposal: string | null;
};

export default function PaperControls(props: Props) {
  const router = useRouter();
  const [categories, setCategories] = useState(props.categories);
  const [categoryId, setCategoryId] = useState<number | null>(props.categoryId);
  const [relevant, setRelevant] = useState(props.relevant);
  const [memo, setMemo] = useState(props.memo);
  const [sensitive, setSensitive] = useState(props.sensitive);
  const [proposal, setProposal] = useState(props.proposal);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  async function patch(body: object): Promise<boolean> {
    setError("");
    const res = await fetch(`/api/papers/${props.paperId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) {
      setError((await res.json()).error ?? "저장하지 못했습니다.");
      return false;
    }
    setMsg("저장했습니다");
    setTimeout(() => setMsg(""), 1500);
    router.refresh();
    return true;
  }

  async function applyProposal() {
    if (!proposal) return;
    const res = await fetch("/api/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: proposal }) });
    if (!res.ok) return setError((await res.json()).error ?? "만들지 못했습니다.");
    const { category } = (await res.json()) as { category: Category };
    // the proposal may have created several levels: take the whole tree again
    const list = await fetch("/api/categories", { cache: "no-store" });
    if (list.ok) setCategories((await list.json()).categories);
    if (await patch({ categoryId: category.id })) {
      setCategoryId(category.id);
      setProposal(null);
    }
  }

  async function remove() {
    if (!confirm("이 논문과 분석 결과, 그림·표, 원본 PDF를 모두 지울까요? 되돌릴 수 없습니다.")) return;
    const res = await fetch(`/api/papers/${props.paperId}`, { method: "DELETE" });
    if (res.ok) {
      router.push("/papers");
      router.refresh(); // the list on the left no longer has this paper
    } else setError("지우지 못했습니다.");
  }

  return (
    <section className={ui.card} aria-label="분류와 메모" data-testid="paper-controls">
      <div className={ui.grid2}>
        <label className={ui.field}>
          <span>분류</span>
          <select
            className={ui.select}
            value={categoryId ?? ""}
            onChange={async (e) => {
              const v = e.target.value === "" ? null : Number(e.target.value);
              const before = categoryId;
              setCategoryId(v);
              if (!(await patch({ categoryId: v }))) setCategoryId(before);
            }}
            data-testid="category-select"
          >
            <option value="">미분류</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.path}
              </option>
            ))}
          </select>
        </label>
        <div className={ui.field}>
          <span>AI가 제안한 새 분류</span>
          {proposal && categoryId === null ? (
            <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={applyProposal} data-testid="apply-proposal">
              “{proposal}” 만들어서 적용
            </button>
          ) : (
            <span className={ui.muted}>없음</span>
          )}
        </div>
      </div>

      <label className={ui.check} style={{ marginTop: 10 }}>
        <input
          type="checkbox"
          checked={relevant}
          onChange={async (e) => {
            const v = e.target.checked;
            setRelevant(v); // react at once; undo if the server refuses
            if (!(await patch({ relevant: v }))) setRelevant(!v);
          }}
          data-testid="relevant"
        />
        <span>내 연구와 관련 있음 (향후 연구 제안에 더 크게 반영됩니다)</span>
      </label>

      <label className={ui.field} style={{ marginTop: 10 }}>
        <span>메모</span>
        <textarea className={ui.textarea} value={memo} onChange={(e) => setMemo(e.target.value)} onBlur={() => memo !== props.memo && patch({ memo })} data-testid="memo" />
      </label>

      <label className={ui.check} style={{ marginTop: 10 }}>
        <input
          type="checkbox"
          checked={sensitive}
          onChange={async (e) => {
            const v = e.target.checked;
            setSensitive(v);
            if (!(await patch({ sensitive: v }))) setSensitive(!v);
          }}
          data-testid="sensitive-toggle"
        />
        <span>미발표·민감 자료 (켜면 이 논문은 외부 AI와 연구 동향 조회에 쓰이지 않습니다)</span>
      </label>

      <div className={ui.row} style={{ marginTop: 12 }}>
        <button type="button" className={`${ui.btn} ${ui.danger}`} onClick={remove} data-testid="delete-paper">
          논문 지우기
        </button>
        {msg && <span className={ui.ok} role="status">{msg}</span>}
        {error && (
          <span className={ui.error} role="alert" data-testid="controls-error">
            {error}
          </span>
        )}
      </div>
    </section>
  );
}
