"""
views.py — SplitFlow API Views
All endpoints are JWT-authenticated via rest_framework_simplejwt.
"""
from django.utils import timezone
from rest_framework import generics, permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Group, GroupMembership, Expense, SettleTransaction, User
from .serializers import (
    ExpenseReadSerializer, ExpenseWriteSerializer,
    GroupReadSerializer, GroupWriteSerializer,
    SettleTransactionSerializer, SettlementPlanSerializer,
    UserRegisterSerializer, UserProfileSerializer, UserPublicSerializer,
)
from .settlement_service import generate_settlement_plan, serialize_plan, compute_net_balances


# ─────────────────────────────────────────────
# Auth / User
# ─────────────────────────────────────────────

class RegisterView(generics.CreateAPIView):
    """
    POST /api/auth/register/
    Body: { username, email, display_name, avatar_color, password, password2 }
    Returns: Created user (no token — client must call /api/auth/token/).
    """
    queryset           = User.objects.all()
    serializer_class   = UserRegisterSerializer
    permission_classes = [permissions.AllowAny]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        return Response(
            UserProfileSerializer(user).data,
            status=status.HTTP_201_CREATED,
        )


class MeView(generics.RetrieveUpdateAPIView):
    """
    GET  /api/users/me/     → current user profile
    PATCH /api/users/me/    → update display_name / avatar_color
    """
    serializer_class   = UserProfileSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        return self.request.user


class UserListView(generics.ListAPIView):
    """
    GET /api/users/?search=<name>
    Used by the frontend to search for users when creating a group.
    """
    serializer_class   = UserPublicSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        qs = User.objects.all().exclude(id=self.request.user.id)
        q  = self.request.query_params.get("search", "")
        if q:
            qs = qs.filter(display_name__icontains=q) | qs.filter(username__icontains=q)
        return qs[:20]


# ─────────────────────────────────────────────
# Groups
# ─────────────────────────────────────────────

