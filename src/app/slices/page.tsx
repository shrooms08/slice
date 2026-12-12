import { Suspense } from "react";
import { MySlices } from "@/components/slices/MySlices";

export default function SlicesPage() {
  return (
    <main className="my-slices mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <h1 className="text-3xl font-semibold">My Slices</h1>
      <Suspense fallback={<p className="text-foreground/60">Loading your slices...</p>}>
        <MySlices />
      </Suspense>
    </main>
  );
}
