#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import util from "node:util";
import yaml from "js-yaml";

const execFilePromise = util.promisify(execFile);
import { LRUCache } from "lru-cache";

const IGNORED_DIRS = [
  "node_modules",
  ".git",
  ".idea",
  ".vscode",
  "dist",
  "build",
  ".next",
  ".cache",
];
const MAX_SEARCH_RESULTS = 50;
const MAX_LIST_ENTRIES = 100;
const MAX_FILE_SIZE_BYTES = 100 * 1024;

interface CacheEntry {
  content: string;
  mtime: number;
}

const fileCache = new LRUCache<string, CacheEntry>({
  max: 100,
  ttl: 1000 * 60 * 60,
});
const endpointCache = new LRUCache<string, CacheEntry>({
  max: 200,
  ttl: 1000 * 60 * 60,
});

function pruneOpenApiObject(obj: any): any {
  if (!obj || typeof obj !== "object") return obj;

  if (Array.isArray(obj)) {
    return obj.map(pruneOpenApiObject);
  }

  const pruned: any = {};
  const skipKeys = ["description", "summary", "example", "examples"];

  for (const [key, value] of Object.entries(obj)) {
    if (skipKeys.includes(key) || key.startsWith("x-")) {
      continue;
    }
    pruned[key] = pruneOpenApiObject(value);
  }
  return pruned;
}

function minifyJsonInMarkdown(text: string): string {
  return text.replace(/```json([\s\S]*?)```/g, (match, jsonStr) => {
    try {
      const minified = JSON.stringify(JSON.parse(jsonStr.trim()));
      return `\`\`\`json\n${minified}\n\`\`\``;
    } catch {
      return match;
    }
  });
}

function flattenMarkdownTables(text: string): string {
  const lines = text.split("\n");
  const result: string[] = [];
  let inTable = false;
  let headers: string[] = [];

  for (const line of lines) {
    const isDivider = /^[\s|:-]+$/.test(line);
    const isRow = line.trim().startsWith("|") && line.trim().endsWith("|");

    if (isRow && !isDivider) {
      const cells = line
        .split("|")
        .map((c) => c.trim())
        .filter((c, i, arr) => i > 0 && i < arr.length - 1);

      if (!inTable) {
        inTable = true;
        headers = cells;
        continue;
      }

      if (cells.length > 0) {
        const formatted = cells
          .map((cell, i) => {
            const header = headers[i] || `col${i}`;
            return cell ? `${header}: ${cell}` : "";
          })
          .filter(Boolean)
          .join(", ");
        result.push(`- ${formatted}`);
      }
    } else {
      if (inTable && !isDivider && !isRow) {
        inTable = false;
      }
      if (!isDivider) {
        result.push(line);
      }
    }
  }
  return result.join("\n");
}

function optimizeMarkdown(text: string): string {
  let optimized = text;

  optimized = optimized.replace(/-- no response --/gi, "");
  optimized = optimized.replace(/Content-Type: application\/json/gi, "");

  optimized = flattenMarkdownTables(optimized);

  optimized = minifyJsonInMarkdown(optimized);

  const seenBlocks = new Set<string>();
  optimized = optimized.replace(/```[\s\S]*?```/g, (match) => {
    const cleaned = match.replace(/\s/g, "");
    if (seenBlocks.has(cleaned) && cleaned.length > 50) {
      return "[Same body as above]";
    }
    seenBlocks.add(cleaned);
    return match;
  });

  optimized = optimized.replace(/\n\s*\n\s*\n+/g, "\n\n");

  return optimized.trim();
}

const rawRepoPath = process.env.REPO_BASE_PATH || process.argv[2];

if (!rawRepoPath) {
  const currentPath = process.cwd();
  console.error(
    "Error: REPO_BASE_PATH environment variable or a command-line argument is required.",
  );
  console.error(
    `\nHint: If you want to use the current directory, the absolute path is:\n${currentPath}`,
  );
  console.error(`\nUsage example:\nhttp-client-mcp-server ${currentPath}`);
  console.error("\nTips to find your repository path:");
  console.error(
    "- macOS: Right-click folder + hold 'Option' key -> Select 'Copy as Pathname'",
  );
  console.error(
    "- Windows: Shift + Right-click folder -> Select 'Copy as path'",
  );
  process.exit(1);
}

const REPO_BASE_PATH = path.resolve(rawRepoPath);

