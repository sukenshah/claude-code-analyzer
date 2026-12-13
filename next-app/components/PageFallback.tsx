import { Skeleton } from "@/components/ui";

/** Shown while a page's search-param hooks resolve (root Suspense fallback). */
export function PageFallback() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <Skeleton width={220} height={28} />
      <div style={{ height: 8 }} />
      <Skeleton width={360} height={14} />
      <div style={{ height: 24 }} />
      <Skeleton lines={3} height={80} />
      <div style={{ height: 16 }} />
      <Skeleton lines={5} height={18} />
    </div>
  );
}
