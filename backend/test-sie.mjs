
import { SIEClient } from "@superlinked/sie-sdk";

const client = new SIEClient(
  "http://127.0.0.1:8080",
  { timeoutMs: 150000 }
);

try {
  console.log("Connecting to Superlinked SIE...");

  const result = await client.encode(
    "sentence-transformers/all-MiniLM-L6-v2",
    { text: "Maggi Masala Noodles 12 pack" }
  );

  console.log("SIE Connection Successful!");
  console.log("Embedding dimensions:", result.dense?.length);
  console.log("Timing:", result.timing);

} catch (error) {
  console.error("SIE Error:", error);
} finally {
  await client.close();
}
