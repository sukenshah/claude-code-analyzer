import { NextResponse } from "next/server";
import { readStatsCache, buildLongTermHistory } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";

export async function GET() {
  try {
    const result = await ensureLoaded();
    const jsonl = result.summary.dailyStats.map((d) => ({
      date: d.date, cost: d.cost, tokens: d.input_tokens + d.output_tokens,
    }));
    return NextResponse.json(buildLongTermHistory(readStatsCache(), jsonl));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
