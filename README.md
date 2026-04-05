# ACW Repo Reader (HTTP Client MCP Server)

A Model Context Protocol (MCP) server that provides a set of tools to explore and read files from a repository. This is specifically designed to help AI agents understand and navigate large codebases.

## Features

- **read_api_spec**: Read the content of any file within the configured repository.
- **list_directory**: List files and subdirectories recursively.
- **search_files**: Search for files across the entire repository using keywords.

## Installation

### 1. Clone the Repository

```bash
git clone https://github.com/noxhsxrk/http-client-mcp-server
cd http-client-mcp-server
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Build the Project

```bash
npm run build
```

---

## Configuration

To use this server with your favorite AI tools, you need to point them to the `index.js` file (after building) and provide the `REPO_BASE_PATH` environment variable.

### 1. Antigravity

Add the following to your `~/.gemini/antigravity/mcp_config.json`:

```json
{
  "mcpServers": {
    "acw-repo-reader": {
      "command": "node",
      "args": ["/absolute/path/to/http-client-mcp-server/index.js"],
      "env": {
        "REPO_BASE_PATH": "/absolute/path/to/your/target-repo"
      }
    }
  }
}
```

### 2. Claude Code

Use the CLI to add the server:

```bash
claude mcp add acw-repo-reader \
  "node /absolute/path/to/http-client-mcp-server/index.js" \
  --env REPO_BASE_PATH="/absolute/path/to/your/target-repo"
```

### 3. Claude Desktop

Add to your configuration file:

- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "acw-repo-reader": {
      "command": "node",
      "args": ["/absolute/path/to/http-client-mcp-server/index.js"],
      "env": {
        "REPO_BASE_PATH": "/absolute/path/to/your/target-repo"
      }
    }
  }
}
```

### 4. Cursor

1. Go to **Settings** > **Tools** > **MCP**.
2. Click **+ Add New MCP Server**.
3. Fill in the details:
   - **Name**: `acw-repo-reader`
   - **Type**: `stdio`
   - **Command**: `node /absolute/path/to/http-client-mcp-server/index.js`
4. For environment variables, ensuring `REPO_BASE_PATH` is set in your shell or use a wrapper script if your version of Cursor requires it.

### 5. GitHub Copilot CLI

Update your `~/.copilot/mcp-config.json` (or use `/mcp add` in the CLI):

```json
{
  "mcpServers": {
    "acw-repo-reader": {
      "command": "node",
      "args": ["/absolute/path/to/http-client-mcp-server/index.js"],
      "env": {
        "REPO_BASE_PATH": "/absolute/path/to/your/target-repo"
      }
    }
  }
}
```

---

## Environment Variables

| Variable | Description |
| :--- | :--- |
| `REPO_BASE_PATH` | **Required.** The absolute path to the repository you want the AI to read. |
