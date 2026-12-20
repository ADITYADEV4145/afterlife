export function tirionModelRequestsUsed(payload: Record<string, unknown>): number {
  const tirionResult = payload.tirionResult;
  const tirionResultRecord =
    tirionResult !== null && typeof tirionResult === 'object' && !Array.isArray(tirionResult)
      ? (tirionResult as Record<string, unknown>)
      : undefined;
  const modelSteps =
    payload.model_steps ?? tirionResultRecord?.model_steps ?? tirionResultRecord?.modelRequests;
  if (Array.isArray(modelSteps)) return modelSteps.length;
  return typeof modelSteps === 'number' && Number.isInteger(modelSteps) && modelSteps >= 0
    ? modelSteps
    : 1;
}
