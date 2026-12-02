"use client";

import { useEffect, useState } from "react";
import { PROVIDER_LABEL, type AiProviderId } from "@/lib/ai/providers";
import type { Category } from "@/lib/records";
import ui from "./ui.module.css";

type Props = {
  initial: { provider: string; model: string; visionModel: string; embedModel: string; trendYears: number };
  status: { provider: string; model: string; configured: boolean; problem: string | null; hasKey: boolean };
  categories: Category[];
};

type EgressRow = { id: number; at: string; destination: string; kind: string; paperId: string | null; bytes: number; allowed: boolean; reason: string | null };

export default function SettingsForm({ initial, status, categories: initialCategories }: Props) {
  const [provider, setProvider] = useState(initial.provider); // "" = follow AI_PROVIDER from the environment
  const [model, setModel] = useState(initial.model);
  const [visionModel, setVisionModel] = useState(initial.visionModel);
  const [embedModel, setEmbedModel] = useState(initial.embedModel);
  const [years, setYears] = useState(initial.trendYears);
  const [models, setModels] = useState<string[]>([]);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [categories, setCategories] = useState(initialCategories);
  const [newCat, setNewCat] = useState("");
  const [egress, setEgress] = useState<EgressRow[]>([]);

  useEffect(() => {
    void loadEgress();
  }, []);

  async function loadEgress() {
    const res = await fetch("/api/egress", { cache: "no-store" });
    if (res.ok) setEgress((await res.json()).rows);
  }

  async function save() {
    setError("");
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, model, visionModel, embedModel, trendYears: years }),
    });
    if (!res.ok) return setError((await res.json()).error ?? "저장하지 못했습니다.");
    setMsg("저장했습니다. 새로고침하면 상태가 갱신됩니다.");
    setTimeout(() => setMsg(""), 3000);
  }

  async function loadModels() {
    setError("");
    const res = await fetch("/api/ai/models", { cache: "no-store" });
    const body = await res.json();
    if (!res.ok) return setError(body.error ?? "모델 목록을 가져오지 못했습니다.");
    setModels(body.models);
    setMsg(`${body.models.length}개를 불러왔습니다. 목록에 있어도 무료 키로 호출되지 않는 모델이 있을 수 있습니다.`);
  }

  async function reloadCategories() {
    const res = await fetch("/api/categories", { cache: "no-store" });
    if (res.ok) setCategories((await res.json()).categories);
  }

  async function addCategory() {
    if (!newCat.trim()) return;
    const res = await fetch("/api/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newCat }) });
    if (!res.ok) return setError((await res.json()).error ?? "만들지 못했습니다.");
    setNewCat("");
    await reloadCategories();
  }

  async function renameCategory(c: Category) {
    const name = prompt("새 이름", c.name);
    if (!name || name === c.name) return;
    const res = await fetch(`/api/categories/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    if (!res.ok) setError((await res.json()).error ?? "바꾸지 못했습니다.");
    await reloadCategories();
  }

  async function addChild(c: Category) {
    const name = prompt(`“${c.path}” 아래에 만들 분류 이름`);
    if (!name) return;
    const res = await fetch("/api/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, parentId: c.id }) });
    if (!res.ok) setError((await res.json()).error ?? "만들지 못했습니다.");
    await reloadCategories();
  }

  async function moveCategory(c: Category, parentId: number | null) {
    setError("");
    const res = await fetch(`/api/categories/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parentId }) });
    if (!res.ok) setError((await res.json()).error ?? "옮기지 못했습니다.");
    await reloadCategories();
  }

  async function removeCategory(c: Category) {
    if (!confirm(`“${c.path}” 분류를 지울까요? 속한 논문 ${c.count}편은 미분류가 됩니다.`)) return;
    setError("");
    const res = await fetch(`/api/categories/${c.id}`, { method: "DELETE" });
    if (!res.ok) setError((await res.json()).error ?? "지우지 못했습니다.");
    await reloadCategories();
  }

  return (
    <div data-testid="settings">
      <section className={ui.card}>
        <h2>AI</h2>
        <p data-testid="ai-status">
          현재: {PROVIDER_LABEL[status.provider as AiProviderId] ?? status.provider} · 모델 {status.model || "(미정)"} ·{" "}
          {status.provider === "local" || status.provider === "mock" ? "키 불필요" : status.hasKey ? "API 키 있음" : "API 키 없음"}
        </p>
        {status.problem && <p className={ui.note}>{status.problem}</p>}
        <p className={ui.muted}>
          API 키는 이 화면에서 입력하지 않습니다. 시스템 환경변수(<code>OPENAI_API_KEY</code>, <code>ANTHROPIC_API_KEY</code>, <code>NVIDIA_API_KEY</code>) 또는 앱 폴더의 <code>.env.local</code>에 넣고 서버를 다시 시작하세요.
        </p>
        <div className={ui.grid2}>
          <label className={ui.field}>
            <span>사용할 AI</span>
            <select className={ui.select} value={provider} onChange={(e) => setProvider(e.target.value)} data-testid="provider">
              <option value="">환경변수 설정 따르기 (지금: {PROVIDER_LABEL[status.provider as AiProviderId] ?? status.provider})</option>
              <option value="nvidia">NVIDIA 무료 API (클라우드)</option>
              <option value="openai">OpenAI (클라우드, 유료)</option>
              <option value="anthropic">Anthropic Claude (클라우드, 유료)</option>
              <option value="local">내 컴퓨터의 모델 (Ollama 등, 민감 자료도 가능)</option>
            </select>
          </label>
          <label className={ui.field}>
            <span>요약 모델 ID</span>
            <input className={ui.input} list="model-list" value={model} onChange={(e) => setModel(e.target.value)} placeholder="예: vendor/model-name" data-testid="model" />
            <datalist id="model-list">
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <label className={ui.field}>
            <span>그림 해석용 모델 ID (선택)</span>
            <input className={ui.input} list="model-list" value={visionModel} onChange={(e) => setVisionModel(e.target.value)} data-testid="vision-model" />
          </label>
          <label className={ui.field}>
            <span>임베딩 모델 ID (선택)</span>
            <input className={ui.input} list="model-list" value={embedModel} onChange={(e) => setEmbedModel(e.target.value)} data-testid="embed-model" />
          </label>
        </div>
        <div className={ui.row} style={{ marginTop: 10 }}>
          <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={loadModels} data-testid="load-models">
            모델 목록 불러오기
          </button>
        </div>
      </section>

      <section className={ui.card}>
        <h2>연구 동향</h2>
        <label className={ui.field}>
          <span>조회 기간 (최근 몇 년)</span>
          <select className={ui.select} value={years} onChange={(e) => setYears(Number(e.target.value))} data-testid="years">
            {[1, 2, 3, 5, 10].map((y) => (
              <option key={y} value={y}>
                최근 {y}년
              </option>
            ))}
          </select>
        </label>
      </section>

      <div className={ui.row} style={{ marginTop: 12 }}>
        <button type="button" className={ui.btn} onClick={save} data-testid="save-settings">
          설정 저장
        </button>
        {msg && <span className={ui.ok} role="status" data-testid="settings-msg">{msg}</span>}
        {error && <span className={ui.error} role="alert" data-testid="settings-error">{error}</span>}
      </div>

      <section className={ui.card} id="categories">
        <h2>분류</h2>
        <p className={ui.muted}>큰 분류 아래에 세부 분류를 둘 수 있습니다(최대 4단계). 예: 배터리 › 양극재 › 삼원계. 논문은 가장 구체적인 분류에 담고, 위 분류에서도 함께 보입니다.</p>
        <ul style={{ listStyle: "none", padding: 0 }} data-testid="category-list">
          {categories.map((c) => {
            const below = new Set(categories.filter((x) => x.path.startsWith(`${c.path} › `)).map((x) => x.id));
            return (
              <li key={c.id} className={ui.row} style={{ marginBottom: 6, paddingLeft: c.depth * 20 }}>
                <strong>{c.name}</strong>{" "}
                <span className={ui.muted}>
                  {c.count}편{c.total !== c.count ? ` (하위 포함 ${c.total}편)` : ""}
                </span>
                <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={() => renameCategory(c)}>
                  이름 바꾸기
                </button>
                <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={() => addChild(c)} data-testid={`add-child-${c.name}`}>
                  하위 추가
                </button>
                <select className={ui.select} value={c.parentId ?? ""} onChange={(e) => moveCategory(c, e.target.value === "" ? null : Number(e.target.value))} aria-label={`${c.name}의 상위 분류`} data-testid={`move-cat-${c.name}`}>
                  <option value="">최상위</option>
                  {categories
                    .filter((x) => x.id !== c.id && !below.has(x.id))
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.path} 아래
                      </option>
                    ))}
                </select>
                <button type="button" className={`${ui.btn} ${ui.danger}`} onClick={() => removeCategory(c)} data-testid={`del-cat-${c.name}`}>
                  지우기
                </button>
              </li>
            );
          })}
          {categories.length === 0 && <li className={ui.muted}>아직 없습니다. AI가 논문을 분석하면서 제안하거나 직접 만들 수 있습니다.</li>}
        </ul>
        <div className={ui.row}>
          <input className={ui.input} value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="새 분류 (예: 배터리 > 양극재 > 삼원계)" data-testid="new-category" style={{ minWidth: 280 }} />
          <button type="button" className={ui.btn} onClick={addCategory} data-testid="add-category">
            추가
          </button>
        </div>
      </section>

      <section className={ui.card}>
        <h2>외부 전송 기록</h2>
        <p className={ui.muted}>이 앱이 외부 서비스로 무엇을 보냈는지(어디로, 어떤 종류, 몇 바이트)와 막은 요청의 기록입니다. 내용 자체는 저장하지 않습니다.</p>
        <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={loadEgress}>
          새로고침
        </button>
        <div className={ui.tableWrap}>
          <table className={ui.table} data-testid="egress-table">
            <thead>
              <tr>
                <th>시각</th>
                <th>목적지</th>
                <th>종류</th>
                <th>논문</th>
                <th>크기</th>
                <th>결과</th>
              </tr>
            </thead>
            <tbody>
              {egress.map((r) => (
                <tr key={r.id}>
                  <td>{r.at.replace("T", " ").slice(0, 19)}</td>
                  <td>{r.destination}</td>
                  <td>{r.kind}</td>
                  <td>{r.paperId?.slice(0, 8) ?? "-"}</td>
                  <td>{r.bytes.toLocaleString()}B</td>
                  <td className={r.allowed ? ui.ok : ui.error}>{r.allowed ? "보냄" : `막음 (${r.reason})`}</td>
                </tr>
              ))}
              {egress.length === 0 && (
                <tr>
                  <td colSpan={6} className={ui.muted}>
                    아직 외부로 보낸 것이 없습니다.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
