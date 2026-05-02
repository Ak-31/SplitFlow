from django.apps import AppConfig


class ExpensesConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name               = "apps.expenses"
    verbose_name       = "Expenses"

    def ready(self):
        # Import signal handlers here if added later
        pass
