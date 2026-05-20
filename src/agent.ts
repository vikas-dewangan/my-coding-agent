import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import { ChatOllama } from "@langchain/ollama";
import { tool } from "@langchain/core/tools";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { BaseMessage, AIMessage, ToolMessage } from "@langchain/core/messages";
import { z } from "zod";
import fs from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";

// 1. Setup Shared State Structure
const AgentStateAnnotation = Annotation.Root({
  task: Annotation<string>(),
  messages: Annotation<BaseMessage[]>({
    reducer: (old, proc) => old.concat(proc),
    default: () => [],
  }),
  iterations: Annotation<number>({
    reducer: (old, proc) => proc,
    default: () => 0,
  }),
});

// 2. Define Clean Base Workspace Tools
const writeFileTool = tool(
  async ({ filePath, content }) => {
    console.log(
      `📝 [writeFileTool] Attempting write to relative path: ${filePath}`,
    );
    const fullPath = path.resolve(process.cwd(), filePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, "utf-8");
    console.log(
      `✅ [writeFileTool] Successfully flushed bytes to disk at: ${fullPath}`,
    );
    return `SUCCESS: File written successfully to ${filePath}`;
  },
  {
    name: "writeFile",
    description:
      "Write or overwrite full code content to a specific file path.",
    schema: z.object({
      filePath: z.string().describe("Relative path to the file"),
      content: z.string().describe("The full content string to write"),
    }),
  },
);

const readFileTool = tool(
  async ({ filePath }) => {
    const fullPath = path.resolve(process.cwd(), filePath);
    if (!fs.existsSync(fullPath)) return `ERROR: File not found at ${filePath}`;
    return fs.readFileSync(fullPath, "utf-8");
  },
  {
    name: "readFile",
    description: "Read the content of an existing file completely.",
    schema: z.object({
      filePath: z.string().describe("Relative path to the file"),
    }),
  },
);

const runCommandTool = tool(
  async ({ command }) => {
    try {
      const output = execSync(command, { timeout: 10000 }).toString();
      return `Execution output:\n${output}`;
    } catch (e: any) {
      return `Execution failed error:\n${e.stderr?.toString() || e.message}`;
    }
  },
  {
    name: "runCommand",
    description: "Execute terminal check scripts or test commands.",
    schema: z.object({
      command: z.string().describe("The terminal command to run"),
    }),
  },
);

const tools = [readFileTool, writeFileTool, runCommandTool];
const toolNode = new ToolNode(tools);

// 3. Bind local Chat model execution engine
const model = new ChatOllama({
  model: "qwen2.5-coder:7b",
  temperature: 0,
}).bindTools(tools);

// 4. Autonomous Thinking Node
// 4. Autonomous Thinking Node
async function callModelNode(state: typeof AgentStateAnnotation.State) {
  console.log(`\n--- AGENT THINKING (Iteration ${state.iterations + 1}) ---`);

  const systemPrompt = `You are an elite autonomous developer agent with access to local filesystem tools.
Your task: ${state.task}

CRITICAL EXECUTION STRATEGY:
1. First, invoke 'readFile' on the target file to view its exact context layout.
2. Next, process the modification request and run 'writeFile' to save changes back to disk.
3. If you decide to call a tool, format your output exactly as a single tool invocation JSON block:
{
  "name": "readFile",
  "arguments": { "filePath": "src/agent.ts" }
}
or:
{
  "name": "writeFile",
  "arguments": { "filePath": "src/agent.ts", "content": "... updated code ..." }
}

If you have already completely written the file edits and verified your work, respond with plain text declaring you are finished.`;

  const history = [...state.messages];
  if (history.length === 0) {
    history.push({ role: "user", content: state.task });
  }

  const response = await model.invoke([
    { role: "system", content: systemPrompt },
    ...history,
  ]);

  let rawContent = (response.content as string).trim();

  // Clean markdown fences if the model wraps JSON text
  if (rawContent.startsWith("```")) {
    rawContent = rawContent
      .replace(/```json/g, "")
      .replace(/```/g, "")
      .trim();
  }

  // Create a clean container array for tool calls
  let formattedToolCalls: any[] = [];

  try {
    const parsed = JSON.parse(rawContent);
    if (parsed.name && (parsed.arguments || parsed.args)) {
      // Formulate a fully valid structural LangGraph Tool Call object
      formattedToolCalls.push({
        name: parsed.name,
        // Ensure arguments match what Zod expects
        args: parsed.arguments || parsed.args,
        id: `call_${Math.random().toString(36).substring(2, 11)}`,
        type: "tool_call",
      });
    }
  } catch (e) {
    // Regular response text, fallback to empty array
  }

  // Build a structurally safe brand-new AIMessage to prevent internal mutation bugs
  const finalMessage = new AIMessage({
    content: response.content,
    tool_calls:
      formattedToolCalls.length > 0 ? formattedToolCalls : response.tool_calls,
  });

  return {
    messages: [finalMessage],
    iterations: state.iterations + 1,
  };
}

// 5. Hardened Conditional Router Logic
function decideNextStep(state: typeof AgentStateAnnotation.State) {
  const lastMessage = state.messages[state.messages.length - 1] as AIMessage;

  if (state.iterations >= 8) {
    console.log("⚠️ Safety checkpoint reached: Exiting loop.");
    return END;
  }

  // Force tool path execution if normalized array contains elements
  if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
    console.log(
      `🛠️ Routing execution pipeline to tool: ${lastMessage.tool_calls[0].name}`,
    );
    return "tools";
  }

  // Double Check Loop Guard: If previous turn was a readFile tool execution, force next node step
  const secondToLastMessage = state.messages[state.messages.length - 2];
  if (secondToLastMessage && secondToLastMessage._getType() === "tool") {
    const toolMsg = secondToLastMessage as ToolMessage;
    if (toolMsg.name === "readFile") {
      console.log(
        "🔄 File contents indexed. Continuing directly to next step...",
      );
      return "agent";
    }
  }

  console.log("✨ Goal verified or pipeline stopped.");
  return END;
}

// 6. Graph Compilation Configuration
const workflow = new StateGraph(AgentStateAnnotation)
  .addNode("agent", callModelNode)
  .addNode("tools", toolNode)
  .addEdge(START, "agent")
  .addEdge("tools", "agent")
  .addConditionalEdges("agent", decideNextStep);

export const app = workflow.compile();
