"""
settlement_service.py — SplitFlow Core Algorithm
═══════════════════════════════════════════════════════════════════════
Implements the *Minimum Cash Flow* problem solver using a Greedy /
Graph approach.  This is the engine behind the "Simplify Debts" toggle.

Algorithm walkthrough
─────────────────────
Given N people with arbitrary debts:

Step 1 — Net Balance
    For every person P:
        net[P] = Σ(all amounts others owe P)  −  Σ(all amounts P owes others)
    Positive net  → P is a net creditor (people owe them money)
    Negative net  → P is a net debtor   (they owe others money)

Step 2 — Sort into two heaps
    creditors = [(net, userId), …]  (max-heap by net value)
    debtors   = [(|net|, userId), …] (max-heap by absolute value)

Step 3 — Greedy match
    Pick the largest creditor C and largest debtor D.
    Settle amount = min(C.balance, D.balance)
    Emit transaction: D pays C that amount.
    Subtract from both balances.

Step 4 — Recurse
    If a balance hits zero, remove that person.
    Repeat until all balances are zero.

Optimality guarantee
    This greedy produces AT MOST (N−1) transactions for N people, which
    is the theoretical minimum for a fully connected debt graph.
═══════════════════════════════════════════════════════════════════════
"""
from __future__ import annotations

import heapq
from dataclasses import dataclass, field
from decimal import Decimal, ROUND_HALF_UP
from typing import Dict, List, Optional
# [FIX M2] Removed unused `import uuid` — caused pylint/ruff F401 errors

EPS = Decimal("0.005")   # amounts below this are treated as zero


# ─────────────────────────────────────────────────────────────────
# Data types
# ─────────────────────────────────────────────────────────────────

@dataclass
class Transaction:
    """A single directed payment recommendation."""
    from_user_id: str
    to_user_id:   str
    amount:       Decimal
    is_optimized: bool = True   # False → raw "direct debt"


@dataclass
class SettlementPlan:
    """Full output of the settlement engine for one group."""
    group_id:      str
    optimized:     List[Transaction]      # Simplified (greedy) debts
    direct:        List[Transaction]      # Raw pairwise debts
    net_balances:  Dict[str, Decimal]     # userId → net position
    savings:       int = field(init=False)

    def __post_init__(self):
        self.savings = len(self.direct) - len(self.optimized)


# ─────────────────────────────────────────────────────────────────
# Step 1 — Net balance calculation
# ─────────────────────────────────────────────────────────────────

def compute_net_balances(
    expenses: List[dict],
    member_ids: List[str],
) -> Dict[str, Decimal]:
    """
    Build net balance map from a list of expense dicts.

    Each expense dict must contain:
        paidBy  : str          — user_id of the person who paid
        splits  : list[dict]   — [{userId, amount}, …]

    Returns:
        {user_id: Decimal}
        Positive value → this person is owed money (creditor)
        Negative value → this person owes money (debtor)
    """
    bal: Dict[str, Decimal] = {uid: Decimal("0") for uid in member_ids}

    for exp in expenses:
        paid_by = str(exp["paidBy"])
        bal[paid_by] = bal.get(paid_by, Decimal("0")) + Decimal(str(exp["amount"]))

        for split in exp.get("splits", []):
            uid = str(split["userId"])
            bal[uid] = bal.get(uid, Decimal("0")) - Decimal(str(split["amount"]))

    # Round to 2 dp to eliminate floating-point drift
    return {k: v.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) for k, v in bal.items()}


# ─────────────────────────────────────────────────────────────────
# Step 2–4 — Greedy solver  (Minimum Cash Flow)
# ─────────────────────────────────────────────────────────────────

def _greedy_simplify(net: Dict[str, Decimal]) -> List[Transaction]:
    """
    Core greedy algorithm.  Mutates a copy of `net`.

    Uses two max-heaps (simulated with negated values since Python's
    heapq is a min-heap):
        creditors: max-heap of (balance, user_id)
        debtors:   max-heap of (|balance|, user_id)
    """
    transactions: List[Transaction] = []
    balances = {k: v for k, v in net.items()}   # defensive copy

    # Build heaps  (negate for max-heap behaviour)
    creditors: list = []   # (−balance, uid)
    debtors:   list = []   # (−|balance|, uid)

    for uid, bal in balances.items():
        if bal > EPS:
            heapq.heappush(creditors, (-bal, uid))
        elif bal < -EPS:
            heapq.heappush(debtors,   (bal, uid))   # already negative → works as max-heap on |bal|

    iteration_cap = len(balances) * 3   # safety guard against infinite loops
    itr = 0

    while creditors and debtors and itr < iteration_cap:
        itr += 1

        neg_credit, creditor_id = heapq.heappop(creditors)
        credit = -neg_credit

        debt_val, debtor_id = heapq.heappop(debtors)
        debt = -debt_val    # make positive

        settle = min(credit, debt)
        settle = settle.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

        transactions.append(Transaction(
            from_user_id = debtor_id,
            to_user_id   = creditor_id,
            amount       = settle,
            is_optimized = True,
        ))

        remaining_credit = credit - settle
        remaining_debt   = debt   - settle

        if remaining_credit > EPS:
            heapq.heappush(creditors, (-remaining_credit, creditor_id))
        if remaining_debt > EPS:
            heapq.heappush(debtors, (-remaining_debt, debtor_id))

    return transactions


