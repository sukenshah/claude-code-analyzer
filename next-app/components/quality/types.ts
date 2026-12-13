/** Response of /api/quality. */
export interface QualitySession {
  sessionId: string; projectName: string; projectKey: string | null; title: string; startTime: string | null;
  durationMinutes: number; outcome: string | null; helpfulness: string | null; sessionType: string | null;
  gitCommits: number; gitPushes: number; linesAdded: number; linesRemoved: number; toolErrors: number;
  interruptions: number; friction: string[]; cost: number | null;
}
export interface QualityProject {
  projectName: string; projectKey: string | null; sessions: number; scoredSessions: number; achievedRate: number;
  gitCommits: number; linesAdded: number; avgDurationMinutes: number; totalCost: number;
}
export interface QualityData {
  hasData: boolean;
  global: {
    scoredSessions: number; metaSessions: number; successRate: number; frictionRate: number; avgDurationMinutes: number;
    totalDurationMinutes: number; totalCommits: number; totalPushes: number; totalLinesAdded: number; totalLinesRemoved: number;
    totalFilesModified: number; totalInterruptions: number; totalToolErrors: number;
  };
  roi: { totalCost: number; costPerCommit: number; costPerFileModified: number; costPer100Lines: number; linesPerDollar: number; costPerMinute: number; costPerSession: number };
  toolReliability: { totalToolCalls: number; totalToolErrors: number; errorRatePct: number };
  costByGoalCategory: Array<{ name: string; cost: number }>;
  costByLanguage: Array<{ name: string; cost: number }>;
  outcomeCounts: Record<string, number>;
  helpfulnessCounts: Record<string, number>;
  sessionTypeCounts: Record<string, number>;
  primarySuccessCounts: Record<string, number>;
  satisfactionCounts: Record<string, number>;
  frictionCounts: Record<string, number>;
  topGoalCategories: Array<{ name: string; count: number }>;
  topTools: Array<{ name: string; count: number }>;
  languageMix: Array<{ name: string; count: number }>;
  costByOutcome: { achievedAvgCost: number; notAchievedAvgCost: number; achievedCount: number; notAchievedCount: number };
  featureAdoption: Array<{ name: string; count: number; pct: number }>;
  frictionFeed: Array<{ sessionId: string; projectName: string; outcome: string | null; frictionTypes: string[]; detail: string }>;
  recentSessions: QualitySession[];
  projectBreakdown: QualityProject[];
}