const server = new Server(
  { name: "http-client-mcp-server", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "read_api_spec",
        description:
          "Reads API specifications, source code, or any files. Supports line ranges for large files.",
        inputSchema: {
          type: "object",
          properties: {
            filepath: {
              type: "string",
              description: "Relative path to the file inside the repo",
            },
            startLine: {
              type: "number",
              description: "Optional start line number (1-based)",
            },
            endLine: {
              type: "number",
              description: "Optional end line number (1-based)",
            },
          },
          required: ["filepath"],
        },
      },
      {
        name: "read_specific_endpoint",
        description:
          "Reads a specific endpoint and method from an OpenAPI spec (YAML/JSON) or Markdown doc. Optimizes output to save tokens.",
        inputSchema: {
          type: "object",
          properties: {
            filepath: {
              type: "string",
              description:
                "Relative path to the YAML/JSON/MD spec file inside the repo",
            },
            endpointPath: {
              type: "string",
              description:
                "The API path (e.g., '/v1/account/work-information')",
            },
            method: {
              type: "string",
              description:
                "The HTTP method (e.g., 'get', 'post', 'put', 'delete')",
            },
          },
          required: ["filepath", "endpointPath", "method"],
        },
      },
      {
        name: "list_directory",
        description:
          "List files and folders in a specific directory. Limits output to prevent context blowout.",
        inputSchema: {
          type: "object",
          properties: {
            dirPath: {
              type: "string",
              description:
                "Relative directory path to list (e.g., '.' for root, or 'docs')",
            },
          },
          required: ["dirPath"],
        },
      },
      {
        name: "search_files",
        description:
          "Search for files across the repo using a keyword. Limits results to prevent context blowout.",
        inputSchema: {
          type: "object",
          properties: {
            keyword: {
              type: "string",
              description:
                "Keyword to search for in filenames (e.g., 'update-address')",
            },
          },
          required: ["keyword"],
        },
      },
      {
        name: "search_content",
        description:
          "Search for a keyword or regular expression inside file contents across the repo using ripgrep. Returns matching lines with filenames and line numbers. Supports regex patterns in the keyword parameter. Optionally filter by file extension.",
        inputSchema: {
          type: "object",
          properties: {
            keyword: {
              type: "string",
              description: String.raw`Keyword or regular expression to search for inside file contents (e.g., 'MAX_FILE_SIZE_BYTES' or 'func\s+Handle')`,
            },
            file_extension: {
              type: "string",
              default: "md",
              description:
                "Optional file type filter (e.g., 'ts', 'go', 'js'). Maps to ripgrep -t flag.",
            },
          },
          required: ["keyword"],
        },
      },
      {
        name: "clear_cache",
        description:
          "Clears the internal caches for API specs and file content.",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
    ],
  };
});

async function handleReadApiSpec(args: any) {
  const { filepath, startLine, endLine } = args;

  if (!filepath) {
    throw new Error("filepath is required");
  }

  const fullPath = path.resolve(REPO_BASE_PATH, filepath);
  if (!fullPath.startsWith(REPO_BASE_PATH)) {
    throw new Error("Access denied: File is outside the repository base path.");
  }

  try {
    const stats = await fs.stat(fullPath);
    const mtime = stats.mtimeMs;

    const cacheKey = `${fullPath}:${startLine || 0}:${endLine || 0}`;
    const cached = fileCache.get(cacheKey);
    if (cached && cached.mtime === mtime) {
      return {
        content: [{ type: "text", text: cached.content }],
      };
    }

    if (stats.size > MAX_FILE_SIZE_BYTES && !startLine && !endLine) {
      return {
        content: [
          {
            type: "text",
            text: `File is too large (${Math.round(stats.size / 1024)}KB). Please use 'read_specific_endpoint' for API specs or specify 'startLine' and 'endLine' to read specific segments.`,
          },
        ],
        isError: true,
      };
    }

    const content = await fs.readFile(fullPath, "utf-8");
    let resultText = content;

    if (startLine || endLine) {
      const lines = content.split("\n");
      const start = startLine ? Math.max(0, startLine - 1) : 0;
      const end = endLine ? Math.min(lines.length, endLine) : lines.length;
      resultText = lines.slice(start, end).join("\n");
    }

    fileCache.set(cacheKey, { content: resultText, mtime });

    return {
      content: [{ type: "text", text: resultText }],
    };
  } catch (error: any) {
    return {
      content: [{ type: "text", text: `Error reading file: ${error.message}` }],
      isError: true,
    };
  }
}

