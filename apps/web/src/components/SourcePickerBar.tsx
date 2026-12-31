import type { DemoScenario, DemoScenarioId } from "@agent-trace-audit/core";
import { useRef, useState } from "react";

interface FileSystemFileHandleLike {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}

interface FileSystemDirectoryHandleLike {
  kind: "directory";
  name: string;
  values(): AsyncIterable<FileSystemFileHandleLike | FileSystemDirectoryHandleLike>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: () => Promise<FileSystemDirectoryHandleLike>;
}

interface SourcePickerBarProps {
  scenarios: readonly DemoScenario[];
  activeScenarioId: DemoScenarioId | null;
  onSelectScenario: (id: DemoScenarioId) => void;
  onFileSelected: (file: File) => void;
  isParsing: boolean;
  parseProgress: { bytesRead: number; totalBytes: number } | null;
  parseError: string | null;
}

async function findFirstTraceFile(
  dir: FileSystemDirectoryHandleLike,
  depth = 0,
): Promise<File | null> {
  if (depth > 3) {
    return null;
  }
  for await (const entry of dir.values()) {
    if (entry.kind === "file" && /\.(jsonl|json)$/i.test(entry.name)) {
      return entry.getFile();
    }
    if (entry.kind === "directory") {
      const nested = await findFirstTraceFile(entry, depth + 1);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

export function SourcePickerBar({
  scenarios,
  activeScenarioId,
  onSelectScenario,
  onFileSelected,
  isParsing,
  parseProgress,
  parseError,
}: SourcePickerBarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);

  const supportsDirectoryPicker =
    typeof window !== "undefined" &&
    typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === "function";

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    setDirError(null);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const handlePickFolder = async () => {
    const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker;
    if (!picker) {
      return;
    }
    setDirError(null);
    try {
      const dirHandle = await picker();
      const file = await findFirstTraceFile(dirHandle);
      if (!file) {
        setDirError("No .jsonl or .json trace file found in the selected folder.");
        return;
      }
      onFileSelected(file);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setDirError(err instanceof Error ? err.message : "Failed to read selected folder.");
    }
  };

  const progressPct =
    parseProgress && parseProgress.totalBytes > 0
      ? Math.min(100, Math.round((parseProgress.bytesRead / parseProgress.totalBytes) * 100))
      : null;

  return (
    <section
      data-testid="source-picker-bar"
      aria-label="Trace source selector"
      className="rounded border border-slate-200 bg-white p-4"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-stretch lg:justify-between">
        {/* Bundled demo scenarios */}
        <div className="flex-1">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Bundled Demo Traces
            </span>
            <span className="font-mono text-[11px] text-emerald-700">
              100% local · CSP connect-src &apos;none&apos;
            </span>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {scenarios.map((scenario) => {
              const active = activeScenarioId === scenario.id;
              return (
                <button
                  key={scenario.id}
                  type="button"
                  data-testid={`demo-scenario-${scenario.id}`}
                  onClick={() => onSelectScenario(scenario.id)}
                  className={`rounded border px-3 py-2 text-left transition ${
                    active
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <div className="font-mono text-xs font-semibold">{scenario.id}</div>
                  <div
                    className={`mt-0.5 text-[11px] leading-snug ${
                      active ? "text-slate-300" : "text-slate-500"
                    }`}
                  >
                    {scenario.label}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Local dropzone + folder picker */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col justify-between rounded border border-dashed p-3 lg:w-80 ${
            isDragging ? "border-slate-900 bg-slate-100" : "border-slate-300 bg-slate-50/60"
          }`}
        >
          <div>
            <div className="text-xs font-medium text-slate-800">Inspect a local trace file</div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Drop Claude Code / Codex <code className="font-mono">.jsonl</code> or Gemini{" "}
              <code className="font-mono">.json</code> — parsed in a Web Worker.
            </p>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".jsonl,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setDirError(null);
                  onFileSelected(file);
                }
                e.target.value = "";
              }}
            />
            <button
              type="button"
              disabled={isParsing}
              onClick={() => fileInputRef.current?.click()}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Choose File
            </button>
            <button
              type="button"
              disabled={!supportsDirectoryPicker || isParsing}
              onClick={handlePickFolder}
              title={
                supportsDirectoryPicker
                  ? "Pick a local trace directory"
                  : "Folder picker requires File System Access API (use Choose File or drag-and-drop)"
              }
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Open Folder
            </button>
            {!supportsDirectoryPicker && (
              <span className="text-[10px] text-slate-400">
                Folder API unsupported — use file picker
              </span>
            )}
          </div>
        </div>
      </div>

      {isParsing && (
        <div className="mt-3 flex items-center gap-3 rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
          <span>Parsing trace in Web Worker…</span>
          {progressPct !== null && <span className="tabular-nums">{progressPct}%</span>}
        </div>
      )}

      {(parseError || dirError) && (
        <div
          role="alert"
          className="mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
        >
          {parseError ?? dirError}
        </div>
      )}
    </section>
  );
}
