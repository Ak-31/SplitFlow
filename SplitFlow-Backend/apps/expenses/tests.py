"""
tests.py — SplitFlow Test Suite
Covers the Minimum Cash Flow algorithm and critical API endpoints.
Run with: python manage.py test apps.expenses
"""
from decimal import Decimal
from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APITestCase, APIClient
from rest_framework import status

from .models import User, Group, GroupMembership, Expense, ExpenseSplit
from .settlement_service import (
    compute_net_balances,
    generate_settlement_plan,
    _greedy_simplify,
    _direct_debts,
)


# ═════════════════════════════════════════════════
# § 1.  Algorithm Unit Tests
# ═════════════════════════════════════════════════

class NetBalanceTest(TestCase):
    """Test that net balance computation is correct."""

    def _make_expense(self, paid_by, amount, splits):
        return {
            "paidBy": paid_by,
            "amount": str(amount),
            "splits": [{"userId": uid, "amount": str(amt)} for uid, amt in splits],
        }

    def test_equal_split_three_people(self):
        """Alice pays $90; split equally → Bob/Carol each owe $30."""
        expenses = [self._make_expense("A", 90, [("A", 30), ("B", 30), ("C", 30)])]
        net = compute_net_balances(expenses, ["A", "B", "C"])

        self.assertEqual(net["A"],  Decimal("60"))   # paid 90, owes 30
        self.assertEqual(net["B"],  Decimal("-30"))
        self.assertEqual(net["C"],  Decimal("-30"))

    def test_multiple_expenses(self):
        """A pays 60, B pays 30, C pays 0; equal three-way split."""
        e1 = self._make_expense("A", 60, [("A", 20), ("B", 20), ("C", 20)])
        e2 = self._make_expense("B", 30, [("A", 10), ("B", 10), ("C", 10)])
        net = compute_net_balances([e1, e2], ["A", "B", "C"])

        self.assertEqual(net["A"],  Decimal("30"))    # paid 60, owes 30 → net +30
        self.assertEqual(net["B"],  Decimal("0"))     # paid 30, owes 30 → net 0
        self.assertEqual(net["C"],  Decimal("-30"))   # paid 0,  owes 30 → net -30

    def test_all_net_sum_to_zero(self):
        """Conservation of money: all nets must sum to zero."""
        expenses = [
            self._make_expense("A", 100, [("A", 25), ("B", 25), ("C", 25), ("D", 25)]),
            self._make_expense("C",  60, [("A", 20), ("B", 20), ("C", 20)]),
        ]
        net = compute_net_balances(expenses, ["A", "B", "C", "D"])
        total = sum(net.values())
        self.assertAlmostEqual(float(total), 0, places=2)


class GreedyAlgorithmTest(TestCase):
    """Test the Minimum Cash Flow greedy solver."""

    def _net(self, d):
        return {k: Decimal(str(v)) for k, v in d.items()}

    def test_simple_two_person(self):
        """A owes B $50."""
        net  = self._net({"A": 50, "B": -50})
        txns = _greedy_simplify(net)
        self.assertEqual(len(txns), 1)
        self.assertEqual(txns[0].from_user_id, "B")
        self.assertEqual(txns[0].to_user_id,   "A")
        self.assertEqual(txns[0].amount,        Decimal("50"))

    def test_triangle_collapses_to_one(self):
        """
        Classic triangle: A→B $20, B→C $20, C→A $20.
        Net balances are all zero → no transactions needed.
        """
        net  = self._net({"A": 0, "B": 0, "C": 0})
        txns = _greedy_simplify(net)
        self.assertEqual(len(txns), 0)

    def test_four_people_minimized(self):
        """
        A is owed $90, B owes $30, C owes $30, D owes $30.
        Optimal: 3 transactions (one per debtor).
        """
        net  = self._net({"A": 90, "B": -30, "C": -30, "D": -30})
        txns = _greedy_simplify(net)
        self.assertEqual(len(txns), 3)
        self.assertTrue(all(t.to_user_id == "A" for t in txns))
        total_settled = sum(t.amount for t in txns)
        self.assertEqual(total_settled, Decimal("90"))

    def test_greedy_fewer_than_direct(self):
        """Greedy should produce ≤ transactions than direct debts."""
        expenses = [
            {"paidBy": "A", "amount": "100", "splits": [{"userId": "A","amount":"50"},{"userId":"B","amount":"50"}]},
            {"paidBy": "B", "amount": "60",  "splits": [{"userId": "B","amount":"30"},{"userId":"C","amount":"30"}]},
            {"paidBy": "C", "amount": "40",  "splits": [{"userId": "C","amount":"20"},{"userId": "A","amount":"20"}]},
        ]
        plan = generate_settlement_plan("g1", expenses, ["A","B","C"])
        self.assertLessEqual(len(plan.optimized), len(plan.direct))

    def test_savings_computed(self):
        """SettlementPlan.savings == direct_count - optimized_count."""
        expenses = [
            {"paidBy": "A", "amount": "120", "splits": [{"userId":"A","amount":"40"},{"userId":"B","amount":"40"},{"userId":"C","amount":"40"}]},
            {"paidBy": "B", "amount": "90",  "splits": [{"userId":"A","amount":"30"},{"userId":"B","amount":"30"},{"userId":"C","amount":"30"}]},
        ]
        plan = generate_settlement_plan("g1", expenses, ["A","B","C"])
        self.assertEqual(plan.savings, len(plan.direct) - len(plan.optimized))

    def test_all_settled_returns_empty(self):
        """If all balances are zero, no transactions returned."""
        net  = self._net({"A": 0, "B": 0, "C": 0})
        txns = _greedy_simplify(net)
        self.assertEqual(txns, [])

    def test_large_group(self):
        """10-person group → greedy produces ≤ 9 transactions."""
        members = [f"U{i}" for i in range(10)]
        # Alternating payers
        expenses = []
        for i, uid in enumerate(members):
            splits = [{"userId": m, "amount": "10"} for m in members]
            expenses.append({"paidBy": uid, "amount": str(10 * len(members)), "splits": splits})
            if i >= 3:
                break   # Only first 4 pay anything
        plan = generate_settlement_plan("g-large", expenses, members)
        self.assertLessEqual(len(plan.optimized), len(members) - 1)


