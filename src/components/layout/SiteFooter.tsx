import { Logo } from "@/components/brand/Logo";

export function SiteFooter() {
  return (
    <footer className="site-footer panel panel-light grain">
      <div className="inner flex flex-col items-start gap-3 min-[720px]:flex-row min-[720px]:items-center min-[720px]:justify-between">
        <Logo className="h-[22px] w-auto text-[var(--ink)]" />
        <div className="flex flex-col gap-1 text-[13px] text-[var(--ink-3)] min-[720px]:flex-row min-[720px]:gap-6">
          <span>Slice is not affiliated with any brand shown. Token icons are the token issuers&apos; own, provided through CoinGecko.</span>
          <span>
            Data provided by{" "}
            <a href="https://www.coingecko.com" target="_blank" rel="noopener" className="link-under">
              CoinGecko
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
}
