import { serializeSafeJsonForScriptTag, type AuditReport } from "@agent-trace-audit/core";

export const AUDIT_DATA_PLACEHOLDER = "__AUDIT_DATA_PLACEHOLDER__";

/**
 * Injects a safely escaped JSON payload into the compiled single-file HTML template.
 * Uses a replacer callback so special replacement tokens ($&, $', $`) in the JSON are never interpreted.
 */
export function buildStandaloneHtml(report: AuditReport, templateHtml: string): string {
  if (!templateHtml.includes(AUDIT_DATA_PLACEHOLDER)) {
    throw new Error(`Report HTML template is missing ${AUDIT_DATA_PLACEHOLDER}.`);
  }
  const safeJson = serializeSafeJsonForScriptTag(report);
  return templateHtml.replace(AUDIT_DATA_PLACEHOLDER, () => safeJson);
}
