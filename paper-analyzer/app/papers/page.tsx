import Link from "next/link";
import { listRecords } from "@/lib/records";
import styles from "./workspace.module.css";

export const dynamic = "force-dynamic";

export default function PapersPage() {
  const n = listRecords().length;
  return (
    <div className={styles.empty} data-testid="workspace-empty">
      <h1>논문 작업 공간</h1>
      <p>
        {n === 0
          ? "아직 올린 논문이 없습니다. 논문 PDF를 올리면 왼쪽 분류에 쌓입니다."
          : `논문 ${n}편이 저장되어 있습니다. 왼쪽에서 분류를 고르고 논문을 선택하면 가운데에 본문, 오른쪽에 요약이 열립니다.`}
      </p>
      <Link href="/" className={styles.cta}>
        + 새 논문 올리기
      </Link>
    </div>
  );
}
