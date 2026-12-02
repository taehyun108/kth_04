import RecordsList from "@/components/RecordsList";
import { listCategories, listRecords } from "@/lib/records";

export const dynamic = "force-dynamic";

export default function PapersPage() {
  return (
    <main>
      <h1>기록</h1>
      <RecordsList initial={listRecords()} categories={listCategories()} />
    </main>
  );
}
