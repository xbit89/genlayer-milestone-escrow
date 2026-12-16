"""Local unit tests for MilestoneEscrow's deterministic logic.

The contract itself needs GenVM (the `genlayer` import does not exist
locally), so these tests stub that module, import the contract file,
and exercise the pure functions: grade parsing, the 80% agreement
threshold, and the payout-band rule mirrored from `finalize`.

Run:  python3 test_milestone_escrow.py      (plain asserts, no pytest needed)
"""

import importlib.util
import sys
import types

# --- stub the genlayer module so the contract file imports locally ---
gl_stub = types.ModuleType("genlayer")


class _Any:
    def __init__(self, *a, **k):
        pass

    def __call__(self, *a, **k):
        return _Any()


for _name in ["Address", "TreeMap", "DynArray", "u8", "u64", "u256"]:
    setattr(gl_stub, _name, _Any)
gl_stub.gl = _Any()
gl_stub.__all__ = ["Address", "TreeMap", "DynArray", "u8", "u64", "u256", "gl"]
sys.modules["genlayer"] = gl_stub

spec = importlib.util.spec_from_file_location(
    "milestone_escrow", __file__.rsplit("/", 1)[0] + "/milestone_escrow.py"
)
# The contract class body uses decorators/subscripted TreeMaps that only
# GenVM provides, so instead of importing the whole module we extract and
# exec just the pure helper functions by name.
source = open(spec.origin).read()
helpers = {}
for fname in ["_required_matches", "_parse_grade"]:
    start = source.index(f"def {fname}")
    end = source.index("\ndef ", start + 1)
    exec(
        source[start:end],
        {"json": __import__("json"), "AGREEMENT_NUM": 4, "AGREEMENT_DEN": 5},
        helpers,
    )

_required_matches = helpers["_required_matches"]
_parse_grade = helpers["_parse_grade"]


def payout_band(score: int, pass_score: int) -> float:
    """Mirror of finalize(): fraction of escrow paid to claimant."""
    if score >= pass_score:
        return 1.0
    if score >= pass_score - 20:
        return 0.5
    return 0.0


def test_required_matches():
    assert _required_matches(1) == 1   # single criterion: exact
    assert _required_matches(2) == 2   # two criteria: exact
    assert _required_matches(5) == 4   # tolerate one flip
    assert _required_matches(10) == 8  # tolerate two flips


def test_parse_grade():
    g = _parse_grade({"verdicts": ["PASS", "FAIL", True], "score": 140})
    assert g == {"verdicts": [True, False, True], "score": 100}  # clamped
    g = _parse_grade('{"verdicts": ["pass"], "score": 55}')
    assert g == {"verdicts": [True], "score": 55}
    # Malformed LLM output degrades safely, never raises.
    assert _parse_grade("not json at all") == {"verdicts": [], "score": 0}
    assert _parse_grade(None) == {"verdicts": [], "score": 0}


def test_payout_bands():
    assert payout_band(70, 70) == 1.0
    assert payout_band(100, 70) == 1.0
    assert payout_band(69, 70) == 0.5
    assert payout_band(50, 70) == 0.5
    assert payout_band(49, 70) == 0.0
    assert payout_band(0, 70) == 0.0


def test_validator_agreement_rule():
    # Leader vs validator: same band, score within 15, >=80% verdicts.
    leader = {"verdicts": [True, True, True, True, False], "score": 78}
    mine = {"verdicts": [True, True, True, False, False], "score": 70}
    matches = sum(1 for a, b in zip(leader["verdicts"], mine["verdicts"]) if a == b)
    assert matches >= _required_matches(5)
    assert abs(leader["score"] - mine["score"]) <= 15
    assert payout_band(leader["score"], 70) == payout_band(mine["score"], 70)


if __name__ == "__main__":
    test_required_matches()
    test_parse_grade()
    test_payout_bands()
    test_validator_agreement_rule()
    print("all tests passed")
