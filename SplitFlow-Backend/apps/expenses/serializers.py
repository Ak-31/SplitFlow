"""
serializers.py — SplitFlow Django REST Framework Serializers
"""
from decimal import Decimal
from rest_framework import serializers
from .models import User, Group, GroupMembership, Expense, ExpenseSplit, SettleTransaction


# ─────────────────────────────────────────────
# User
# ─────────────────────────────────────────────

class UserPublicSerializer(serializers.ModelSerializer):
    """Read-only public profile (safe to embed in nested responses)."""
    initials = serializers.ReadOnlyField()

    class Meta:
        model  = User
        fields = ["id", "username", "display_name", "email", "avatar_color", "initials"]
        read_only_fields = fields


class UserRegisterSerializer(serializers.ModelSerializer):
    """Used for POST /auth/register/."""
    password  = serializers.CharField(write_only=True, min_length=8)
    password2 = serializers.CharField(write_only=True, label="Confirm password")

    class Meta:
        model  = User
        fields = ["id", "username", "email", "display_name", "avatar_color", "password", "password2"]
        read_only_fields = ["id"]

    def validate(self, data):
        if data["password"] != data.pop("password2"):
            raise serializers.ValidationError({"password2": "Passwords do not match."})
        return data

    def create(self, validated_data):
        pwd = validated_data.pop("password")
        user = User(**validated_data)
        user.set_password(pwd)
        user.save()
        return user


class UserProfileSerializer(serializers.ModelSerializer):
    """Used for GET/PATCH /users/me/."""
    initials   = serializers.ReadOnlyField()
    created_at = serializers.ReadOnlyField()

    class Meta:
        model  = User
        fields = ["id", "username", "email", "display_name", "avatar_color", "initials", "created_at"]
        read_only_fields = ["id", "username", "initials", "created_at"]


# ─────────────────────────────────────────────
# Expense Split
# ─────────────────────────────────────────────

class ExpenseSplitReadSerializer(serializers.ModelSerializer):
    user = UserPublicSerializer(read_only=True)

    class Meta:
        model  = ExpenseSplit
        fields = ["id", "user", "amount", "is_payer"]


class ExpenseSplitWriteSerializer(serializers.ModelSerializer):
    """Nested write serializer — used inside ExpenseWriteSerializer."""
    class Meta:
        model  = ExpenseSplit
        fields = ["user", "amount", "is_payer"]


# ─────────────────────────────────────────────
# Expense
# ─────────────────────────────────────────────

class ExpenseReadSerializer(serializers.ModelSerializer):
    paid_by    = UserPublicSerializer(read_only=True)
    created_by = UserPublicSerializer(read_only=True)
    splits     = ExpenseSplitReadSerializer(many=True, read_only=True)

    class Meta:
        model  = Expense
        fields = [
            "id", "group", "description", "amount", "paid_by",
            "category", "split_type", "date", "notes",
            "created_by", "created_at", "updated_at", "splits",
        ]


class ExpenseWriteSerializer(serializers.ModelSerializer):
    """
    Handles creation with nested splits.

    Payload shape:
    {
        "group": "<uuid>",
        "description": "Hotel",
        "amount": "480.00",
        "paid_by": "<user_uuid>",
        "category": "Stay",
        "split_type": "equal",
        "date": "2025-06-10",
        "splits": [
            {"user": "<uuid>", "amount": "120.00", "is_payer": false},
            ...
        ]
    }
    """
    splits = ExpenseSplitWriteSerializer(many=True)

    class Meta:
        model  = Expense
        fields = [
            "group", "description", "amount", "paid_by",
            "category", "split_type", "date", "notes", "splits",
        ]

    def validate(self, data):
        splits     = data.get("splits", [])
        total      = data.get("amount", Decimal("0"))
        split_type = data.get("split_type", "equal")

        if not splits:
            raise serializers.ValidationError({"splits": "At least one split is required."})

        split_sum = sum(Decimal(str(s["amount"])) for s in splits)
        if abs(split_sum - total) > Decimal("0.05"):
            raise serializers.ValidationError({
                "splits": f"Split amounts ({split_sum}) must equal the total expense amount ({total})."
            })

        payer_splits = [s for s in splits if s.get("is_payer")]
        if len(payer_splits) != 1:
            raise serializers.ValidationError({"splits": "Exactly one split must have is_payer=true."})

        if payer_splits[0]["user"].id != data["paid_by"].id:
            raise serializers.ValidationError({"splits": "The is_payer split must match paid_by."})

        return data

    def create(self, validated_data):
        splits_data = validated_data.pop("splits")
        request     = self.context.get("request")
        expense     = Expense.objects.create(
            **validated_data,
            created_by=request.user if request else None,
        )
        ExpenseSplit.objects.bulk_create([
            ExpenseSplit(expense=expense, **s) for s in splits_data
        ])
        return expense

    def to_representation(self, instance):
        return ExpenseReadSerializer(instance, context=self.context).data


# ─────────────────────────────────────────────
# Group
# ─────────────────────────────────────────────

