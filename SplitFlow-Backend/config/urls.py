"""
config/urls.py — SplitFlow Root URL Configuration
"""
from django.contrib import admin
from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static

urlpatterns = [
    path("admin/",    admin.site.urls),
    path("api/",      include("apps.expenses.urls")),
]

# Serve media files in development
if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)

# Admin branding
admin.site.site_header = "SplitFlow Admin"
admin.site.site_title  = "SplitFlow"
admin.site.index_title = "Expense Management"
