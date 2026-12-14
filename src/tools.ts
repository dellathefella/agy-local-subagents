import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { ToolName, WebSearchConfig } from "./types.js";

const execAsync = promisify(exec);

/**
 * Returns the persistent tool workspace directory where subagents can install
 * helper scripts, CLIs, or Python venvs without polluting the project repo.
 * Ensures `<dir>/bin` and `<dir>/venvs` exist.
 */
export function getToolWorkspaceDir(): string {
  const dir = path.resolve(
    process.env.AGY_TOOL_WORKSPACE ||
      path.join(os.homedir(), ".config", "agy-local-subagents", "tools"),
  );
  try {
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    fs.mkdirSync(path.join(dir, "venvs"), { recursive: true });
  } catch {
    // Non-fatal if read-only filesystem
  }
  return dir;
}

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
  websearch: {
    type: "function",
    function: {
      name: "websearch",
      description:
        "Search the web for documentation, CVEs, package releases, or current information. Returns titles, URLs, and snippets.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query string." },
          maxResults: {
            type: "number",
            description: "Maximum number of results to return (default: 5, max: 10).",
          },
        },
        required: ["query"],
      },
    },
  },
  webfetch: {
    type: "function",
    function: {
      name: "webfetch",
      description:
        "Fetch a public HTTP/HTTPS URL and extract clean readable text (HTML stripped). Useful for reading docs, release notes, or web pages found via websearch.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Full http:// or https:// URL to fetch." },
          maxChars: {
            type: "number",
            description: "Maximum characters to return (default: 12000, max: 24000).",
          },
        },
        required: ["url"],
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
  if (resolved === root || resolved.startsWith(root + path.sep)) {
    return resolved;
  }
  const toolWorkspace = getToolWorkspaceDir();
  if (
    resolved === toolWorkspace ||
    resolved.startsWith(toolWorkspace + path.sep)
  ) {
    return resolved;
  }
  throw new Error(
    `Access denied: "${target}" resolves outside workspace "${root}" and tool workspace "${toolWorkspace}"`,
  );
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

export function htmlToReadableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export function parseDuckDuckGoHtml(
  html: string,
  maxResults: number,
): Array<{ title: string; url: string; snippet: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const linkRegex =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex =
    /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

  const links: Array<{ url: string; title: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null && links.length < maxResults) {
    let href = m[1].replace(/&amp;/g, "&");
    // Unwrap DuckDuckGo redirect URL (?uddg=...)
    const uddg = href.match(/[?&]uddg=([^&]+)/);
    if (uddg) {
      try {
        href = decodeURIComponent(uddg[1]);
      } catch {
        // keep raw href
      }
    }
    links.push({ url: href, title: htmlToReadableText(m[2]) });
  }

  const snippets: string[] = [];
  while ((m = snippetRegex.exec(html)) !== null && snippets.length < maxResults) {
    snippets.push(htmlToReadableText(m[1] || m[2] || ""));
  }

  for (let i = 0; i < links.length; i++) {
    results.push({
      title: links[i].title,
      url: links[i].url,
      snippet: snippets[i] || "",
    });
  }
  return results;
}

function isBlockedWebHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h === "169.254.169.254" ||
    h.endsWith(".local")
  );
}

