export const recommendationTasks = {
  function_tool_calling: "Function and tool calling",
  long_running_reliability_recovery: "Long-running agent reliability",
  decision_accuracy_calibration: "System One decision accuracy",
} as const;

export const systemOneScopes = {
  overall: "Overall",
  english: "English",
  french: "French",
  arabic: "Arabic",
} as const;

export type RecommendationTask = keyof typeof recommendationTasks;
export type SystemOneScope = keyof typeof systemOneScopes;
