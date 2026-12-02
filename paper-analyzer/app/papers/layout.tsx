import CategorySidebar from "@/components/CategorySidebar";
import { listCategories, listSidebarPapers } from "@/lib/records";
import styles from "./workspace.module.css";

export const dynamic = "force-dynamic";

/** The workspace around every /papers screen: the category tree and paper list on the left stay while the rest changes. */
export default function PapersLayout({ children }: LayoutProps<"/papers">) {
  return (
    <div className={styles.shell}>
      <CategorySidebar categories={listCategories()} papers={listSidebarPapers()} />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
