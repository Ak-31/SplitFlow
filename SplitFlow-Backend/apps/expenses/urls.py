"""
urls.py — SplitFlow URL Configuration

API surface:
    POST   /api/auth/register/          Register new user
    POST   /api/auth/token/             Obtain JWT pair (access + refresh)
    POST   /api/auth/token/refresh/     Refresh access token
    POST   /api/auth/token/verify/      Verify token validity

    GET    /api/users/me/               Current user profile
    PATCH  /api/users/me/               Update profile
    GET    /api/users/                  Search users

    GET    /api/groups/                 List user's groups
    POST   /api/groups/                 Create group
    GET    /api/groups/{id}/            Group detail
    PATCH  /api/groups/{id}/            Update group
    DELETE /api/groups/{id}/            Delete (soft) group
    POST   /api/groups/{id}/add_member/
    POST   /api/groups/{id}/remove_member/
    GET    /api/groups/{id}/settle/     ← Greedy algorithm endpoint

    GET    /api/expenses/               List expenses (?group_id=)
    POST   /api/expenses/               Create expense + splits
    GET    /api/expenses/{id}/          Expense detail
    PATCH  /api/expenses/{id}/          Update expense
    DELETE /api/expenses/{id}/          Delete expense

    GET    /api/settlements/            List settlements (?group_id=)
    POST   /api/settlements/            Record settlement
    GET    /api/settlements/{id}/       Settlement detail
    PATCH  /api/settlements/{id}/confirm/

    GET    /api/dashboard/              Aggregated dashboard data
"""
from django.urls import path, include
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import (
    TokenObtainPairView,
    TokenRefreshView,
    TokenVerifyView,
)
from .views import (
    RegisterView,
    MeView,
    UserListView,
    GroupViewSet,
    ExpenseViewSet,
    SettleTransactionViewSet,
    DashboardView,
)

router = DefaultRouter()
router.register(r"groups",      GroupViewSet,              basename="group")
router.register(r"expenses",    ExpenseViewSet,            basename="expense")
router.register(r"settlements", SettleTransactionViewSet,  basename="settlement")

urlpatterns = [
    # ── Auth ────────────────────────────────────────────────────
    path("auth/register/",          RegisterView.as_view(),       name="auth-register"),
    path("auth/token/",             TokenObtainPairView.as_view(), name="token-obtain"),
    path("auth/token/refresh/",     TokenRefreshView.as_view(),   name="token-refresh"),
    path("auth/token/verify/",      TokenVerifyView.as_view(),    name="token-verify"),

    # ── Users ───────────────────────────────────────────────────
    path("users/me/",               MeView.as_view(),             name="user-me"),
    path("users/",                  UserListView.as_view(),        name="user-list"),

    # ── Dashboard ───────────────────────────────────────────────
    path("dashboard/",              DashboardView.as_view(),       name="dashboard"),

    # ── Router (Groups, Expenses, Settlements) ──────────────────
    path("", include(router.urls)),
]
