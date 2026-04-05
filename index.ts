#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "node:fs/promises";
import path from "node:path";

const rawRepoPath = process.env.REPO_BASE_PATH || process.argv[2];

if (!rawRepoPath) {
  const currentPath = process.cwd();
  console.error("Error: REPO_BASE_PATH environment variable or a command-line argument is required.");
  console.error(`\nHint: If you want to use the current directory, the absolute path is:\n${currentPath}`);
  console.error(`\nUsage example:\nacw-repo-reader ${currentPath}`);
  console.error("\nTips to find your repository path:");
  console.error("- macOS: Right-click folder + hold 'Option' key -> Select 'Copy as Pathname'");
  console.error("- Windows: Shift + Right-click folder -> Select 'Copy as path'");
  process.exit(1);
}

const REPO_BASE_PATH = path.resolve(rawRepoPath);

const server = new Server(
  { name: "acw-repo-reader", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "read_api_spec",
        description:
          "Reads API specifications, sequence diagrams, or any files from repository.",
        inputSchema: {
          type: "object",
          properties: {
            filepath: {
              type: "string",
              description: "Relative path to the file inside the repo",
            },
          },
          required: ["filepath"],
        },
      },
      {
        name: "list_directory",
        description:
          "List files and folders in a specific directory inside repository. Use this to find the exact filename before reading.",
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
          "Search for files across the entire repository using a keyword (e.g., 'address', 'account'). Use this to find the exact filepath before reading.",
        inputSchema: {
          type: "object",
          properties: {
            keyword: {
              type: "string",
              description:
                "Keyword to search for in filenames (e.g., 'update-address' or '.http')",
            },
          },
          required: ["keyword"],
        },
      },
    ],
  };
});

async function handleReadApiSpec(args: any) {
  const filepath = typeof args?.filepath === "string" ? args.filepath : "";

  if (!filepath) {
    throw new Error("filepath is required and must be a string");
  }

  const fullPath = path.resolve(REPO_BASE_PATH, filepath);

  if (!fullPath.startsWith(REPO_BASE_PATH)) {
    console.error(`[Security Warning] Attempted path traversal: ${filepath}`);
    throw new Error("Access denied: File is outside the repository base path.");
  }

  try {
    const content = await fs.readFile(fullPath, "utf-8");
    return {
      content: [{ type: "text", text: content }],
    };
  } catch (error: any) {
    return {
      content: [{ type: "text", text: `Error reading file: ${error.message}` }],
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
    const fileList = files
      .map(
        (dirent) =>
          `${dirent.isDirectory() ? "[DIR]" : "[FILE]"} ${dirent.name}`,
      )
      .join("\n");

    return {
      content: [{ type: "text", text: `Contents of ${dirPath}:\n${fileList}` }],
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
    if (
      file.isDirectory() &&
      (file.name === "node_modules" ||
        file.name === ".git" ||
        file.name === ".idea" ||
        file.name === ".vscode")
    ) {
      continue;
    }

    const fullPath = path.resolve(dir, file.name);

    if (file.isDirectory()) {
      const subResults = await findFilesRecursive(fullPath, keyword, basePath);
      results = results.concat(subResults);
    } else if (file.name.toLowerCase().includes(keyword.toLowerCase())) {
      results.push(path.relative(basePath, fullPath));
    }
  }
  return results;
}

async function handleSearchFiles(args: any) {
  const keyword = typeof args?.keyword === "string" ? args.keyword : "";

  if (!keyword) {
    throw new Error("keyword is required and must be a string");
  }

  try {
    const matchedFiles = await findFilesRecursive(
      REPO_BASE_PATH,
      keyword,
      REPO_BASE_PATH,
    );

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
          text: `Found ${matchedFiles.length} matching files:\n${matchedFiles.join("\n")}`,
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

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "read_api_spec":
      return await handleReadApiSpec(args);
    case "list_directory":
      return await handleListDirectory(args);
    case "search_files":
      return await handleSearchFiles(args);
    default:
      throw new Error("Tool not found");
  }
});

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`MCP Server "acw-repo-reader" is running on stdio.`);
  console.error(`Watching repository path: ${REPO_BASE_PATH}`);
}

try {
  await run();
} catch (error) {
  console.error("Fatal error running server:", error);
  process.exit(1);
}