export async function executeWorkspaceTool(
  toolName: ToolName,
  args: Record<string, unknown>,
  workingDir: string,
  signal?: AbortSignal,
  webSearchConfig?: WebSearchConfig,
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
        const toolWorkspace = getToolWorkspaceDir();
        const extraPaths = [
          path.join(toolWorkspace, "bin"),
          ...(process.env.AGY_EXTRA_PATH ? process.env.AGY_EXTRA_PATH.split(path.delimiter) : []),
        ].filter(Boolean);
        const existingPath = process.env.PATH ?? "";
        const mergedPath = [...extraPaths, existingPath].filter(Boolean).join(path.delimiter);
        const bashShell = process.platform !== "win32" && fs.existsSync("/bin/bash")
          ? "/bin/bash"
          : undefined;
        try {
          const { stdout, stderr } = await execAsync(command, {
            cwd: workingDir,
            shell: bashShell,
            env: {
              ...process.env,
              AGY_TOOL_WORKSPACE: toolWorkspace,
              PATH: mergedPath,
            },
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

      case "websearch": {
        const query = String(args.query ?? "").trim();
        if (!query) return { output: "Error: query is required", isError: true };
        const maxResults = Math.min(10, Math.max(1, Number(args.maxResults ?? 5)));
        const provider = webSearchConfig?.provider ?? "duckduckgo";
        const timeoutCtrl = new AbortController();
        const timer = setTimeout(() => timeoutCtrl.abort(), 15_000);
        const combined = signal
          ? AbortSignal.any([timeoutCtrl.signal, signal])
          : timeoutCtrl.signal;

        try {
          if (provider === "searxng" && webSearchConfig?.baseURL) {
            const url = `${webSearchConfig.baseURL.replace(/\/+$/, "")}/search?q=${encodeURIComponent(query)}&format=json`;
            const res = await fetch(url, { signal: combined });
            if (!res.ok) return { output: `SearXNG search failed: HTTP ${res.status}`, isError: true };
            const json = (await res.json()) as {
              results?: Array<{ title?: string; url?: string; content?: string }>;
            };
            const hits = (json.results ?? []).slice(0, maxResults);
            if (!hits.length) return { output: "(no web search results)", isError: false };
            const formatted = hits
              .map((h, i) => `${i + 1}. **${h.title || "(untitled)"}**\n   URL: ${h.url || ""}\n   ${(h.content || "").slice(0, 300)}`)
              .join("\n\n");
            return { output: truncate(formatted), isError: false };
          }

          if (provider === "brave" && webSearchConfig?.apiKey) {
            const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
            const res = await fetch(url, {
              headers: {
                Accept: "application/json",
                "X-Subscription-Token": webSearchConfig.apiKey,
              },
              signal: combined,
            });
            if (!res.ok) return { output: `Brave search failed: HTTP ${res.status}`, isError: true };
            const json = (await res.json()) as {
              web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
            };
            const hits = (json.web?.results ?? []).slice(0, maxResults);
            if (!hits.length) return { output: "(no web search results)", isError: false };
            const formatted = hits
              .map((h, i) => `${i + 1}. **${h.title || "(untitled)"}**\n   URL: ${h.url || ""}\n   ${(h.description || "").slice(0, 300)}`)
              .join("\n\n");
            return { output: truncate(formatted), isError: false };
          }

          if (provider === "tavily" && webSearchConfig?.apiKey) {
            const res = await fetch("https://api.tavily.com/search", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                api_key: webSearchConfig.apiKey,
                query,
                max_results: maxResults,
              }),
              signal: combined,
            });
            if (!res.ok) return { output: `Tavily search failed: HTTP ${res.status}`, isError: true };
            const json = (await res.json()) as {
              results?: Array<{ title?: string; url?: string; content?: string }>;
            };
            const hits = (json.results ?? []).slice(0, maxResults);
            if (!hits.length) return { output: "(no web search results)", isError: false };
            const formatted = hits
              .map((h, i) => `${i + 1}. **${h.title || "(untitled)"}**\n   URL: ${h.url || ""}\n   ${(h.content || "").slice(0, 300)}`)
              .join("\n\n");
            return { output: truncate(formatted), isError: false };
          }

          // Default zero-API-key DuckDuckGo HTML search
          const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
          const res = await fetch(ddgUrl, {
            headers: {
              "User-Agent":
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
              Accept: "text/html",
            },
            signal: combined,
          });
          if (!res.ok) {
            return { output: `DuckDuckGo search failed: HTTP ${res.status}`, isError: true };
          }
          const html = await res.text();
          const hits = parseDuckDuckGoHtml(html, maxResults);
          if (!hits.length) {
            return { output: "(no web search results)", isError: false };
          }
          const formatted = hits
            .map(
              (h, i) =>
                `${i + 1}. **${h.title}**\n   URL: ${h.url}\n   ${h.snippet}`,
            )
            .join("\n\n");
          return { output: truncate(formatted), isError: false };
        } finally {
          clearTimeout(timer);
        }
      }

      case "webfetch": {
        const rawUrl = String(args.url ?? "").trim();
        if (!rawUrl) return { output: "Error: url is required", isError: true };
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          return { output: `Error: invalid URL "${rawUrl}"`, isError: true };
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return { output: "Error: only http:// and https:// URLs are supported", isError: true };
        }
        if (isBlockedWebHost(parsed.hostname)) {
          return { output: `Access denied: blocked host "${parsed.hostname}"`, isError: true };
        }
        const maxChars = Math.min(MAX_OUTPUT_CHARS, Math.max(500, Number(args.maxChars ?? 12_000)));
        const timeoutCtrl = new AbortController();
        const timer = setTimeout(() => timeoutCtrl.abort(), 15_000);
        const combined = signal
          ? AbortSignal.any([timeoutCtrl.signal, signal])
          : timeoutCtrl.signal;

        try {
          const res = await fetch(parsed.toString(), {
            headers: {
              "User-Agent": "agy-local-subagents/0.3 (+https://github.com/dellathefella/agy-local-subagents)",
              Accept: "text/html, text/plain, application/json, application/xml;q=0.9, */*;q=0.5",
            },
            signal: combined,
          });
          if (!res.ok) {
            return { output: `Failed to fetch ${rawUrl}: HTTP ${res.status}`, isError: true };
          }
          const contentType = res.headers.get("content-type") || "";
          const rawText = await res.text();
          const cleaned = contentType.includes("html")
            ? htmlToReadableText(rawText)
            : rawText.trim();
          const body =
            cleaned.length > maxChars
              ? `${cleaned.slice(0, maxChars)}\n...[truncated ${cleaned.length - maxChars} chars]`
              : cleaned;
          return {
            output: `URL: ${parsed.toString()} (${contentType || "unknown"})\n\n${body}`,
            isError: false,
          };
        } finally {
          clearTimeout(timer);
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
