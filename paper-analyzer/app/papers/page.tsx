import Link from "next/link";
import { listPapers } from "@/lib/storage/papers";

export const dynamic = "force-dynamic";

// Placeholder list; the full records screen (search, categories, notes) replaces it in step 5.
export default async function PapersPage() {
  const papers = await listPapers();
  return (
    <main>
      <h1>기록</h1>
      {papers.length === 0 && <p>아직 분석한 논문이 없습니다.</p>}
      <ul>
        {papers.map((p) => (
          <li key={p.id}>
            <Link href={`/papers/${p.id}`}>{p.title ?? p.fileName}</Link> · {p.pageCount}쪽
          </li>
        ))}
      </ul>
    </main>
  );
}
