import PaperUploader from "@/components/PaperUploader";

export default function Home() {
  return (
    <main>
      <h1>Paper Lens</h1>
      <p>논문 PDF를 올리면 쪽마다 글자를 읽어 냅니다. 글자 계층이 없는 스캔본은 OCR로 읽습니다.</p>
      <PaperUploader />
    </main>
  );
}
