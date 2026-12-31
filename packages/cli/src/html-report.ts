import { serializeSafeJsonForScriptTag, type AuditReport } from "@agent-trace-audit/core";

export const AUDIT_DATA_PLACEHOLDER_TAG =
  '<script id="__AUDIT_DATA__" type="application/json">__AUDIT_DATA_PLACEHOLDER__</script>';

export function renderHtmlReport(report: AuditReport, templateHtml: string): string {
  const occurrences = templateHtml.split(AUDIT_DATA_PLACEHOLDER_TAG).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `HTML report template must contain exactly 1 audit data placeholder tag, found ${occurrences}.`,
    );
  }

  const escapedJson = serializeSafeJsonForScriptTag(report);
  const replacementTag = `<script id="__AUDIT_DATA__" type="application/json">${escapedJson}</script>`;

  // Replacer callback prevents '$' replacement patterns ($&, $', $1, etc.) in untrusted report data.
  return templateHtml.replace(AUDIT_DATA_PLACEHOLDER_TAG, () => replacementTag);
}