class GroupMembershipSerializer(serializers.ModelSerializer):
    user = UserPublicSerializer(read_only=True)

    class Meta:
        model  = GroupMembership
        fields = ["user", "joined", "is_admin"]


class GroupReadSerializer(serializers.ModelSerializer):
    members    = UserPublicSerializer(many=True, read_only=True)
    created_by = UserPublicSerializer(read_only=True)
    expense_count = serializers.SerializerMethodField()
    total_spent   = serializers.SerializerMethodField()

    class Meta:
        model  = Group
        fields = [
            "id", "name", "icon", "category", "members",
            "created_by", "created_at", "is_active",
            "expense_count", "total_spent",
        ]

    def get_expense_count(self, obj):
        return obj.expenses.count()

    def get_total_spent(self, obj):
        from django.db.models import Sum
        result = obj.expenses.aggregate(total=Sum("amount"))["total"]
        return str(result or Decimal("0"))


class GroupWriteSerializer(serializers.ModelSerializer):
    member_ids = serializers.ListField(
        child=serializers.UUIDField(), write_only=True, min_length=2,
        help_text="List of user UUIDs to include in this group (must include creator).",
    )

    class Meta:
        model  = Group
        fields = ["name", "icon", "category", "member_ids"]

    def validate_member_ids(self, value):
        existing = set(User.objects.filter(id__in=value).values_list("id", flat=True))
        missing  = set(str(v) for v in value) - set(str(e) for e in existing)
        if missing:
            raise serializers.ValidationError(f"Users not found: {missing}")
        return value

    def create(self, validated_data):
        member_ids = validated_data.pop("member_ids")
        request    = self.context.get("request")
        group      = Group.objects.create(**validated_data, created_by=request.user if request else None)

        # [FIX C3] Always include the creator in membership, even if they forgot
        # to add themselves. Without this, get_queryset's `members=request.user`
        # filter returns nothing and the creator never sees the group they just made.
        creator_id = str(request.user.id) if request else None
        uid_strings = [str(uid) for uid in member_ids]
        if creator_id and creator_id not in uid_strings:
            uid_strings.append(creator_id)

        memberships = []
        for uid in uid_strings:
            memberships.append(GroupMembership(
                group    = group,
                user_id  = uid,
                is_admin = (str(uid) == creator_id),
            ))
        GroupMembership.objects.bulk_create(memberships, ignore_conflicts=True)
        return group

    def to_representation(self, instance):
        return GroupReadSerializer(instance, context=self.context).data


# ─────────────────────────────────────────────
# Settlement
# ─────────────────────────────────────────────

class SettleTransactionSerializer(serializers.ModelSerializer):
    payer      = UserPublicSerializer(read_only=True)
    payee      = UserPublicSerializer(read_only=True)
    payer_id   = serializers.UUIDField(write_only=True)
    payee_id   = serializers.UUIDField(write_only=True)

    class Meta:
        model  = SettleTransaction
        fields = [
            "id", "group", "payer", "payee", "payer_id", "payee_id",
            "amount", "status", "note", "created_at", "settled_at",
        ]
        read_only_fields = ["id", "created_at"]

    def validate(self, data):
        if data.get("payer_id") == data.get("payee_id"):
            raise serializers.ValidationError("Payer and payee cannot be the same person.")
        group = data.get("group")
        if group:
            member_ids = list(group.members.values_list("id", flat=True))
            if data.get("payer_id") not in member_ids:
                raise serializers.ValidationError({"payer_id": "Payer is not a member of this group."})
            if data.get("payee_id") not in member_ids:
                raise serializers.ValidationError({"payee_id": "Payee is not a member of this group."})
        return data

    def create(self, validated_data):
        # [FIX M1] The previous code did:
        #   validated_data["payer_id"] = validated_data.pop("payer_id")
        #   validated_data["payee_id"] = validated_data.pop("payee_id")
        # That is a pure no-op (pop + reassign to identical key). Django ORM
        # already accepts payer_id / payee_id as FK column names, so we just
        # pass validated_data straight to super().create().
        return super().create(validated_data)


# ─────────────────────────────────────────────
# Settlement Plan  (read-only / computed)
# ─────────────────────────────────────────────

class TransactionSuggestionSerializer(serializers.Serializer):
    """Single debt-payment suggestion from the algorithm."""
    from_user_id      = serializers.UUIDField()
    to_user_id        = serializers.UUIDField()
    amount            = serializers.DecimalField(max_digits=12, decimal_places=2)
    is_optimized      = serializers.BooleanField()
    from_user_name    = serializers.CharField(required=False)
    to_user_name      = serializers.CharField(required=False)
    from_user_initials = serializers.CharField(required=False)
    to_user_initials   = serializers.CharField(required=False)
    from_user_color    = serializers.CharField(required=False)
    to_user_color      = serializers.CharField(required=False)


class SettlementPlanSerializer(serializers.Serializer):
    """Full computed settlement plan for a group."""
    group_id     = serializers.UUIDField()
    net_balances = serializers.DictField(child=serializers.CharField())
    optimized    = TransactionSuggestionSerializer(many=True)
    direct       = TransactionSuggestionSerializer(many=True)
    stats        = serializers.DictField()
