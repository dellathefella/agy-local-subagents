import fs from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { ToolName } from "./types.js";

const execAsync = promisify(exec);

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "__pycache__",
  ".venv",
  "venv",
  "target",
]);

const MAX_OUTPUT_CHARS = 24_000;

export interface OpenAIToolSchema {
  type: "function";
  function: {
    name: ToolName;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const TOOL_SCHEMAS: Record<ToolName, OpenAIToolSchema> = {
  read: {
    type: "function",
    function: {
      name: "read",
      description:
        "Read a file from the workspace with 1-based line numbers. Use offset and limit for large files.",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "Path relative to workspace or absolute path inside workspace." },
          offset: { type: "number", description: "1-based start line number (default: 1)." },
          limit: { type: "number", description: "Maximum number of lines to read (default: 250)." },
        },
        required: ["filePath"],
      },
    },
  },
  write: {
    type: "function",
    function: {
      name: "write",
      description: "Create or overwrite a file in the workspace (creates parent directories automatically).",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "Path relative to workspace or absolute path inside workspace." },
          content: { type: "string", description: "Full file content to write." },
        },
        required: ["filePath", "content"],
      },
    },
  },
  edit: {
    type: "function",
    function: {
      name: "edit",
      description:
        "Replace exact text in an existing file. Fails if oldString is not found or matches multiple times unless replaceAll is true.",
      parameters: {
        type: "object",
        properties: {
          filePath: { type: "string", description: "Path to the file to edit." },
          oldString: { type: "string", description: "Exact existing text to replace." },
          newString: { type: "string", description: "Replacement text." },
          replaceAll: { type: "boolean", description: "Replace all occurrences (default: false)." },
        },
        required: ["filePath", "oldString", "newString"],
      },
    },
  },
  glob: {
    type: "function",
    function: {
      name: "glob",
      description: "Find files in the workspace matching a glob pattern (e.g., '**/*.ts', 'src/**/*.json').",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Glob pattern to match file paths." },
          path: { type: "string", description: "Optional subdirectory to search in." },
        },
        required: ["pattern"],
      },
    },
  },
  grep: {
    type: "function",
    function: {
      name: "grep",
      description: "Search file contents in the workspace using a regular expression.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Regular expression pattern to search for." },
          path: { type: "string", description: "Optional subdirectory or file to search in." },
          include: { type: "string", description: "Optional glob filter for filenames (e.g., '*.ts')." },
        },
        required: ["pattern"],
      },
    },
  },
  list: {
    type: "function",
    function: {
      name: "list",
      description: "List files and directories at a given path in the workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path relative to workspace (default: '.')." },
          depth: { type: "number", description: "Maximum recursion depth (default: 2)." },
        },
      },
    },
  },
  bash: {
    type: "function",
    function: {
      name: "bash",
      description: "Run a shell command in the workspace directory and return stdout/stderr.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute." },
          timeoutMs: { type: "number", description: "Timeout in milliseconds (default: 30000, max: 120000)." },
        },
        required: ["command"],
      },
    },
  },
};

export function getEnabledToolSchemas(
  toolMap: Record<ToolName, boolean>,
): OpenAIToolSchema[] {
  // Deterministic alphabetical ordering maximizes GPU KV prefix cache hits
  return (Object.entries(toolMap) as [ToolName, boolean][])
    .filter(([, enabled]) => enabled)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name]) => TOOL_SCHEMAS[name]);
}

function resolveWorkspacePath(workingDir: string, target: string): string {
  const root = path.resolve(workingDir);
  const resolved = path.resolve(root, target);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(
      `Access denied: "${target}" resolves outside workspace "${root}"`,
    );
  }
  return resolved;
}

function globToRegExp(glob: string): RegExp {
  let regex = "^";
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 3;
        } else {
          regex += ".*";
          i += 2;
        }
      } else {
        regex += "[^/]*";
        i += 1;
      }
    } else if (ch === "?") {
      regex += "[^/]";
      i += 1;
    } else if (".+^${}()|[]\\".includes(ch)) {
      regex += "\\" + ch;
      i += 1;
    } else {
      regex += ch;
      i += 1;
    }
  }
  regex += "$";
  return new RegExp(regex);
}

