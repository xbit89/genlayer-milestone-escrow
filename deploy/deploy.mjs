import { createClient, createAccount } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { readFileSync } from "fs";

const wallet = JSON.parse(readFileSync("/home/hatch/.genlayer/agent-wallet.json", "utf8"));
const pk = wallet.private_key.startsWith("0x") ? wallet.private_key : "0x" + wallet.private_key;
const account = createAccount(pk);
console.log("deployer:", account.address);

const client = createClient({
  chain: studionet,
  endpoint: "https://studio.genlayer.com/api",
  account,
});

const code = readFileSync("/home/hatch/workspace/genlayer-contract/milestone_escrow.py", "utf8");

// sanity: schema parse
try {
  const schema = await client.getContractSchemaForCode(code);
  console.log("schema methods:", Object.keys(schema.methods || {}));
} catch (e) {
  console.log("schema check failed:", e.message);
}

let fees;
for (let i = 0; i < 8 && !fees; i++) {
  try {
    const est = await client.estimateTransactionFees();
    console.log("fee estimate value:", est.feeValue?.toString());
    fees = { distribution: est.distribution, feeValue: est.feeValue };
  } catch (e) {
    console.log("fee estimate retry", i, e.message.slice(0, 120));
    await new Promise((r) => setTimeout(r, 3000));
  }
}
if (!fees) throw new Error("could not estimate fees");

const hash = await client.deployContract({ code, args: [], ...(fees ? { fees } : {}) });
console.log("deploy tx:", hash);

const receipt = await client.waitForTransactionReceipt({
  hash,
  waitUntil: "finalized",
  interval: 5000,
  retries: 60,
});
console.log("status:", receipt.status, receipt.statusName || "");
console.log("txExecutionResult:", receipt.txExecutionResult, receipt.txExecutionResultName || "");

const tx = await client.getTransaction({ hash });
const addr =
  tx.recipient || tx.contractAddress || tx.to_address || tx.data?.contract_address ||
  receipt.recipient || receipt.contractAddress;
console.log("contract address candidate:", addr);
console.log("tx keys:", Object.keys(tx));
if (addr) {
  try {
    const count = await client.readContract({ address: addr, functionName: "get_count", args: [] });
    console.log("get_count():", count?.toString());
  } catch (e) {
    console.log("read get_count failed:", e.message);
  }
}
console.log(JSON.stringify({ hash, address: addr }, null, 2));
