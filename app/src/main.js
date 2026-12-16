import "./style.css";
import { createClient } from "genlayer-js";
import { studionet } from "genlayer-js/chains";

const CONTRACT = "0xc7E39D7Ac6C70330Dfa1be446F9B6DEFDB68b497";
const ENDPOINT = "https://studio.genlayer.com/api";
const EXPLORER = "https://explorer-studio.genlayer.com";

const readClient = createClient({ chain: studionet, endpoint: ENDPOINT });
let walletClient = null;
let walletAddress = null;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtGen = (wei) => {
  try { return `${(Number(BigInt(wei)) / 1e18).toLocaleString(undefined, { maximumFractionDigits: 6 })} GEN`; }
  catch { return `${wei} wei`; }
};
const fmtTime = (unix) => (unix ? new Date(Number(unix) * 1000).toLocaleString() : "—");

async function refreshCount() {
  const dot = $("#liveDot");
  try {
    const count = await readClient.readContract({ address: CONTRACT, functionName: "get_count", args: [] });
    $("#statCount").textContent = String(count);
    dot.className = "live-dot ok";
    return Number(count);
  } catch (e) {
    $("#statCount").textContent = "?";
    dot.className = "live-dot err";
    $("#milestoneOut").innerHTML = `<span class="fail">Could not reach Studio RPC:</span> ${esc(e.message || e)}`;
    return null;
  }
}

function renderMilestone(m) {
  const crit = (m.criteria || []).map((c, i) => {
    const v = (m.verdicts || [])[i];
    const tag = v === undefined ? "" : v ? ' <span class="pass">PASS</span>' : ' <span class="fail">FAIL</span>';
    return `<li>${esc(c)}${tag}</li>`;
  }).join("");
  const rows = [
    ["Milestone", `#${m.id} — ${esc(m.title)}`],
    ["Status", `<span class="pill">${esc(m.status)}</span>`],
    ["Locked", fmtGen(m.amount_locked)],
    ["Funder", esc(m.funder)],
    ["Claimant", esc(m.claimant)],
    ["Pass score / score", `${m.pass_score} / ${m.evaluations ? m.score : "not graded yet"}`],
    ["Evaluations", m.evaluations],
    ["Evidence", m.evidence_url ? `<a href="${esc(m.evidence_url)}" target="_blank" rel="noreferrer">${esc(m.evidence_url)}</a>` : "—"],
    ["Counter-evidence", m.counter_url ? `<a href="${esc(m.counter_url)}" target="_blank" rel="noreferrer">${esc(m.counter_url)}</a>` : "—"],
    ["Deadline", fmtTime(m.deadline)],
    ["Dispute window", `${Math.round(m.dispute_window_seconds / 360) / 10} hours`],
    ["Evaluated at", fmtTime(m.evaluated_at)],
    ["Paid to claimant", fmtGen(m.paid_claimant)],
    ["Paid to funder", fmtGen(m.paid_funder)],
  ];
  $("#milestoneOut").classList.remove("muted");
  $("#milestoneOut").innerHTML =
    rows.map(([k, v]) => `<div class="row"><span class="k">${k}</span><span class="v">${v}</span></div>`).join("") +
    `<div class="row"><span class="k">Acceptance criteria</span></div><ol class="crit">${crit}</ol>`;
}

$("#lookupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = Number($("#lookupId").value);
  $("#milestoneOut").textContent = `Fetching milestone #${id} from Studio testnet…`;
  try {
    const raw = await readClient.readContract({ address: CONTRACT, functionName: "get_milestone", args: [id] });
    renderMilestone(typeof raw === "string" ? JSON.parse(raw) : raw);
  } catch (err) {
    $("#milestoneOut").innerHTML = `<span class="fail">No milestone #${id} (or RPC error):</span> ${esc(err.message || err)}`;
  }
});
$("#refreshCount").addEventListener("click", refreshCount);