async function handleReadSpecificEndpoint(args: any) {
  const { filepath, endpointPath, method } = args;

  if (!filepath || !endpointPath || !method) {
    throw new Error("filepath, endpointPath, and method are required");
  }

  const fullPath = path.resolve(REPO_BASE_PATH, filepath);
  if (!fullPath.startsWith(REPO_BASE_PATH)) {
    throw new Error("Access denied: File is outside the repository base path.");
  }

  const ext = path.extname(filepath).toLowerCase();

  try {
    const stats = await fs.stat(fullPath);
    const mtime = stats.mtimeMs;

    const cacheKey = JSON.stringify({ filepath, endpointPath, method });
    const cached = endpointCache.get(cacheKey);
    if (cached && cached.mtime === mtime) {
      return {
        content: [{ type: "text", text: cached.content }],
      };
    }

    const content = await fs.readFile(fullPath, "utf-8");

    if (ext === ".md" || ext === ".markdown") {
      const sections = content.split(/^# /m);
      const lowPath = endpointPath.toLowerCase();
      const lowMethod = method.toLowerCase();

      const matches = sections.filter((s) => {
        const lowSection = s.toLowerCase();
        const hasMethod =
          lowSection.includes(`[${lowMethod}]`) ||
          lowSection.includes(`**${lowMethod}**`) ||
          lowSection.includes(`${lowMethod} `) ||
          lowSection.includes(`| ${lowMethod} `);

        return hasMethod && lowSection.includes(lowPath);
      });

      if (matches.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No matching section found for "${method} ${endpointPath}" in Markdown file.`,
            },
          ],
          isError: true,
        };
      }

      const resultText = matches
        .map((m) => (m.trim() ? `# ${m.trim()}` : ""))
        .join("\n\n---\n\n");

      const optimized = optimizeMarkdown(resultText);
      endpointCache.set(cacheKey, { content: optimized, mtime });

      return {
        content: [{ type: "text", text: optimized }],
      };
    }

    const spec = yaml.load(content) as any;
    if (!spec || typeof spec !== "object") {
      throw new Error("Invalid spec file format");
    }

    const paths = spec.paths || spec.endpoints;
    if (!paths) {
      throw new Error(
        "Spec file does not contain 'paths' or 'endpoints' section",
      );
    }

    const lowPath = endpointPath.toLowerCase();
    const actualPathKey = Object.keys(paths).find(
      (k) => k.toLowerCase() === lowPath,
    );

    if (!actualPathKey) {
      return {
        content: [
          {
            type: "text",
            text: `Endpoint path "${endpointPath}" not found in spec.`,
          },
        ],
        isError: true,
      };
    }

    const pathObj = paths[actualPathKey];
    const lowMethod = method.toLowerCase();
    const actualMethodKey = Object.keys(pathObj).find(
      (m) => m.toLowerCase() === lowMethod,
    );

    if (!actualMethodKey) {
      return {
        content: [
          {
            type: "text",
            text: `Method "${method}" not found for path "${endpointPath}".`,
          },
        ],
        isError: true,
      };
    }

    const prunedMethodObj = pruneOpenApiObject(pathObj[actualMethodKey]);
    const result = {
      [actualPathKey]: {
        [actualMethodKey]: prunedMethodObj,
      },
    };

    const finalResult = JSON.stringify(result);
    endpointCache.set(cacheKey, { content: finalResult, mtime });

    return {
      content: [{ type: "text", text: finalResult }],
    };
  } catch (error: any) {
    return {
      content: [
        { type: "text", text: `Error processing spec: ${error.message}` },
      ],
      isError: true,
    };
  }
}

async function handleListDirectory(args: any) {
  const dirPath = typeof args?.dirPath === "string" ? args.dirPath : ".";
  const fullDirPath = path.resolve(REPO_BASE_PATH, dirPath);

  if (!fullDirPath.startsWith(REPO_BASE_PATH)) {
    throw new Error("Access denied: Path is outside the repository base path.");
  }

  try {
    const files = await fs.readdir(fullDirPath, { withFileTypes: true });
    let fileList = files
      .filter(
        (dirent) =>
          !dirent.name.startsWith(".") && !IGNORED_DIRS.includes(dirent.name),
      )
      .map(
        (dirent) =>
          `${dirent.isDirectory() ? "[DIR]" : "[FILE]"} ${dirent.name}`,
      );

    const total = fileList.length;
    if (fileList.length > MAX_LIST_ENTRIES) {
      fileList = fileList.slice(0, MAX_LIST_ENTRIES);
      fileList.push(`\n... and ${total - MAX_LIST_ENTRIES} more entries.`);
    }

    return {
      content: [
        {
          type: "text",
          text: `Contents of ${dirPath}:\n${fileList.join("\n")}`,
        },
      ],
    };
  } catch (error: any) {
    return {
      content: [
        { type: "text", text: `Error listing directory: ${error.message}` },
      ],
      isError: true,
    };
  }
}

async function findFilesRecursive(
  dir: string,
  keyword: string,
  basePath: string,
): Promise<string[]> {
  let results: string[] = [];
  const list = await fs.readdir(dir, { withFileTypes: true });

  for (const file of list) {
    if (file.name.startsWith(".") || IGNORED_DIRS.includes(file.name)) {
      continue;
    }

    const fullPath = path.resolve(dir, file.name);

    if (file.isDirectory()) {
      const subResults = await findFilesRecursive(fullPath, keyword, basePath);
      results = results.concat(subResults);
      if (results.length > MAX_SEARCH_RESULTS) break;
    } else if (file.name.toLowerCase().includes(keyword.toLowerCase())) {
      results.push(path.relative(basePath, fullPath));
    }
  }
  return results;
}

async function handleSearchFiles(args: any) {
  const keyword = typeof args?.keyword === "string" ? args.keyword : "";

  if (!keyword) {
    throw new Error("keyword is required");
  }

  try {
    let matchedFiles = await findFilesRecursive(
      REPO_BASE_PATH,
      keyword,
      REPO_BASE_PATH,
    );

    const total = matchedFiles.length;
    let warning = "";
    if (matchedFiles.length > MAX_SEARCH_RESULTS) {
      matchedFiles = matchedFiles.slice(0, MAX_SEARCH_RESULTS);
      warning = `\n\nWarning: Showing first ${MAX_SEARCH_RESULTS} of ${total} results. Please use a more specific keyword.`;
    }

    if (matchedFiles.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: `No files found containing keyword: "${keyword}"`,
          },
        ],
      };
    }

    return {
      content: [
        {
          type: "text",
          text: `Found ${matchedFiles.length} matching files:\n${matchedFiles.join("\n")}${warning}`,
        },
      ],
    };
  } catch (error: any) {
    return {
      content: [
        { type: "text", text: `Error searching files: ${error.message}` },
      ],
      isError: true,
    };
  }
}

