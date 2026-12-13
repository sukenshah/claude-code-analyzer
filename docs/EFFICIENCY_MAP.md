# /efficiency card map (current card -> new page / tab)

| Current card | New page | Tab |
|---|---|---|
| CostReconciliation | Spend | Reconciliation (summary strip on Overview) |
| SubagentAnalytics | Agents & Automation | Subagents |
| SkillAnalytics | Spend | Skills & artifacts (also linked from Agents & Automation > Skills & plugins) |
| ArtifactAnalytics | Spend | Skills & artifacts |
| BackgroundTasks | Agents & Automation | Background & scheduled (preview card on Subagents) |
| Context Size | Context & Memory | Context size |
| Cost per Prompt | Spend | Overview (distribution + top 5), Prompts (full list) |
| Spend by Origin | Spend | Overview |
| Spend by Effort | Spend | Overview |
| Cache-Miss Waste | Spend | Cache economics (KPI on Overview) |
| Thinking Drops | Spend | Cache economics |
| Where Time Goes | Time & Activity | Where time goes (summary on Activity) |
| Subagent vs Main Cost | Agents & Automation | Subagents (split bar) |
| Ephemeral TTL | Spend | Cache economics |
| Weekday | Time & Activity | Activity (merged into hour x weekday heatmap) |
| Hour | Time & Activity | Activity (merged into hour x weekday heatmap) |
| Turn Duration | Time & Activity | Where time goes (KPI on Activity) |
| Thinking | Time & Activity | Where time goes |
| Tool Reliability | Quality & Output | Reliability |
| Permission Denials & API Errors | Quality & Output | Reliability |
| Most-churned Files | Quality & Output | Code churn |
| API Requests | Quality & Output | API requests |
| Spend by Permission Mode | Agents & Automation | Permissions |
| Permissions & Bash Health | Agents & Automation | Permissions |
| Hook Overhead | Agents & Automation | Hooks (preview card on Subagents) |
| Queued messages | Time & Activity | Cadence & queue |
| Model switching | Spend | Cache economics (switching invalidates cache); model mix on Overview |

Notes: Turn cadence (no card of its own today) goes to Time & Activity > Cadence & queue. Context & Memory tabs (Context size, Compaction, Limits, Instructions & memory) take only Context Size from /efficiency; the rest come from other existing pages.