function walkFiles(dir: string, root: string, out: string[], maxFiles = 2000): void {
  if (out.length >= maxFiles) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= maxFiles) return;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkFiles(path.join(dir, entry.name), root, out, maxFiles);
    } else if (entry.isFile()) {
      out.push(path.relative(root, path.join(dir, entry.name)).split(path.sep).join("/"));
    }
  }
}

function truncate(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n...[truncated ${text.length - MAX_OUTPUT_CHARS} chars]`;
}

export async function executeWorkspaceTool(
  toolName: ToolName,
  args: Record<string, unknown>,
  workingDir: string,
  signal?: AbortSignal,
): Promise<{ output: string; isError: boolean }> {
  try {
    switch (toolName) {
      case "read": {
        const filePath = resolveWorkspacePath(workingDir, String(args.filePath ?? ""));
        const offset = Math.max(1, Number(args.offset ?? 1));
        const limit = Math.min(1000, Math.max(1, Number(args.limit ?? 250)));
        const raw = fs.readFileSync(filePath, "utf8");
        const lines = raw.split(/\r?\n/);
        const slice = lines.slice(offset - 1, offset - 1 + limit);
        const formatted = slice
          .map((line, idx) => `${offset + idx}: ${line}`)
          .join("\n");
        const header = `File: ${path.relative(workingDir, filePath)} (lines ${offset}-${offset + slice.length - 1} of ${lines.length})\n`;
        return { output: truncate(header + formatted), isError: false };
      }

      case "write": {
        const filePath = resolveWorkspacePath(workingDir, String(args.filePath ?? ""));
        const content = String(args.content ?? "");
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, content, "utf8");
        return {
          output: `Wrote ${content.length} bytes to ${path.relative(workingDir, filePath)}`,
          isError: false,
        };
      }

      case "edit": {
        const filePath = resolveWorkspacePath(workingDir, String(args.filePath ?? ""));
        const oldString = String(args.oldString ?? "");
        const newString = String(args.newString ?? "");
        const replaceAll = Boolean(args.replaceAll ?? false);
        if (!oldString) {
          return { output: "Error: oldString must be non-empty", isError: true };
        }
        const raw = fs.readFileSync(filePath, "utf8");
        const usesCrlf = raw.includes("\r\n");
        const normRaw = usesCrlf ? raw.replace(/\r\n/g, "\n") : raw;
        const normOld = oldString.replace(/\r\n/g, "\n");
        const normNew = newString.replace(/\r\n/g, "\n");
        const occurrences = normRaw.split(normOld).length - 1;
        if (occurrences === 0) {
          return { output: `Error: oldString not found in ${args.filePath}`, isError: true };
        }
        if (occurrences > 1 && !replaceAll) {
          return {
            output: `Error: oldString matched ${occurrences} times in ${args.filePath}. Provide more context or set replaceAll=true.`,
            isError: true,
          };
        }
        const updatedNorm = replaceAll
          ? normRaw.split(normOld).join(normNew)
          : normRaw.replace(normOld, normNew);
        const finalContent = usesCrlf
          ? updatedNorm.replace(/\n/g, "\r\n")
          : updatedNorm;
        fs.writeFileSync(filePath, finalContent, "utf8");
        return {
          output: `Updated ${path.relative(workingDir, filePath)} (${replaceAll ? occurrences : 1} replacement${occurrences > 1 && replaceAll ? "s" : ""})`,
          isError: false,
        };
      }

      case "glob": {
        const pattern = String(args.pattern ?? "**/*");
        const baseDir = resolveWorkspacePath(workingDir, String(args.path ?? "."));
        const allFiles: string[] = [];
        walkFiles(baseDir, baseDir, allFiles);
        const matcher = globToRegExp(pattern);
        const matched = allFiles.filter((f) => matcher.test(f));
        return {
          output: matched.length > 0 ? truncate(matched.join("\n")) : "(no files matched)",
          isError: false,
        };
      }

      case "grep": {
        const pattern = String(args.pattern ?? "");
        if (!pattern) return { output: "Error: pattern is required", isError: true };
        const regex = new RegExp(pattern, "i");
        const includeRegex = args.include ? globToRegExp(String(args.include)) : null;
        const targetPath = resolveWorkspacePath(workingDir, String(args.path ?? "."));

        const filesToSearch: string[] = [];
        const stat = fs.statSync(targetPath);
        if (stat.isFile()) {
          filesToSearch.push(path.relative(workingDir, targetPath).split(path.sep).join("/"));
        } else {
          walkFiles(targetPath, workingDir, filesToSearch);
        }

        const hits: string[] = [];
        for (const rel of filesToSearch) {
          if (hits.length >= 200) break;
          if (includeRegex && !includeRegex.test(path.basename(rel)) && !includeRegex.test(rel)) {
            continue;
          }
          const full = path.join(workingDir, rel);
          let content: string;
          try {
            const st = fs.statSync(full);
            if (st.size > 512_000) continue;
            content = fs.readFileSync(full, "utf8");
            if (content.includes("\0")) continue;
          } catch {
            continue;
          }
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (regex.test(lines[i])) {
              hits.push(`${rel}:${i + 1}: ${lines[i].slice(0, 200)}`);
              if (hits.length >= 200) break;
            }
          }
        }
        return {
          output: hits.length > 0 ? truncate(hits.join("\n")) : "(no matches)",
          isError: false,
        };
      }

      case "list": {
        const baseDir = resolveWorkspacePath(workingDir, String(args.path ?? "."));
        const maxDepth = Math.min(5, Math.max(1, Number(args.depth ?? 2)));
        const lines: string[] = [];
        const walk = (dir: string, depth: number, prefix: string) => {
          if (depth > maxDepth || lines.length >= 500) return;
          let entries: fs.Dirent[];
          try {
            entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
          } catch {
            return;
          }
          for (const entry of entries) {
            if (lines.length >= 500) break;
            if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
            const suffix = entry.isDirectory() ? "/" : "";
            lines.push(`${prefix}${entry.name}${suffix}`);
            if (entry.isDirectory()) {
              walk(path.join(dir, entry.name), depth + 1, prefix + "  ");
            }
          }
        };
        walk(baseDir, 1, "");
        return {
          output: lines.length > 0 ? truncate(lines.join("\n")) : "(empty directory)",
          isError: false,
        };
      }

      case "bash": {
        const command = String(args.command ?? "").trim();
        if (!command) return { output: "Error: command is required", isError: true };
        const timeoutMs = Math.min(120_000, Math.max(1000, Number(args.timeoutMs ?? 30_000)));
        try {
          const { stdout, stderr } = await execAsync(command, {
            cwd: workingDir,
            timeout: timeoutMs,
            maxBuffer: 2 * 1024 * 1024,
            signal,
          });
          const combined = [stdout, stderr ? `[stderr]\n${stderr}` : ""]
            .filter(Boolean)
            .join("\n");
          return { output: truncate(combined || "(command exited 0 with no output)"), isError: false };
        } catch (err: unknown) {
          const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
          const combined = [
            `Command failed (exit code ${e.code ?? "unknown"}): ${e.message ?? ""}`,
            e.stdout ? `[stdout]\n${e.stdout}` : "",
            e.stderr ? `[stderr]\n${e.stderr}` : "",
          ]
            .filter(Boolean)
            .join("\n");
          return { output: truncate(combined), isError: true };
        }
      }
    }
  } catch (err: unknown) {
    return {
      output: `Error executing ${toolName}: ${err instanceof Error ? err.message : String(err)}`,
      isError: true,
    };
  }
}