// ---- wallet ----
async function connectWallet() {
  const status = $("#walletStatus");
  if (!window.ethereum) {
    status.innerHTML = 'No browser wallet found. Install MetaMask (or similar), add Studio testnet (chain 61999, RPC https://studio.genlayer.com/api), then reconnect. Reads still work without a wallet.';
    return;
  }
  try {
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    walletAddress = accounts[0];
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xf22f" }] }); // 61999
    } catch {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: "0xf22f", chainName: "GenLayer Studio Network",
          nativeCurrency: { name: "GEN Token", symbol: "GEN", decimals: 18 },
          rpcUrls: [ENDPOINT], blockExplorerUrls: [EXPLORER],
        }],
      });
    }
    walletClient = createClient({ chain: studionet, endpoint: ENDPOINT, account: walletAddress, provider: window.ethereum });
    $("#connectBtn").textContent = `${walletAddress.slice(0, 6)}…${walletAddress.slice(-4)}`;
    status.innerHTML = `Connected <strong>${esc(walletAddress)}</strong> on Studio testnet. Transactions below are testnet-only.`;
  } catch (e) {
    status.innerHTML = `<span class="fail">Wallet connect failed:</span> ${esc(e.message || e)}`;
  }
}
$("#connectBtn").addEventListener("click", connectWallet);

// ---- tabs ----
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
  document.querySelectorAll(".tabpane").forEach((p) => p.classList.toggle("active", p.id === `pane-${t.dataset.tab}`));
}));

// ---- writes ----
async function sendTx(label, functionName, args, value) {
  const out = $("#txOut");
  if (!walletClient) { out.innerHTML = '<span class="err">Connect your wallet first (top right).</span>'; return; }
  out.textContent = `${label}: estimating fees…`;
  try {
    let fees;
    for (let i = 0; i < 5 && !fees; i++) {
      try {
        const est = await walletClient.estimateTransactionFees();
        fees = { distribution: est.distribution, feeValue: est.feeValue };
      } catch { await new Promise((r) => setTimeout(r, 2500)); }
    }
    out.textContent = `${label}: waiting for wallet signature…`;
    const hash = await walletClient.writeContract({
      address: CONTRACT, functionName, args,
      ...(value !== undefined ? { value } : {}),
      ...(fees ? { fees } : {}),
    });
    out.innerHTML = `<span class="ok">${label} submitted.</span> Tx <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noreferrer">${hash}</a> — waiting for finalization…`;
    await walletClient.waitForTransactionReceipt({ hash, waitUntil: "finalized", interval: 5000, retries: 60 });
    out.innerHTML = `<span class="ok">${label} finalized ✓</span> Tx <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noreferrer">${hash}</a>`;
    refreshCount();
  } catch (e) {
    out.innerHTML = `<span class="err">${label} failed:</span> ${esc(e.message || e)}`;
  }
}

const formData = (form) => Object.fromEntries(new FormData(form).entries());

$("#pane-create").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = formData(e.target);
  const criteria = f.criteria.split("\n").map((s) => s.trim()).filter(Boolean);
  if (criteria.length < 1 || criteria.length > 10) { $("#txOut").innerHTML = '<span class="err">Need 1–10 criteria, one per line.</span>'; return; }
  const deadline = Math.floor(new Date(f.deadline).getTime() / 1000);
  const value = BigInt(Math.round(Number(f.amount) * 1e18));
  sendTx("Create milestone", "create_milestone",
    [f.claimant.trim(), f.title.trim(), JSON.stringify(criteria), deadline, Number(f.disputeHours) * 3600, Number(f.passScore)], value);
});
$("#pane-evidence").addEventListener("submit", (e) => {
  e.preventDefault(); const f = formData(e.target);
  sendTx("Submit evidence", "submit_evidence", [Number(f.id), f.url.trim()]);
});
$("#pane-evaluate").addEventListener("submit", (e) => {
  e.preventDefault(); const f = formData(e.target);
  sendTx("Evaluate", "evaluate", [Number(f.id)]);
});
$("#pane-dispute").addEventListener("submit", (e) => {
  e.preventDefault(); const f = formData(e.target);
  sendTx("Dispute", "dispute", [Number(f.id), f.url.trim()]);
});
$("#pane-finalize").addEventListener("submit", (e) => {
  e.preventDefault(); const f = formData(e.target);
  sendTx("Finalize", "finalize", [Number(f.id)]);
});

// default deadline: +7 days
const dl = document.querySelector('input[name="deadline"]');
dl.value = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 16);

refreshCount();