const MAX_SEARCH_CONTENT_LINES = 50;

async function checkRipgrep(): Promise<boolean> {
  try {
    await execFilePromise("rg", ["--version"]);
    return true;
  } catch {
    return false;
  }
}

async function handleSearchContent(args: any) {
  const keyword = typeof args?.keyword === "string" ? args.keyword : "";
  const fileExtension =
    typeof args?.file_extension === "string" ? args.file_extension.trim() : "";

  if (!keyword) {
    throw new Error("keyword is required");
  }

  const rgArgs = ["-n", "--no-heading", "-M", "200", keyword, REPO_BASE_PATH];

  if (fileExtension) {
    rgArgs.unshift("-t", fileExtension);
  }

  try {
    const { stdout } = await execFilePromise("rg", rgArgs, {
      maxBuffer: 1024 * 1024 * 10, // 10 MB
    });

    const lines = stdout.split("\n").filter(Boolean);
    const total = lines.length;
    const limited = lines.slice(0, MAX_SEARCH_CONTENT_LINES);

    let warning = "";
    if (total > MAX_SEARCH_CONTENT_LINES) {
      warning = `\n\n[Showing first ${MAX_SEARCH_CONTENT_LINES} of ${total} matches. Use a more specific keyword or add file_extension to narrow results.]`;
    }

    const relativized = limited
      .map((line) => line.replace(REPO_BASE_PATH + "/", ""))
      .join("\n");

    return {
      content: [
        {
          type: "text",
          text: `Found ${total} match(es) for "${keyword}":\n\n${relativized}${warning}`,
        },
      ],
    };
  } catch (error: any) {
    if (error.code === 1) {
      return {
        content: [
          {
            type: "text",
            text:
              `No matches found for "${keyword}"` +
              (fileExtension ? ` in *.${fileExtension} files` : "") +
              ".",
          },
        ],
      };
    }

    if (error.code === "ENOENT") {
      return {
        content: [
          {
            type: "text",
            text: "Ripgrep (rg) is not installed or not in PATH. Please install it to use this tool (e.g., 'brew install ripgrep' on macOS).",
          },
        ],
        isError: true,
      };
    }

    return {
      content: [
        {
          type: "text",
          text: `Error running ripgrep: ${error.stderr || error.message}`,
        },
      ],
      isError: true,
    };
  }
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "read_api_spec":
      return await handleReadApiSpec(args);
    case "read_specific_endpoint":
      return await handleReadSpecificEndpoint(args);
    case "list_directory":
      return await handleListDirectory(args);
    case "search_files":
      return await handleSearchFiles(args);
    case "search_content":
      return await handleSearchContent(args);
    case "clear_cache":
      return await handleClearCache();
    default:
      throw new Error("Tool not found");
  }
});

async function handleClearCache() {
  fileCache.clear();
  endpointCache.clear();
  return {
    content: [{ type: "text", text: "Caches cleared successfully." }],
  };
}

async function run() {
  const isRgAvailable = await checkRipgrep();
  if (!isRgAvailable) {
    console.error(
      "Warning: ripgrep (rg) is not found in your PATH. The 'search_content' tool will not work until ripgrep is installed. (Try: brew install ripgrep)",
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`MCP Server "http-client-mcp-server" is running on stdio.`);
  console.error(`Watching repository path: ${REPO_BASE_PATH}`);
}

try {
  await run();
} catch (error) {
  console.error("Fatal error running server:", error);
  process.exit(1);
}
