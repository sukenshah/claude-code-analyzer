"use client";

import { useRouter } from "next/navigation";
import { Card, EmptyState } from "@/components/ui";
import s from "./InsightsClient.module.css";

export function InsightsClient({ reportExists }: { reportExists: boolean }) {
  const router = useRouter();
  const check = <button className={s.btn} onClick={() => router.refresh()}>Check again</button>;

  if (!reportExists) {
    return (
      <Card>
        <EmptyState title="No insights report found" action={check}>
          Run <code>/insights</code> in any Claude Code session to generate one.
        </EmptyState>
      </Card>
    );
  }

  return (
    <div className={s.wrap}>
      <div className={s.bar}><button className={s.btn} onClick={() => router.refresh()}>Reload report</button></div>
      <iframe src="/api/insights/report" className={s.frame} title="Claude Code Insights" />
    </div>
  );
}
