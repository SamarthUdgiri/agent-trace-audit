import { serializeSafeJsonForScriptTag, type AuditReport } from "@agent-trace-audit/core";

export const AUDIT_DATA_PLACEHOLDER = "__AUDIT_DATA_PLACEHOLDER__";
export const AUDIT_DATA_SCRIPT_TAG = `<script id="__AUDIT_DATA__" type="application/json">${AUDIT_DATA_PLACEHOLDER}</script>`;

/**
 * Injects a safely escaped JSON payload into the compiled single-file HTML template.
 * Replaces the exact data <script> tag (verified to occur exactly once) using a replacer
 * callback so special replacement tokens ($&, $', $`) in the JSON are never interpreted.
 */
export function buildStandaloneHtml(report: AuditReport, templateHtml: string): string {
  const occurrences = templateHtml.split(AUDIT_DATA_SCRIPT_TAG).length - 1;
  if (occurrences === 0) {
    throw new Error(`Report HTML template is missing ${AUDIT_DATA_SCRIPT_TAG}.`);
  }
  if (occurrences > 1) {
    throw new Error(
      `Report HTML template contains ${occurrences} occurrences of ${AUDIT_DATA_SCRIPT_TAG}; expected exactly 1.`,
    );
  }
  const safeJson = serializeSafeJsonForScriptTag(report);
  const replacementTag = `<script id="__AUDIT_DATA__" type="application/json">${safeJson}</script>`;
  return templateHtml.replace(AUDIT_DATA_SCRIPT_TAG, () => replacementTag);
}
