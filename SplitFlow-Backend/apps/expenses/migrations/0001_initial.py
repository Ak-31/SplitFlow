"""
0001_initial.py
───────────────────────────────────────────────────────────────────
Initial migration for the expenses app.

WHY THIS FILE IS REQUIRED
  settings.py sets AUTH_USER_MODEL = "expenses.User".
  Django's migration loader requires every app that other apps
  depend on (auth, admin, token_blacklist all depend on the User
  model) to have at least one real migration file.
  The empty migrations/__init__.py is NOT enough — Django needs
  this 0001_initial.py to build its internal dependency graph,
  otherwise it raises:
      ValueError: Dependency on app with no migrations: expenses
"""

import django.contrib.auth.models
import django.contrib.auth.validators
import django.db.models.deletion
import django.utils.timezone
import uuid
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True

    # ── Dependencies ─────────────────────────────────────────────
    # We depend on auth (for AbstractUser's permissions machinery)
    # and contenttypes (for GenericForeignKey / permission framework).
    dependencies = [
        ("auth", "0012_alter_user_first_name_max_length"),
        ("contenttypes", "0002_remove_content_type_name"),
    ]

    operations = [

        # ── 1. User (extends AbstractUser) ───────────────────────
        migrations.CreateModel(
            name="User",
            fields=[
                # AbstractUser core fields
                ("password",      models.CharField(max_length=128, verbose_name="password")),
                ("last_login",    models.DateTimeField(blank=True, null=True, verbose_name="last login")),
                ("is_superuser",  models.BooleanField(
                    default=False,
                    help_text="Designates that this user has all permissions without explicitly assigning them.",
                    verbose_name="superuser status",
                )),
                ("username", models.CharField(
                    error_messages={"unique": "A user with that username already exists."},
                    help_text="Required. 150 characters or fewer. Letters, digits and @/./+/-/_ only.",
                    max_length=150,
                    unique=True,
                    validators=[django.contrib.auth.validators.UnicodeUsernameValidator()],
                    verbose_name="username",
                )),
                ("first_name",  models.CharField(blank=True, max_length=150, verbose_name="first name")),
                ("last_name",   models.CharField(blank=True, max_length=150, verbose_name="last name")),
                ("email",       models.EmailField(blank=True, max_length=254, verbose_name="email address")),
                ("is_staff",    models.BooleanField(
                    default=False,
                    help_text="Designates whether the user can log into this admin site.",
                    verbose_name="staff status",
                )),
                ("is_active",   models.BooleanField(
                    default=True,
                    help_text="Designates whether this user should be treated as active.",
                    verbose_name="active",
                )),
                ("date_joined",  models.DateTimeField(default=django.utils.timezone.now, verbose_name="date joined")),
                # SplitFlow-specific fields
                ("id",           models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("display_name", models.CharField(blank=True, max_length=80)),
                ("avatar_color", models.CharField(default="#4f8ef7", max_length=7)),
                ("created_at",   models.DateTimeField(auto_now_add=True)),
                # M2M for groups / permissions (required by AbstractUser)
                ("groups", models.ManyToManyField(
                    blank=True,
                    help_text="The groups this user belongs to.",
                    related_name="user_set",
                    related_query_name="user",
                    to="auth.group",
                    verbose_name="groups",
                )),
                ("user_permissions", models.ManyToManyField(
                    blank=True,
                    help_text="Specific permissions for this user.",
                    related_name="user_set",
                    related_query_name="user",
                    to="auth.permission",
                    verbose_name="user permissions",
                )),
            ],
            options={
                "verbose_name":        "user",
                "verbose_name_plural": "users",
                "abstract":            False,
            },
            managers=[
                ("objects", django.contrib.auth.models.UserManager()),
            ],
        ),

        # ── 2. Group ─────────────────────────────────────────────
        migrations.CreateModel(
            name="Group",
            fields=[
                ("id",         models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("name",       models.CharField(max_length=120)),
                ("icon",       models.CharField(default="💰", max_length=8)),
                ("category",   models.CharField(
                    choices=[
                        ("Travel", "Travel"), ("Home", "Home"), ("Food", "Food"),
                        ("Entertainment", "Entertainment"), ("Work", "Work"), ("Other", "Other"),
                    ],
                    default="Other",
                    max_length=30,
                )),
                ("is_active",  models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("created_by", models.ForeignKey(
                    null=True,
                    on_delete=django.db.models.deletion.SET_NULL,
                    related_name="owned_groups",
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
            options={"ordering": ["-created_at"]},
        ),

        # ── 3. GroupMembership (through-table) ───────────────────
        migrations.CreateModel(
            name="GroupMembership",
            fields=[
                ("id",       models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("joined",   models.DateTimeField(auto_now_add=True)),
                ("is_admin", models.BooleanField(default=False)),
                ("group",    models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to="expenses.group")),
                ("user",     models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to=settings.AUTH_USER_MODEL)),
            ],
        ),
        migrations.AddConstraint(
            model_name="groupmembership",
            constraint=models.UniqueConstraint(fields=["group", "user"], name="unique_group_user"),
        ),

        # Wire the Group.members M2M through GroupMembership
        migrations.AddField(
            model_name="group",
            name="members",
            field=models.ManyToManyField(
                related_name="expense_groups",
                through="expenses.GroupMembership",
                to=settings.AUTH_USER_MODEL,
            ),
        ),

        # ── 4. Expense ───────────────────────────────────────────
        migrations.CreateModel(
            name="Expense",
            fields=[
                ("id",          models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("description", models.CharField(max_length=200)),
                ("amount",      models.DecimalField(decimal_places=2, max_digits=12)),
                ("category",    models.CharField(
                    choices=[
                        ("Food", "Food"), ("Stay", "Stay"), ("Transport", "Transport"),
                        ("Activity", "Activity"), ("Housing", "Housing"),
                        ("Entertainment", "Entertainment"), ("Other", "Other"),
                    ],
                    default="Other",
                    max_length=30,
                )),
                ("split_type",  models.CharField(
                    choices=[("equal", "Equal"), ("exact", "Exact Amounts"), ("percent", "Percentages")],
                    default="equal",
                    max_length=10,
                )),
                ("date",        models.DateField()),
                ("notes",       models.TextField(blank=True)),
                ("created_at",  models.DateTimeField(auto_now_add=True)),
                ("updated_at",  models.DateTimeField(auto_now=True)),
                ("created_by",  models.ForeignKey(
                    null=True,
                    on_delete=django.db.models.deletion.SET_NULL,
                    related_name="created_expenses",
                    to=settings.AUTH_USER_MODEL,
                )),
                ("group",       models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="expenses",
                    to="expenses.group",
                )),
                ("paid_by",     models.ForeignKey(
                    on_delete=django.db.models.deletion.PROTECT,
                    related_name="paid_expenses",
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
            options={"ordering": ["-date", "-created_at"]},
        ),

        # ── 5. ExpenseSplit ──────────────────────────────────────
        migrations.CreateModel(
            name="ExpenseSplit",
            fields=[
                ("id",       models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("amount",   models.DecimalField(decimal_places=2, max_digits=12)),
                ("is_payer", models.BooleanField(default=False)),
                ("expense",  models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="splits",
                    to="expenses.expense",
                )),
                ("user",     models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="expense_splits",
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
        ),
        migrations.AddConstraint(
            model_name="expensesplit",
            constraint=models.UniqueConstraint(fields=["expense", "user"], name="unique_expense_user"),
        ),

        # ── 6. SettleTransaction ─────────────────────────────────
        migrations.CreateModel(
            name="SettleTransaction",
            fields=[
                ("id",         models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("amount",     models.DecimalField(decimal_places=2, max_digits=12)),
                ("status",     models.CharField(
                    choices=[
                        ("pending", "Pending"),
                        ("completed", "Completed"),
                        ("cancelled", "Cancelled"),
                    ],
                    default="pending",
                    max_length=12,
                )),
                ("note",        models.TextField(blank=True)),
                ("created_at",  models.DateTimeField(auto_now_add=True)),
                ("settled_at",  models.DateTimeField(blank=True, null=True)),
                ("group",       models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="settlements",
                    to="expenses.group",
                )),
                ("payee",       models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="settlements_received",
                    to=settings.AUTH_USER_MODEL,
                )),
                ("payer",       models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name="settlements_made",
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
            options={"ordering": ["-created_at"]},
        ),
    ]