# ═════════════════════════════════════════════════
# § 2.  API Integration Tests
# ═════════════════════════════════════════════════

class AuthAPITest(APITestCase):
    """Test JWT registration and token issuance."""

    def test_register_new_user(self):
        url  = reverse("auth-register")
        data = {
            "username":     "testuser",
            "email":        "test@example.com",
            "display_name": "Test User",
            "avatar_color": "#00d4aa",
            "password":     "securepass123",
            "password2":    "securepass123",
        }
        res = self.client.post(url, data, format="json")
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertIn("id", res.data)

    def test_register_password_mismatch(self):
        url  = reverse("auth-register")
        data = {"username": "u2", "email": "u2@x.com", "password": "abc12345", "password2": "different"}
        res  = self.client.post(url, data, format="json")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_obtain_jwt(self):
        User.objects.create_user(username="alice", password="pass1234")
        url  = reverse("token-obtain")
        res  = self.client.post(url, {"username": "alice", "password": "pass1234"}, format="json")
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("access",  res.data)
        self.assertIn("refresh", res.data)


class GroupAPITest(APITestCase):
    """Test group CRUD and settle endpoint."""

    def setUp(self):
        self.alice = User.objects.create_user(username="alice_g", password="pass1234", display_name="Alice")
        self.bob   = User.objects.create_user(username="bob_g",   password="pass1234", display_name="Bob")
        self.client.force_authenticate(user=self.alice)

    def _create_group(self):
        url  = reverse("group-list")
        data = {
            "name":       "Test Group",
            "icon":       "🧪",
            "category":   "Other",
            "member_ids": [str(self.alice.id), str(self.bob.id)],
        }
        res = self.client.post(url, data, format="json")
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        return res.data["id"]

    def test_create_group(self):
        gid = self._create_group()
        self.assertIsNotNone(gid)

    def test_list_only_own_groups(self):
        self._create_group()
        carol = User.objects.create_user(username="carol_g", password="pass1234")
        Group.objects.create(name="Other Group", created_by=carol)
        res = self.client.get(reverse("group-list"))
        # alice should only see the group she's in
        names = [g["name"] for g in res.data["results"]]
        self.assertIn("Test Group", names)
        self.assertNotIn("Other Group", names)

    def test_settle_endpoint_returns_plan(self):
        gid = self._create_group()
        url = reverse("group-settle", kwargs={"pk": gid})
        res = self.client.get(url)
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn("optimized",    res.data)
        self.assertIn("direct",       res.data)
        self.assertIn("net_balances", res.data)
        self.assertIn("stats",        res.data)


class ExpenseAPITest(APITestCase):
    """Test expense creation and split validation."""

    def setUp(self):
        self.alice = User.objects.create_user(username="alice_e", password="pass1234", display_name="Alice")
        self.bob   = User.objects.create_user(username="bob_e",   password="pass1234", display_name="Bob")
        self.client.force_authenticate(user=self.alice)
        # Create group
        grp  = Group.objects.create(name="Shared", created_by=self.alice)
        GroupMembership.objects.create(group=grp, user=self.alice, is_admin=True)
        GroupMembership.objects.create(group=grp, user=self.bob)
        self.group = grp

    def _expense_payload(self, amount="100.00"):
        half = str(round(float(amount) / 2, 2))
        return {
            "group":       str(self.group.id),
            "description": "Dinner",
            "amount":      amount,
            "paid_by":     str(self.alice.id),
            "category":    "Food",
            "split_type":  "equal",
            "date":        "2025-07-01",
            "splits": [
                {"user": str(self.alice.id), "amount": half, "is_payer": True},
                {"user": str(self.bob.id),   "amount": half, "is_payer": False},
            ],
        }

    def test_create_expense_success(self):
        res = self.client.post(reverse("expense-list"), self._expense_payload(), format="json")
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data["description"], "Dinner")
        self.assertEqual(len(res.data["splits"]), 2)

    def test_create_expense_split_mismatch(self):
        payload = self._expense_payload("100.00")
        payload["splits"][1]["amount"] = "10.00"   # sum = 60, total = 100
        res = self.client.post(reverse("expense-list"), payload, format="json")
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_expense_appears_in_settle(self):
        self.client.post(reverse("expense-list"), self._expense_payload("80.00"), format="json")
        url = reverse("group-settle", kwargs={"pk": str(self.group.id)})
        res = self.client.get(url)
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        # Bob owes Alice $40
        opt = res.data["optimized"]
        self.assertEqual(len(opt), 1)
        self.assertAlmostEqual(float(opt[0]["amount"]), 40.0, places=2)
