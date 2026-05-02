"""
admin.py — SplitFlow Django Admin registrations
"""
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.utils.html import format_html

from .models import User, Group, GroupMembership, Expense, ExpenseSplit, SettleTransaction


# ── User ─────────────────────────────────────────────────────────

@admin.register(User)
class UserAdmin(BaseUserAdmin):
    list_display  = ["username", "display_name", "email", "color_preview", "date_joined", "is_active"]
    list_filter   = ["is_active", "is_staff"]
    search_fields = ["username", "email", "display_name"]

    fieldsets = BaseUserAdmin.fieldsets + (
        ("SplitFlow Profile", {"fields": ("display_name", "avatar_color")}),
    )

    def color_preview(self, obj):
        return format_html(
            '<span style="display:inline-block;width:16px;height:16px;border-radius:50%;'
            'background:{};border:1px solid #ccc;" title="{}"></span>',
            obj.avatar_color, obj.avatar_color,
        )
    color_preview.short_description = "Color"


# ── Group ────────────────────────────────────────────────────────

class GroupMembershipInline(admin.TabularInline):
    model  = GroupMembership
    extra  = 0
    fields = ["user", "is_admin", "joined"]
    readonly_fields = ["joined"]


@admin.register(Group)
class GroupAdmin(admin.ModelAdmin):
    list_display   = ["name", "icon", "category", "member_count", "expense_count", "is_active", "created_at"]
    list_filter    = ["category", "is_active"]
    search_fields  = ["name"]
    inlines        = [GroupMembershipInline]
    readonly_fields = ["created_at"]

    def member_count(self, obj):
        return obj.members.count()
    member_count.short_description = "Members"

    def expense_count(self, obj):
        return obj.expenses.count()
    expense_count.short_description = "Expenses"


# ── Expense ──────────────────────────────────────────────────────

class ExpenseSplitInline(admin.TabularInline):
    model  = ExpenseSplit
    extra  = 0
    fields = ["user", "amount", "is_payer"]


@admin.register(Expense)
class ExpenseAdmin(admin.ModelAdmin):
    list_display   = ["description", "amount", "paid_by", "group", "category", "split_type", "date", "created_at"]
    list_filter    = ["category", "split_type", "group"]
    search_fields  = ["description", "paid_by__username", "group__name"]
    readonly_fields = ["created_at", "updated_at"]
    inlines        = [ExpenseSplitInline]
    date_hierarchy  = "date"

    def get_queryset(self, request):
        return super().get_queryset(request).select_related("paid_by", "group", "created_by")


@admin.register(ExpenseSplit)
class ExpenseSplitAdmin(admin.ModelAdmin):
    list_display  = ["expense", "user", "amount", "is_payer"]
    list_filter   = ["is_payer"]
    search_fields = ["expense__description", "user__username"]


# ── Settlement ───────────────────────────────────────────────────

@admin.register(SettleTransaction)
class SettleTransactionAdmin(admin.ModelAdmin):
    list_display   = ["payer", "payee", "amount", "group", "status", "created_at", "settled_at"]
    list_filter    = ["status", "group"]
    search_fields  = ["payer__username", "payee__username", "group__name"]
    readonly_fields = ["created_at"]
    actions        = ["mark_completed"]

    def mark_completed(self, request, queryset):
        from django.utils import timezone
        updated = queryset.filter(status="pending").update(
            status="completed", settled_at=timezone.now()
        )
        self.message_user(request, f"{updated} settlement(s) marked as completed.")
    mark_completed.short_description = "Mark selected as completed"
