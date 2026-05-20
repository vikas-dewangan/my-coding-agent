import { StateGraph, START, END, Annotation } from "@langchain/langgraph";
import { ChatOllama } from "@langchain/ollama";

const AgentStateAnnotation = Annotation.Root({
  task: Annotation<string>(),
  code: Annotation<string>(),
  // Overwrite errors instead of concat so the coder node can clear previous errors
  errors: Annotation<string[]>({
    reducer: (old, proc) => proc,
    default: () => [],
  }),
  iterations: Annotation<number>({
    reducer: (old, proc) => proc,
    default: () => 0,
  }),
});

const coder = new ChatOllama({ model: "qwen2.5-coder:7b", temperature: 0 });
const reviewer = new ChatOllama({ model: "llama3.1", temperature: 0 });

async function codeNode(state: typeof AgentStateAnnotation.State) {
  console.log(`--- CODER IS CODING (Iteration ${state.iterations}) ---`);

  const systemPrompt = `You are an elite software engineer. 
Output ONLY clean, executable code inside a standard markdown code block.
Do not include introductory text, conversational filler, or explanations.`;

  const response = await coder.invoke([
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: `Objective: ${state.task}\nCurrent Code State: ${state.code}\nPrior Execution Errors: ${state.errors.join(", ")}`,
    },
  ]);

  const content = response.content as string;

  // Robustly extract code blocks regardless of language tag (ts, js, json, etc.)
  const match =
    content.match(/```[\w]*\n([\s\S]*?)\n```/) ||
    content.match(/```([\s\S]*?)```/);
  const cleaning = match ? match[1].trim() : content.trim();

  // Explicitly passing errors: [] now wipes out old errors thanks to the updated reducer
  return { code: cleaning, errors: [] };
}

async function reviewNode(state: typeof AgentStateAnnotation.State) {
  console.log("--- REVIEWER IS REVIEWING ---");

  // 1. Force strict behavioral context using a system message
  const systemPrompt = `You are a strict code quality inspector.
Your job is to respond with EXACTLY one of two options:
Option A: If the code is correct and meets requirements, reply ONLY with the word "SUCCESSFUL".
Option B: If the code has syntax errors or missed the objective, list ONLY the brief technical errors.

Do not include greetings, introductions, markdown styling, or pleasantries.`;

  const response = await reviewer.invoke([
    { role: "system", content: systemPrompt },
    { role: "user", content: `Analyze this code state:\n\n${state.code}` },
  ]);

  const content = (response.content as string).trim();
  console.log(`🔍 Reviewer raw verdict: "${content}"`); // Add a debug log to see what it's saying!

  // Check if it validated the build
  if (content.toUpperCase().includes("SUCCESSFUL")) {
    return { errors: [] };
  } else {
    return {
      errors: [content],
      iterations: state.iterations + 1,
    };
  }
}

function shouldContinue(state: typeof AgentStateAnnotation.State) {
  // Now safely exits if errors array is empty and code exists
  if (state.errors.length === 0 && state.code) {
    return END;
  }

  if (state.iterations >= 3) {
    console.log("⚠️ Maximum iterations reached without perfect verification.");
    return END;
  }

  return "coder";
}

const workflow = new StateGraph(AgentStateAnnotation)
  .addNode("coder", codeNode)
  .addNode("reviewer", reviewNode)
  .addEdge(START, "coder")
  .addEdge("coder", "reviewer")
  .addConditionalEdges("reviewer", shouldContinue);

export const app = workflow.compile();
console.log("Graph Compiled safely!");
