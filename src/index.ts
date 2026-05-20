// import { app } from "./simpleAgent.js";
import {app} from "./agent.js";
import path from "node:path";
import fs from "node:fs";

async function main() {
  const args = process.argv.slice(2);

  if (args.length < 2) {
    console.log(
      '❌ Usage: npm start <relative-file-path> "<your instructions>"',
    );
    process.exit(1);
  }

  const targetFile = args[0];
  const userInstruction = args.slice(1).join(" ");
  const destinationFile = path.join(process.cwd(), targetFile);

  // 1. Physically read the target file contents first!
  let existingCode = "";
  if (fs.existsSync(destinationFile)) {
    existingCode = fs.readFileSync(destinationFile, "utf8");
  } else {
    console.log(`⚠️ Target file ${targetFile} not found. Creating fresh file.`);
  }

  const executionTargetTask = `Open the file at '${targetFile}'. Read its content, then perform the following request: ${userInstruction}`;

  console.log(`🚀 Booting Local Autonomous Agent...`);
  console.log(`🎯 Target File: ${targetFile}`);
  console.log(`📋 Objective: "${userInstruction}"`);

  // 2. Pass the existing code into the initial state
  const initialState = {
    task: executionTargetTask,
    code: existingCode,
    messages: [],
    iterations: 0,
  };
  
  let trackingState: any = initialState;
  const stream = await app.stream(initialState, { streamMode: "updates" });

  for await (const chunk of stream) {
    // Destructure the node name and state from the update object
    for (const [nodeName, nodeState] of Object.entries(chunk)) {
      if (nodeName === "coder") {
        console.log("🤖 Coder node completed an execution pass.");
        trackingState = { ...trackingState, ...nodeState };
      }

      if (nodeName === "reviewer") {
        console.log("🧐 Reviewer node completed verification.");
        trackingState = { ...trackingState, ...nodeState };
      }
    }
  }

  console.log("\n✨ Convergence reached. LangGraph pipeline closed.");

  // 3. Write the results back out to the target file! use only with simpleAgent
  // if (trackingState.code) {
  //   fs.writeFileSync(destinationFile, trackingState.code);
  //   console.log(`💾 Target written successfully to disk: ${destinationFile}`);
  // } else {
  //   console.log(
  //     "⚠️ Processing terminal completed with an empty artifact state.",
  //   );
  // }
}

main().catch(console.error);