# ─────────────────────────────────────────────────────────────────
# Direct pairwise debts (no optimisation)
# ─────────────────────────────────────────────────────────────────

def _direct_debts(expenses: List[dict]) -> List[Transaction]:
    """
    Build raw A→B debt edges without any graph simplification.
    Multiple expenses between the same pair are summed.
    """
    pair_map: Dict[str, Decimal] = {}

    for exp in expenses:
        payer = str(exp["paidBy"])
        for split in exp.get("splits", []):
            uid = str(split["userId"])
            if uid == payer:
                continue   # payer's own share cancels out
            key = f"{uid}||{payer}"
            pair_map[key] = pair_map.get(key, Decimal("0")) + Decimal(str(split["amount"]))

    result: List[Transaction] = []
    for key, amt in pair_map.items():
        if amt <= EPS:
            continue
        from_uid, to_uid = key.split("||")
        result.append(Transaction(
            from_user_id = from_uid,
            to_user_id   = to_uid,
            amount       = amt.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
            is_optimized = False,
        ))
    return result


# ─────────────────────────────────────────────────────────────────
# Public API
# ─────────────────────────────────────────────────────────────────

def generate_settlement_plan(
    group_id:   str,
    expenses:   List[dict],
    member_ids: List[str],
) -> SettlementPlan:
    """
    Main entry point.  Returns a complete SettlementPlan containing
    both the optimised and direct debt views.

    Usage
    ─────
        from apps.expenses.settlement_service import generate_settlement_plan

        plan = generate_settlement_plan(
            group_id   = str(group.id),
            expenses   = list_of_expense_dicts,
            member_ids = [str(u.id) for u in group.members.all()],
        )

        # Optimised (Greedy)
        for txn in plan.optimized:
            print(f"{txn.from_user_id} pays {txn.to_user_id}: {txn.amount}")

        # Transaction savings
        print(f"Reduced from {len(plan.direct)} → {len(plan.optimized)} transactions")
    """
    net     = compute_net_balances(expenses, member_ids)
    opt     = _greedy_simplify(net)
    direct  = _direct_debts(expenses)

    return SettlementPlan(
        group_id     = group_id,
        optimized    = opt,
        direct       = direct,
        net_balances = net,
    )


def serialize_plan(plan: SettlementPlan, users_by_id: Optional[dict] = None) -> dict:
    """
    Convert a SettlementPlan to a JSON-serialisable dict for DRF responses.

    `users_by_id` is an optional {user_id: User} lookup for hydrated names.
    """
    def txn_to_dict(t: Transaction) -> dict:
        d = {
            "from_user_id": t.from_user_id,
            "to_user_id":   t.to_user_id,
            "amount":       str(t.amount),
            "is_optimized": t.is_optimized,
        }
        if users_by_id:
            fu = users_by_id.get(t.from_user_id)
            tu = users_by_id.get(t.to_user_id)
            if fu:
                d["from_user_name"]     = getattr(fu, "display_name", "") or fu.username
                d["from_user_initials"] = getattr(fu, "initials", "?")
                d["from_user_color"]    = getattr(fu, "avatar_color", "#888")
            if tu:
                d["to_user_name"]       = getattr(tu, "display_name", "") or tu.username
                d["to_user_initials"]   = getattr(tu, "initials", "?")
                d["to_user_color"]      = getattr(tu, "avatar_color", "#888")
        return d

    return {
        "group_id":     plan.group_id,
        "net_balances": {k: str(v) for k, v in plan.net_balances.items()},
        "optimized":    [txn_to_dict(t) for t in plan.optimized],
        "direct":       [txn_to_dict(t) for t in plan.direct],
        "stats": {
            "optimized_count": len(plan.optimized),
            "direct_count":    len(plan.direct),
            "savings":         plan.savings,
        },
    }
