const REDACTED = "[REDACTED]";

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;

const UNTERMINATED_PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*$/g;

const BEARER_TOKEN_RE = /(\bBearer\s+)[^\s"'`]+/gi;

const JWT_RE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]+=*/g;

const GITHUB_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;

const SK_API_KEY_RE = /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g;

const AWS_ACCESS_KEY_RE = /\bAKIA[0-9A-Z]{16}\b/g;

const SECRET_QUERY_PARAM_RE =
  /([?&](?:token|key|secret|password|api_key|access_token|sig)=)([^&#\s"'`]+)/gi;

const WINDOWS_HOME_RE = /^[A-Za-z]:\/Users\/[^/]+(\/.*)?$/i;
const MACOS_HOME_RE = /^\/Users\/[^/]+(\/.*)?$/;
const LINUX_HOME_RE = /^\/home\/[^/]+(\/.*)?$/;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:\//;

export function redactSecrets(text: string): string {
  if (text.length === 0) {
    return text;
  }

  return text
    .replace(PEM_PRIVATE_KEY_RE, REDACTED)
    .replace(UNTERMINATED_PRIVATE_KEY_RE, REDACTED)
    .replace(BEARER_TOKEN_RE, `$1${REDACTED}`)
    .replace(JWT_RE, REDACTED)
    .replace(GITHUB_TOKEN_RE, REDACTED)
    .replace(SK_API_KEY_RE, REDACTED)
    .replace(AWS_ACCESS_KEY_RE, REDACTED)
    .replace(SECRET_QUERY_PARAM_RE, `$1${REDACTED}`);
}

function normalizePosixSlashes(raw: string): string {
  const withForwardSlashes = raw.replace(/\\/g, "/");
  const collapsed = withForwardSlashes.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && !/^[A-Za-z]:\/$/.test(collapsed)) {
    return collapsed.replace(/\/+$/, "");
  }
  return collapsed;
}

export function sanitizePath(rawPath: string, cwd?: string): string {
  const trimmed = rawPath.replace(/^\uFEFF/, "").trim();
  if (trimmed.length === 0) {
    return "";
  }

  let normalized = normalizePosixSlashes(trimmed);

  if (cwd && cwd.trim().length > 0) {
    const normalizedCwd = normalizePosixSlashes(cwd.trim());
    const caseInsensitive =
      WINDOWS_DRIVE_RE.test(normalized) && WINDOWS_DRIVE_RE.test(normalizedCwd);
    const cmpPath = caseInsensitive ? normalized.toLowerCase() : normalized;
    const cmpCwd = caseInsensitive ? normalizedCwd.toLowerCase() : normalizedCwd;

    if (cmpPath === cmpCwd) {
      return ".";
    }

    const prefix = cmpCwd.endsWith("/") ? cmpCwd : `${cmpCwd}/`;
    if (cmpPath.startsWith(prefix)) {
      normalized = normalized.slice(prefix.length);
      return redactSecrets(normalized);
    }
  }

  const winHomeMatch = WINDOWS_HOME_RE.exec(normalized);
  if (winHomeMatch) {
    normalized = `~${winHomeMatch[1] ?? ""}`;
  } else {
    const macHomeMatch = MACOS_HOME_RE.exec(normalized);
    if (macHomeMatch) {
      normalized = `~${macHomeMatch[1] ?? ""}`;
    } else {
      const linuxHomeMatch = LINUX_HOME_RE.exec(normalized);
      if (linuxHomeMatch) {
        normalized = `~${linuxHomeMatch[1] ?? ""}`;
      }
    }
  }

  return redactSecrets(normalized);
}

export function truncateSnippet(text: string, maxLen = 240): string {
  const redacted = redactSecrets(text);
  if (maxLen <= 0) {
    return "";
  }
  if (redacted.length <= maxLen) {
    return redacted;
  }
  if (maxLen <= 3) {
    return redacted.slice(0, maxLen);
  }
  return `${redacted.slice(0, maxLen - 3)}...`;
}
