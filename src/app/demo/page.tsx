import { DemoFlow } from "@/components/demo/DemoFlow";

// Demo: the whole flow with fixed sample data and live prices. No wallet, no funds, nothing sent.
export default function DemoPage() {
  return (
    <main className="demo-page mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold">Demo</h1>
        <p className="sample-label font-semibold">SAMPLE DATA, no real transaction</p>
        <p className="text-foreground/60">
          A guided sample of buying GTA 6 with a token and getting a slice of Take-Two. Balances are made up; prices are live.
        </p>
      </div>
      <DemoFlow />
    </main>
  );
}
