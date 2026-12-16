import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { DM_Mono, Host_Grotesk } from "next/font/google";
import { SolanaProviders } from "@/components/providers/SolanaProviders";
import { INTRO_SCRIPT, IntroOverlay } from "@/components/brand/IntroOverlay";
import { HOW_STORY_SCRIPT } from "@/lib/how-story";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { TestModeBanner } from "@/components/layout/TestModeBanner";
import { PauseWhenHidden } from "@/components/ui/PauseOffscreen";
import "./globals.css";

// Host Grotesk for everything; DM Mono only on ticket stubs and drift tags.
const hostGrotesk = Host_Grotesk({
  variable: "--font-host-grotesk",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
  adjustFontFallback: true,
});

const dmMono = DM_Mono({
  variable: "--font-dm-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  adjustFontFallback: true,
});

export const metadata: Metadata = {
  title: "Slice",
  description: "Buy what you love with any token. Get a slice of the company behind it.",
};

// Fill the whole display on phones; the bottom bar and nav keep clear of the home indicator,
// notches and in-wallet browser toolbars with env(safe-area-inset-*).
export const viewport: Viewport = {
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the scripts below may set data-intro and data-how (the Home story)
    // on <html> before hydration.
    <html lang="en" className={`${hostGrotesk.variable} ${dmMono.variable} antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: INTRO_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: HOW_STORY_SCRIPT }} />
      </head>
      <body>
        <IntroOverlay />
        <PauseWhenHidden />
        <SolanaProviders>
          <Suspense fallback={null}>
            <TestModeBanner />
          </Suspense>
          <div className="frame">
            <SiteHeader />
            <main className="flex flex-1 flex-col gap-2 min-[720px]:gap-4">{children}</main>
            <SiteFooter />
          </div>
        </SolanaProviders>
      </body>
    </html>
  );
}
