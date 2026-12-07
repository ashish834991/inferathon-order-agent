
import { SIEClient } from "@superlinked/sie-sdk";

const client = new SIEClient(
  "http://127.0.0.1:8080",
  { timeoutMs: 150000 }
);

try {
  const models = await client.listModels();

  console.log("\nAVAILABLE SIE MODELS:\n");

  for (const model of models) {
    console.log(model.name, model.outputs);
  }

  for (const name of [
    "BAAI/bge-m3",
    "BAAI/bge-reranker-v2-m3"
  ]) {
    try {
      const model = await client.getModel(name);
      console.log("\nVERIFIED MODEL:", name);
      console.log(model);
    } catch (error) {
      console.log("\nMODEL NOT AVAILABLE:", name);
      console.log(error.message);
    }
  }
} catch (error) {
  console.error("SIE MODEL CHECK FAILED:", error.message);
} finally {
  await client.close();
}
