import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import { execSync } from "node:child_process";

const server = new McpServer({ 
    name: "CoderAgent-Hands", 
    version: "1.0.0" 
});

// Fix: Use the object-based tool registration to avoid the deprecation warning
server.tool(
  "writeFile",
  {
    path: z.string().describe("Path to the file"),
    content: z.string().describe("Content to write")
  },
  async ({ path, content }) => {
    fs.writeFileSync(path, content);
    return { 
        content: [{ type: "text", text: `File ${path} written successfully.` }] 
    };
  }
);

server.tool(
  "runCommand",
  { command: z.string().describe("Terminal command to run") },
  async ({ command }) => {
    try {
      const output = execSync(command).toString();
      return { content: [{ type: "text", text: output }] };
    } catch (e: any) {
      return { 
        content: [{ type: "text", text: `Error: ${e.message}` }],
        isError: true 
      };
    }
  }
);

const transport = new StdioServerTransport();
server.connect(transport);