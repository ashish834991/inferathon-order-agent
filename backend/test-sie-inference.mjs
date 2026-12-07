
import { SIEClient } from "@superlinked/sie-sdk";

const client = new SIEClient(
  "http://127.0.0.1:8080",
  { timeoutMs: 300000 }
);

async function runTests() {
  try {
    // TEST 1: BGE-M3 multilingual embeddings
    console.log("\n--- TEST 1: BGE-M3 ---");

    const embedding = await client.encode(
      "BAAI/bge-m3",
      {
        text: "5 peti Maggi bhejo"
      },
      {
        outputTypes: ["dense", "sparse"]
      }
    );

    console.log("Dense dimensions:", embedding.dense?.length);
    console.log("Sparse tokens:", embedding.sparse?.indices?.length);
    console.log("BGE-M3 inference successful!");

    // TEST 2: Product reranking
    console.log("\n--- TEST 2: BGE RERANKER ---");

    const ranking = await client.score(
      "BAAI/bge-reranker-v2-m3",
      {
        text: "Maggi masala noodles 5 peti"
      },
      [
        { id: "P1", text: "Maggi Masala Noodles 12rs Pack" },
        { id: "P2", text: "Refined Sugar Bag 5kg" },
        { id: "P3", text: "Maggi Masala Noodles Family Pack" }
      ]
    );

    console.log("Reranking successful!");

    for (const item of ranking.scores) {
      console.log({
        productId: item.itemId,
        score: item.score,
        rank: item.rank
      });
    }

  } catch (error) {
    console.error("\nINFERENCE ERROR:", error.message);
  } finally {
    await client.close();
  }
}

runTests();
