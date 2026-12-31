export * from "./schema.js";
export * from "./redact.js";
export * from "./pricing.js";
export {
  TraceParseError,
  detectFormat,
  parseTrace,
  parseTraceStream,
  type ParseTraceOptions,
  type TraceAdapter,
} from "./adapters/index.js";
export {
  classifyToolInvocation,
  extractToolOutcomeStatus,
  classifySessionEnd,
  extractClaimedCategories,
  type ToolClassification,
  type RawOutcomeInput,
  type SessionEndState,
  type ClaimedCategories,
} from "./rules/classify.js";
export {
  evaluateVerification,
  type VerificationEvaluation,
  type EvaluateVerificationOptions,
} from "./rules/fake-done.js";
export { evaluateCacheAndLoops, type CacheAndLoopEvaluation } from "./rules/cache-thrash.js";
export { auditSession, auditTrace, auditTraceStream, buildBatchReport } from "./audit.js";
export { DEMO_SCENARIOS, type DemoScenario, type DemoScenarioId } from "./fixtures/index.js";
export { formatAuditMarkdown, formatBatchMarkdown } from "./formatters/markdown.js";
export { serializeSafeJsonForScriptTag } from "./formatters/html-escape.js";
