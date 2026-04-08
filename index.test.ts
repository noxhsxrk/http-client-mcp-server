import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

test("search_content tool E2E", async () => {
  const child = spawn("node", ["index.js", "."], {
    stdio: ["pipe", "pipe", "ignore"],
  });

  const rl = createInterface({ input: child.stdout });
  const responses: string[] = [];

  rl.on("line", (line) => {
    try {
      responses.push(JSON.parse(line));
    } catch {}
  });

  const getNextResponse = async (): Promise<any> => {
    for (let i = 0; i < 20; i++) {
      if (responses.length > 0) {
        return responses.shift();
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("Timeout waiting for response");
  };

  try {
    await new Promise((r) => setTimeout(r, 500));

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "search_content",
          arguments: { keyword: "MAX_FILE_SIZE_BYTES" },
        },
      }) + "\n",
    );

    let res = await getNextResponse();
    assert.equal(res.id, 1);
    assert.ok(res.result.content[0].text.includes("Found"));
    assert.ok(res.result.content[0].text.includes("index.ts"));

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "search_content",
          arguments: { keyword: "import", file_extension: "ts" },
        },
      }) + "\n",
    );

    res = await getNextResponse();
    assert.equal(res.id, 2);
    assert.ok(res.result.content[0].text.includes("Found"));
    assert.ok(res.result.content[0].text.includes("index.ts"));

    const missingKeyword = "THIS_KEYWORD_WILL_" + "NOT_BE_FOUND_12345";
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "search_content",
          arguments: { keyword: missingKeyword },
        },
      }) + "\n",
    );

    res = await getNextResponse();
    assert.equal(res.id, 3);
    assert.ok(res.result.content[0].text.includes("No matches found"));
  } finally {
    child.kill();
  }
});
