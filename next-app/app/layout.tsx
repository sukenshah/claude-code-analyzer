import type { Metadata } from "next";
import { Suspense } from "react";
import { Inter } from "next/font/google";
import "./globals.css";
import { PageFallback } from "@/components/PageFallback";
import { ClientLayout } from "@/components/ClientLayout";

export const metadata: Metadata = {
  title: "Claude Code Analyzer",
};

// Exposed as --font-inter; globals.css falls back to system-ui if it fails to load.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

// Applies the saved theme before first paint (no flash). Key: localStorage `claude-theme`.
const themeScript = `(function(){try{var s=localStorage.getItem('claude-theme');var t=s?s:window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t;}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" className={inter.variable} suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <ClientLayout>
          {/* Pages read URL params (useFilters/useActiveTab) and need a Suspense boundary. */}
          <Suspense fallback={<PageFallback />}>{children}</Suspense>
        </ClientLayout>
      </body>
    </html>
  );
}
