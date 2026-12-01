import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Paper Lens",
  description: "논문 PDF를 항목별로 요약하고 연구 흐름을 쌓아 가는 개인용 앱",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
