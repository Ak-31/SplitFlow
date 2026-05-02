"""
models.py — SplitFlow Django Models
All relationships for Users, Groups, Expenses, and Settlements.
"""
import uuid
from django.db import models
from django.contrib.auth.models import AbstractUser


# ─────────────────────────────────────────────
# User
# ─────────────────────────────────────────────

class User(AbstractUser):
    """Extended user with avatar color and UUID PK."""
    id           = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    display_name = models.CharField(max_length=80, blank=True)
    avatar_color = models.CharField(max_length=7, default="#4f8ef7")   # hex
    created_at   = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.display_name or self.username

    @property
    def initials(self):
        parts = (self.display_name or self.username).split()
        return "".join(p[0].upper() for p in parts[:2])


# ─────────────────────────────────────────────
# Group
# ─────────────────────────────────────────────

class Group(models.Model):
    CATEGORY_CHOICES = [
        ("Travel", "Travel"), ("Home", "Home"), ("Food", "Food"),
        ("Entertainment", "Entertainment"), ("Work", "Work"), ("Other", "Other"),
    ]

    id         = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name       = models.CharField(max_length=120)
    icon       = models.CharField(max_length=8, default="💰")
    category   = models.CharField(max_length=30, choices=CATEGORY_CHOICES, default="Other")
    members    = models.ManyToManyField(User, through="GroupMembership", related_name="expense_groups")
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="owned_groups")
    created_at = models.DateTimeField(auto_now_add=True)
    is_active  = models.BooleanField(default=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.name


class GroupMembership(models.Model):
    """Through-model for Group ↔ User with join timestamp."""
    group    = models.ForeignKey(Group, on_delete=models.CASCADE)
    user     = models.ForeignKey(User, on_delete=models.CASCADE)
    joined   = models.DateTimeField(auto_now_add=True)
    is_admin = models.BooleanField(default=False)

    class Meta:
        unique_together = ("group", "user")


# ─────────────────────────────────────────────
# Expense
# ─────────────────────────────────────────────

class Expense(models.Model):
    CATEGORY_CHOICES = [
        ("Food", "Food"), ("Stay", "Stay"), ("Transport", "Transport"),
        ("Activity", "Activity"), ("Housing", "Housing"),
        ("Entertainment", "Entertainment"), ("Other", "Other"),
    ]
    SPLIT_TYPE_CHOICES = [
        ("equal",   "Equal"),
        ("exact",   "Exact Amounts"),
        ("percent", "Percentages"),
    ]

    id          = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    group       = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="expenses")
    description = models.CharField(max_length=200)
    amount      = models.DecimalField(max_digits=12, decimal_places=2)
    paid_by     = models.ForeignKey(User, on_delete=models.PROTECT, related_name="paid_expenses")
    category    = models.CharField(max_length=30, choices=CATEGORY_CHOICES, default="Other")
    split_type  = models.CharField(max_length=10, choices=SPLIT_TYPE_CHOICES, default="equal")
    date        = models.DateField()
    notes       = models.TextField(blank=True)
    created_by  = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="created_expenses")
    created_at  = models.DateTimeField(auto_now_add=True)
    updated_at  = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-date", "-created_at"]

    def __str__(self):
        return f"{self.description} — ${self.amount}"


class ExpenseSplit(models.Model):
    """
    Represents each participant's share of an expense.

    ┌────────────┬──────────┬─────────────────────────────────────────┐
    │ expense_id │ user_id  │ description                             │
    ├────────────┼──────────┼─────────────────────────────────────────┤
    │ FK         │ FK       │ Links to the main Expense record        │
    │            │          │ The person involved in this split       │
    ├────────────┼──────────┼─────────────────────────────────────────┤
    │ amount     │ Decimal  │ Specific portion this user owes/is owed │
    │ is_payer   │ Boolean  │ Did this user pay the bill?             │
    └────────────┴──────────┴─────────────────────────────────────────┘
    """
    id        = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    expense   = models.ForeignKey(Expense, on_delete=models.CASCADE, related_name="splits")
    user      = models.ForeignKey(User, on_delete=models.CASCADE, related_name="expense_splits")
    amount    = models.DecimalField(max_digits=12, decimal_places=2)
    is_payer  = models.BooleanField(default=False)   # True for the person who physically paid

    class Meta:
        unique_together = ("expense", "user")

    def __str__(self):
        return f"{self.user} owes ${self.amount} for {self.expense}"


# ─────────────────────────────────────────────
# Settlement
# ─────────────────────────────────────────────

class SettleTransaction(models.Model):
    """Records an actual payment between two members to settle a debt."""
    STATUS_CHOICES = [
        ("pending",   "Pending"),
        ("completed", "Completed"),
        ("cancelled", "Cancelled"),
    ]

    id          = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    group       = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="settlements")
    payer       = models.ForeignKey(User, on_delete=models.CASCADE, related_name="settlements_made")
    payee       = models.ForeignKey(User, on_delete=models.CASCADE, related_name="settlements_received")
    amount      = models.DecimalField(max_digits=12, decimal_places=2)
    status      = models.CharField(max_length=12, choices=STATUS_CHOICES, default="pending")
    note        = models.TextField(blank=True)
    created_at  = models.DateTimeField(auto_now_add=True)
    settled_at  = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.payer} → {self.payee}: ${self.amount} [{self.status}]"
