import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type PluginOption } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

function renameIndexToReportHtml(): Plugin {
  return {
    name: "rename-index-to-report-html",
    enforce: "post",
    generateBundle(_options, bundle) {
      const entry = bundle["index.html"];
      if (entry) {
        entry.fileName = "report.html";
        delete bundle["index.html"];
        bundle["report.html"] = entry;
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react() as unknown as PluginOption,
    tailwindcss() as unknown as PluginOption,
    viteSingleFile() as unknown as PluginOption,
    renameIndexToReportHtml(),
  ],
  define: {
    __REPORT_MODE__: "true",
  },
  resolve: {
    alias: {
      "./lib/demo-runtime": fileURLToPath(
        new URL("./src/lib/demo-runtime.report-stub.ts", import.meta.url),
      ),
    },
  },
  build: {
    outDir: "dist-report",
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
  },
});
