import CategorySidebar, { type SidebarPaper } from "@/components/CategorySidebar";
import { listCategories, listRecords } from "@/lib/records";
import styles from "./workspace.module.css";

export const dynamic = "force-dynamic";

/** The workspace around every /papers screen: the category tree and paper list on the left stay while the rest changes. */
export default function PapersLayout({ children }: LayoutProps<"/papers">) {
  const papers: SidebarPaper[] = listRecords().map((r) => ({
    id: r.id,
    title: r.title ?? r.fileName,
    categoryId: r.categoryId,
    relevant: r.relevant,
    pageCount: r.pageCount,
    year: r.year,
  }));
  return (
    <div className={styles.shell}>
      <CategorySidebar categories={listCategories()} papers={papers} />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
