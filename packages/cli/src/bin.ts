import { runCli } from "./runner.js";

declare const __EMBEDDED_REPORT_TEMPLATE__: string | undefined;

const embeddedTemplateHtml =
  typeof __EMBEDDED_REPORT_TEMPLATE__ === "string" ? __EMBEDDED_REPORT_TEMPLATE__ : undefined;

const exitCode = await runCli(process.argv.slice(2), {
  stdout(text: string) {
    process.stdout.write(text);
  },
  stderr(text: string) {
    process.stderr.write(text);
  },
  embeddedTemplateHtml,
});

process.exitCode = exitCode;
