const SCRIPT_ESCAPE_MAP: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

const SCRIPT_UNSAFE_RE = /[<>&\u2028\u2029]/g;

export function serializeSafeJsonForScriptTag(value: unknown): string {
  const json = JSON.stringify(value) ?? "null";
  return json.replace(SCRIPT_UNSAFE_RE, (ch) => SCRIPT_ESCAPE_MAP[ch] ?? ch);
}
