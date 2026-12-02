import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Paper Lens",
  description: "논문 PDF를 항목별로 요약하고 연구 흐름을 쌓아 가는 개인용 앱",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko">
      <body>
        <nav className="topnav" aria-label="주요 메뉴">
          <Link href="/papers" className="brand">
            Paper Lens
          </Link>
          <Link href="/">새 논문</Link>
          <Link href="/papers">논문 작업 공간</Link>
          <span className="spacer" />
          <Link href="/settings">설정</Link>
        </nav>
        {children}
      </body>
    </html>
  );
}
