# ACW Repo Reader (HTTP Client MCP Server)

A Model Context Protocol (MCP) server that provides a set of tools to explore and read files from a repository. This is specifically designed to help AI agents understand and navigate large codebases.

## Features

- **read_api_spec**: Read the content of any file within the configured repository.
- **list_directory**: List files and subdirectories.
- **search_files**: Search for files across the entire repository using keywords.

---

## Quick Start (No Install)

The easiest way to use this server is via `npx`. You can provide the target repository path as a command-line argument.

### 1. Antigravity

Add the following to your `~/.gemini/antigravity/mcp_config.json`:

```json
{
  "mcpServers": {
    "http-client-mcp-server": {
      "command": "npx",
      "args": ["-y", "http-client-mcp-server", "/absolute/path/to/your/target-repo"]
    }
  }
}
```

### 2. Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "http-client-mcp-server": {
      "command": "npx",
      "args": ["-y", "http-client-mcp-server", "/absolute/path/to/your/target-repo"]
    }
  }
}
```

---

## Manual Installation

If you prefer to install it locally:

### 1. Clone & Build

```bash
git clone https://github.com/noxhsxrk/http-client-mcp-server
cd http-client-mcp-server
npm install
npm run build
```

### 2. Configuration

You can point to the local `index.js` file:

```json
{
  "mcpServers": {
    "http-client-mcp-server": {
      "command": "node",
      "args": ["/path/to/http-client-mcp-server/index.js", "/path/to/your/target-repo"]
    }
  }
}
```

---

## Configuration Options

You can specify the repository path in two ways:

1. Command-line Argument: `http-client-mcp-server /path/to/repo` (Recommended)
2. Environment Variable: Set `REPO_BASE_PATH=/path/to/repo`
