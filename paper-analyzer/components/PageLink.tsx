"use client";

import { gotoPage } from "@/lib/ui/events";
import styles from "./PageLink.module.css";

/** "3쪽": a button that opens the paper's text at that page (and marks the quoted passage). */
export default function PageLink({ page, quote }: { page: number; quote?: string }) {
  return (
    <button type="button" className={styles.link} onClick={() => gotoPage({ page, quote })} title="본문에서 이 쪽 보기" data-testid="goto-page">
      {page}쪽
    </button>
  );
}
