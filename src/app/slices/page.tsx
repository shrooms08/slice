import { Suspense } from "react";
import { MySlices } from "@/components/slices/MySlices";
import { SlicesPanel } from "@/components/slices/SlicesView";

export default function SlicesPage() {
  return (
    <>
      <h1 className="sr-only">My Slices</h1>
      <Suspense
        fallback={
          <SlicesPanel>
            <p className="body-dark text-[17px]">Loading your slices...</p>
          </SlicesPanel>
        }
      >
        <MySlices />
      </Suspense>
    </>
  );
}
