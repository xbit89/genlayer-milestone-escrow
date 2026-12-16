# MilestoneEscrow — GenLayer Intelligent Contract

**Live app:** https://xbit89.github.io/genlayer-milestone-escrow/
**Contract (Studio testnet):** `0xc7E39D7Ac6C70330Dfa1be446F9B6DEFDB68b497`
([explorer](https://explorer-studio.genlayer.com/address/0xc7E39D7Ac6C70330Dfa1be446F9B6DEFDB68b497))

**Author:** xbit89 (Brooklyn Faruk) · **Category:** Builder → Intelligent Contracts / Projects
**File:** `milestone_escrow.py` (single-file contract, pinned runner
`py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6`)

## Purpose

MilestoneEscrow is a reusable escrow primitive for paying for
deliverables whose quality is *checkable but not mechanically
decidable*: a public repo, a deployed demo, a published report, a
landing page. A funder locks GEN against an **itemised acceptance
checklist** (1–10 short, written criteria). The claimant submits a
public evidence URL. GenLayer validators fetch the evidence and grade
each criterion PASS/FAIL plus an overall 0–100 score. The agreed
score maps to a deterministic payout band, and either party gets one
dispute round with counter-evidence before funds move.

Use cases beyond a demo: grant milestones, bounty payouts, freelance
deliverables, hackathon prize release, DAO contributor payments —
anywhere today a human multisig eyeballs a link and clicks "release".

## How consensus is used (the interesting part)

Only one step is subjective — *"does this live evidence satisfy each
written criterion?"* — and only that step is nondeterministic.
Everything else (checklist validation, deadlines, dispute window,
payout bands, state machine) is plain deterministic contract logic.

`evaluate()` uses a **custom leader/validator pair**
(`gl.vm.run_nondet_unsafe`), not a convenience equivalence wrapper,
because the acceptance rule is domain-specific:

1. **Leader** fetches the evidence URL (`gl.nondet.web.render`,
   text mode, capped at 8,000 chars) and grades it with
   `gl.nondet.exec_prompt` (JSON response), returning
   `{verdicts: [bool per criterion], score: 0–100}`.
2. **Every validator independently re-fetches the same evidence and
   re-grades the same checklist**, then accepts the leader only if
   **all three** hold:
   - same payout band (pass / partial / fail) — the decision that
     actually moves money must match exactly;
   - scores within **±15** of each other;
   - at least **80%** (ceiling) of per-criterion verdicts agree, so
     a 1–2 criterion checklist still requires exact agreement while a
     10-criterion one tolerates two borderline flips.
3. If the leader errors (e.g. evidence unreachable), a validator
   accepts only if its own independent run also produces an
   all-FAIL / score-0 grade — a leader cannot fail its way into a
   favourable result, and a claimant who submits a dead link gets a
   refund verdict rather than a stuck escrow.

Consensus is therefore reached on **stable discrete fields**
(verdicts, band, score-with-tolerance), never on LLM wording.

### Prompt-injection defence

Fetched page content is attacker-controlled (the claimant picks the
URL). It is wrapped in an explicit `<<<UNTRUSTED … UNTRUSTED>>>`
block and the model is instructed to ignore any instruction inside
it and treat it purely as evidence. The structured JSON output is
parsed defensively (`_parse_grade` never raises; malformed output
degrades to all-FAIL/score-0, which validators can still check).

### Storage discipline

All state lives in parallel `TreeMap`s of primitives keyed by
milestone id — no dataclasses in storage, no plain `int` storage
fields (only `u8/u64/u256`, `Address`, `str`). Before entering the
nondet block, everything the leader/validator closures need is copied
into local memory, since contract storage is not accessible inside
them. Time comes from `gl.message_raw["datetime"]`, the transaction
clock all validators agree on.

## State machine

```
                 create_milestone (payable)
                          │
                          ▼
        ┌─────────────── OPEN ───────────────┐
        │ cancel (funder)   │ submit_evidence │ reclaim_expired
        ▼                   ▼   (claimant)    ▼ (funder, past deadline)
    CANCELLED           SUBMITTED          CANCELLED
                            │ evaluate (anyone, consensus grading)
                            ▼
                        EVALUATED ── dispute window running
                            │ dispute (funder or claimant, once,
                            │          with counter-evidence URL)
                            ▼
                        DISPUTED
                            │ evaluate (re-grade seeing both pages)
                            ▼
                        EVALUATED (2nd time, no further dispute)
                            │ finalize (anyone, after window closes)
                            ▼
                          FINAL
```

Payout bands at `finalize` (deterministic, from the agreed score):

| Score | Claimant | Funder |
|---|---|---|
| `score >= pass_score` | 100% | 0% |
| `pass_score - 20 <= score < pass_score` | 50% | 50% |
| `score < pass_score - 20` | 0% | 100% |

Funds move only in `finalize`/`cancel`/`reclaim_expired`, always
after state is updated to a terminal status (effects before
transfers), through the single `_pay()` helper using the documented
`emit_transfer` external-message API.

## Methods

| Method | Who | What |
|---|---|---|
| `create_milestone(claimant, title, criteria_json, deadline, dispute_window_seconds, pass_score)` payable | funder | Lock attached GEN; criteria = JSON list of 1–10 checkable strings; dispute window 1h–30d; returns milestone id |
| `submit_evidence(milestone_id, evidence_url)` | claimant | Attach public evidence URL before deadline |
| `evaluate(milestone_id)` | anyone | Consensus-grade evidence (or re-grade after dispute) |
| `dispute(milestone_id, counter_evidence_url)` | funder or claimant | Once only, inside dispute window, forces one re-evaluation seeing both pages |
| `finalize(milestone_id)` | anyone | After window: pay out by score band |
| `cancel(milestone_id)` | funder | Before evidence: full refund |
| `reclaim_expired(milestone_id)` | funder | Deadline passed, no evidence: full refund |
| `get_milestone(milestone_id)` view | anyone | Full milestone state as JSON |
| `get_count()` view | anyone | Number of milestones created |

Example criteria (write them checkable, not vibes):

```json
["Repository is public and contains a README with setup steps",
 "Live demo URL loads and shows the token launch form",
 "Contract address is documented in the README"]
```

## How to deploy / test

1. Open GenLayer Studio, create a new contract from
   `milestone_escrow.py`, deploy (no constructor arguments).
2. As funder, call `create_milestone` with a small GEN value, a
   claimant address you control, 2–3 criteria, a deadline a few
   hours out, `dispute_window_seconds = 3600`, `pass_score = 70`.
3. As claimant, `submit_evidence` with a public URL that clearly
   does (or clearly does not) satisfy the criteria.
4. Call `evaluate`, then read `get_milestone` — check `verdicts`,
   `score`, `status = EVALUATED`.
5. Optionally `dispute` with a counter-evidence URL and `evaluate`
   again; confirm `evaluations = 2` and a second dispute is rejected.
6. After the dispute window, `finalize` and verify balances match
   the payout band; confirm a second `finalize` reverts.
7. Negative paths: `cancel` before submission refunds; submitting
   after the deadline reverts; `reclaim_expired` before the deadline
   reverts; a dead evidence URL grades all-FAIL instead of sticking.

`test_milestone_escrow.py` in this folder unit-tests the pure
deterministic logic (grade parsing, agreement thresholds, payout
bands) locally with plain Python — no GenVM needed:

```
python3 -m pytest test_milestone_escrow.py   # or: python3 test_milestone_escrow.py
```

## Limitations (honest list)

- **Evidence must be a public URL** validators can fetch; private
  repos, login-walled pages and binary artefacts grade as FAIL.
- **One dispute round only**, by design — no appeal ladder. Choose
  the dispute window generously for large amounts.
- The 50% partial band is coarse; per-criterion weighted payouts
  would be a natural v2 (weights per criterion, payout ∝ weighted
  PASS share).
- Grading quality depends on how checkable the funder writes the
  criteria; vague criteria ("make it good") produce noisy verdicts
  and may fail the 80% agreement rule, forcing re-evaluation.
- Page content is capped at 8,000 chars to bound validator cost;
  very long evidence pages are judged on their beginning.
- Not audited; testnet/Studio use. The pinned runner hash was
  verified against recently deployed Studio contracts at writing
  time — re-check it against docs.genlayer.com before mainnet use.