class GroupViewSet(viewsets.ModelViewSet):
    """
    /api/groups/
    ├── GET    → list groups the authenticated user belongs to
    ├── POST   → create a new group
    ├── GET    /{id}/  → retrieve group detail
    ├── PATCH  /{id}/  → update group metadata
    ├── DELETE /{id}/  → soft-delete (set is_active=False)
    └── POST   /{id}/add_member/    → add a member
        POST   /{id}/remove_member/ → remove a member
        GET    /{id}/settle/        → compute settlement plan
    """
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return (
            Group.objects.filter(members=self.request.user, is_active=True)
            .prefetch_related("members", "expenses")
            .select_related("created_by")
        )

    def get_serializer_class(self):
        if self.action in ("create", "partial_update", "update"):
            return GroupWriteSerializer
        return GroupReadSerializer

    def destroy(self, request, *args, **kwargs):
        """Soft delete."""
        group = self.get_object()
        group.is_active = False
        group.save(update_fields=["is_active"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="add_member")
    def add_member(self, request, pk=None):
        """POST /api/groups/{id}/add_member/  { "user_id": "<uuid>" }"""
        group   = self.get_object()
        user_id = request.data.get("user_id")
        try:
            user = User.objects.get(id=user_id)
        except User.DoesNotExist:
            return Response({"error": "User not found."}, status=404)
        GroupMembership.objects.get_or_create(group=group, user=user)
        return Response(GroupReadSerializer(group, context={"request": request}).data)

    @action(detail=True, methods=["post"], url_path="remove_member")
    def remove_member(self, request, pk=None):
        """POST /api/groups/{id}/remove_member/  { "user_id": "<uuid>" }"""
        group   = self.get_object()
        user_id = request.data.get("user_id")
        deleted, _ = GroupMembership.objects.filter(group=group, user_id=user_id).delete()
        if not deleted:
            return Response({"error": "Member not found in group."}, status=404)
        return Response(GroupReadSerializer(group, context={"request": request}).data)

    @action(detail=True, methods=["get"], url_path="settle")
    def settle(self, request, pk=None):
        """
        GET /api/groups/{id}/settle/
        Returns both 'optimized' and 'direct' debt views.

        Query params:
            ?mode=optimized  (default) — simplified greedy result
            ?mode=direct               — raw pairwise debts
        """
        group      = self.get_object()
        member_ids = [str(m.id) for m in group.members.all()]
        users_by_id = {str(u.id): u for u in group.members.all()}

        # Build expense dicts for the algorithm
        expense_dicts = []
        for exp in group.expenses.prefetch_related("splits").all():
            expense_dicts.append({
                "paidBy": str(exp.paid_by_id),
                "amount": str(exp.amount),
                "splits": [
                    {"userId": str(s.user_id), "amount": str(s.amount)}
                    for s in exp.splits.all()
                ],
            })

        plan   = generate_settlement_plan(str(group.id), expense_dicts, member_ids)
        output = serialize_plan(plan, users_by_id=users_by_id)

        serializer = SettlementPlanSerializer(data=output)
        serializer.is_valid()
        return Response(output)


# ─────────────────────────────────────────────
# Expenses
# ─────────────────────────────────────────────

class ExpenseViewSet(viewsets.ModelViewSet):
    """
    /api/expenses/
    ├── GET    → list expenses for a group   (?group_id=<uuid>)
    ├── POST   → add expense (with nested splits)
    ├── GET    /{id}/  → expense detail
    ├── PATCH  /{id}/  → update expense & re-split
    └── DELETE /{id}/  → delete expense
    """
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        qs = Expense.objects.filter(
            group__members=self.request.user
        ).select_related("paid_by", "created_by", "group").prefetch_related("splits__user")

        group_id = self.request.query_params.get("group_id")
        if group_id:
            qs = qs.filter(group_id=group_id)
        return qs

    def get_serializer_class(self):
        if self.action in ("create", "partial_update", "update"):
            return ExpenseWriteSerializer
        return ExpenseReadSerializer

    def destroy(self, request, *args, **kwargs):
        """Only the expense creator or group admin can delete."""
        expense = self.get_object()
        is_creator = expense.created_by == request.user
        is_admin   = GroupMembership.objects.filter(
            group=expense.group, user=request.user, is_admin=True
        ).exists()
        if not (is_creator or is_admin):
            return Response({"error": "Permission denied."}, status=403)
        expense.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


# ─────────────────────────────────────────────
# Settlements (actual recorded payments)
# ─────────────────────────────────────────────

class SettleTransactionViewSet(viewsets.ModelViewSet):
    """
    /api/settlements/
    ├── GET    → list settlements for a group (?group_id=<uuid>)
    ├── POST   → record a new settlement
    ├── GET    /{id}/   → detail
    └── PATCH  /{id}/confirm/  → mark as completed
    """
    serializer_class   = SettleTransactionSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        qs = SettleTransaction.objects.filter(
            group__members=self.request.user
        ).select_related("payer", "payee", "group")

        group_id = self.request.query_params.get("group_id")
        if group_id:
            qs = qs.filter(group_id=group_id)
        return qs

    @action(detail=True, methods=["patch"], url_path="confirm")
    def confirm(self, request, pk=None):
        """PATCH /api/settlements/{id}/confirm/ → mark completed."""
        settlement = self.get_object()
        if settlement.status == "completed":
            return Response({"detail": "Already confirmed."}, status=400)
        settlement.status     = "completed"
        settlement.settled_at = timezone.now()
        settlement.save(update_fields=["status", "settled_at"])
        return Response(SettleTransactionSerializer(settlement).data)


# ─────────────────────────────────────────────
# Dashboard summary
# ─────────────────────────────────────────────

class DashboardView(APIView):
    """
    GET /api/dashboard/
    Returns aggregated balances, recent activity, and per-group summaries
    for the authenticated user.  Single-request optimised endpoint.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        user   = request.user
        groups = Group.objects.filter(members=user, is_active=True).prefetch_related(
            "members", "expenses__splits", "expenses__paid_by"
        )

        group_summaries = []
        all_net = {}

        for g in groups:
            member_ids  = [str(m.id) for m in g.members.all()]
            expense_dicts = [
                {
                    "paidBy": str(e.paid_by_id),
                    "amount": str(e.amount),
                    "splits": [{"userId": str(s.user_id), "amount": str(s.amount)} for s in e.splits.all()],
                }
                for e in g.expenses.all()
            ]
            # [FIX C2] compute_net_balances now imported at module level (top of file)
            net     = compute_net_balances(expense_dicts, member_ids)
            my_bal  = net.get(str(user.id), 0)
            total_s = sum(float(e.amount) for e in g.expenses.all())

            # Accumulate global net per user
            for uid, val in net.items():
                all_net[uid] = float(all_net.get(uid, 0)) + float(val)

            group_summaries.append({
                "id":            str(g.id),
                "name":          g.name,
                "icon":          g.icon,
                "category":      g.category,
                "member_count":  len(member_ids),
                "expense_count": len(expense_dicts),
                "total_spent":   round(total_s, 2),
                "my_balance":    round(float(my_bal), 2),
            })

        # Recent 10 expenses across all groups
        recent_expenses = (
            Expense.objects.filter(group__members=user, group__is_active=True)
            .select_related("paid_by", "group")
            .order_by("-created_at")[:10]
        )
        activity = [
            {
                "id":          str(e.id),
                "description": e.description,
                "amount":      str(e.amount),
                "paid_by":     UserPublicSerializer(e.paid_by).data,
                "group_name":  e.group.name,
                "group_icon":  e.group.icon,
                "date":        str(e.date),
                "created_at":  e.created_at.isoformat(),
            }
            for e in recent_expenses
        ]

        return Response({
            "my_net_balance": round(float(all_net.get(str(user.id), 0)), 2),
            "groups":         group_summaries,
            "recent_activity": activity,
            "all_net_balances": {k: round(float(v), 2) for k, v in all_net.items()},
        })
