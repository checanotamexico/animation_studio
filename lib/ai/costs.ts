import type { Tables } from "@/types/database";

export function recordedGenerationCost(task: Pick<Tables<"generation_tasks">,
  "status" | "cost_currency" | "estimated_cost_amount" | "actual_cost_amount">) {
  if (task.cost_currency !== "USD") return 0;
  return task.actual_cost_amount ?? (task.status === "COMPLETED" ? task.estimated_cost_amount ?? 0 : 0);
}
