import { describe, expect, test } from "vitest";
import { redactSecrets, sanitizePath, truncateSnippet } from "../src/redact.js";

describe("redactSecrets", () => {
  test("redacts API keys, GitHub tokens, Bearer headers, JWTs, PEM blocks, AWS keys, and secret query params", () => {
    const input = [
      "OPENAI=sk-proj-abc12345678901234567890",
      "GH_CLASSIC=ghp_1234567890abcdef1234567890abcdef1234",
      "GH_FINE=github_pat_1234567890_abcdefghij1234567890",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
      "STANDALONE_JWT=eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VyIjoiYWxpY2UifQ.c2lnbmF0dXJlMTIz",
      "AWS=AKIAIOSFODNN7EXAMPLE",
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC\n-----END PRIVATE KEY-----",
      "URL=https://api.example.com/hook?api_key=xyz&page=2&access_token=tok&sig=deadbeef&secret=shhh&password=pw123&token=t999&key=k777",
    ].join("\n");

    const redacted = redactSecrets(input);

    expect(redacted).not.toContain("sk-proj-abc12345678901234567890");
    expect(redacted).not.toContain("ghp_1234567890abcdef1234567890abcdef1234");
    expect(redacted).not.toContain("github_pat_1234567890_abcdefghij1234567890");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(redacted).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(redacted).not.toContain("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC");
    expect(redacted).not.toContain("api_key=xyz");
    expect(redacted).not.toContain("access_token=tok");
    expect(redacted).not.toContain("sig=deadbeef");
    expect(redacted).not.toContain("secret=shhh");
    expect(redacted).not.toContain("password=pw123");
    expect(redacted).not.toContain("token=t999");
    expect(redacted).not.toContain("key=k777");

    expect(redacted).toContain("page=2");
    expect(redacted).toContain("https://api.example.com/hook?");
    expect(redacted).toContain("[REDACTED]");
  });

  test("redacts unterminated PEM private keys and PGP private key blocks", () => {
    const unterminatedPem =
      "stderr before key\n-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEAv1234567890truncated";
    const redactedPem = redactSecrets(unterminatedPem);

    expect(redactedPem).toContain("stderr before key");
    expect(redactedPem).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(redactedPem).not.toContain("MIIEpAIBAAKCAQEAv1234567890truncated");
    expect(redactedPem).toContain("[REDACTED]");

    const pgpBlock = [
      "before pgp",
      "-----BEGIN PGP PRIVATE KEY BLOCK-----",
      "lQOYBGX1234567890secretbody",
      "-----END PGP PRIVATE KEY BLOCK-----",
      "after pgp",
    ].join("\n");
    const redactedPgp = redactSecrets(pgpBlock);

    expect(redactedPgp).toContain("before pgp");
    expect(redactedPgp).toContain("after pgp");
    expect(redactedPgp).not.toContain("lQOYBGX1234567890secretbody");
    expect(redactedPgp).toContain("[REDACTED]");

    const unterminatedPgp = "prefix\n-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBGX99999truncated";
    const redactedUnterminatedPgp = redactSecrets(unterminatedPgp);

    expect(redactedUnterminatedPgp).toContain("prefix");
    expect(redactedUnterminatedPgp).not.toContain("lQOYBGX99999truncated");
    expect(redactedUnterminatedPgp).toContain("[REDACTED]");
  });
});

describe("sanitizePath", () => {
  test("sanitizes Windows backslash paths, strips home prefixes, and handles cwd relativity", () => {
    expect(sanitizePath("C:\\Users\\alice\\repo\\src\\index.ts", "C:\\Users\\alice\\repo")).toBe(
      "src/index.ts",
    );
    expect(sanitizePath("C:\\Users\\alice\\repo\\src\\index.ts", "c:\\users\\alice\\repo\\")).toBe(
      "src/index.ts",
    );
    expect(sanitizePath("/home/bob/secret/app.ts")).toBe("~/secret/app.ts");
    expect(sanitizePath("/Users/carol/project/main.ts")).toBe("~/project/main.ts");
    expect(sanitizePath("C:\\Users\\alice\\notes\\todo.md")).toBe("~/notes/todo.md");
    expect(sanitizePath("D:\\Code\\foo\\bar.ts")).toBe("D:/Code/foo/bar.ts");
    expect(sanitizePath("src/utils/helper.ts")).toBe("src/utils/helper.ts");
  });
});

describe("truncateSnippet", () => {
  test("truncates snippets cleanly to 240 chars by default after redacting", () => {
    const padding = "x".repeat(225);
    const raw = `${padding} key=sk-proj-abc12345678901234567890 trailing text that exceeds limit`;

    const result = truncateSnippet(raw);

    expect(result.length).toBeLessThanOrEqual(240);
    expect(result).not.toContain("sk-proj");
    expect(result).not.toContain("abc1234567890");
    expect(result.endsWith("...")).toBe(true);

    const shortResult = truncateSnippet("short clean text", 240);
    expect(shortResult).toBe("short clean text");
  });
});
