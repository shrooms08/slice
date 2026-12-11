import { Suspense } from "react";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SolanaProviders } from "@/components/providers/SolanaProviders";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { TestModeBanner } from "@/components/layout/TestModeBanner";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Slice",
  description: "Buy what you love with any token. Get a slice of the company behind it.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SolanaProviders>
          <SiteHeader />
          <Suspense fallback={null}>
            <TestModeBanner />
          </Suspense>
          <div className="flex flex-1 flex-col">{children}</div>
          <SiteFooter />
        </SolanaProviders>
      </body>
    </html>
  );
}
