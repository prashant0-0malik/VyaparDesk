from django.urls import path

from .views import CurrentUserView, LogoutView, ShopSettingsView, csrf_token, login_view

urlpatterns = [
    path("auth/csrf/", csrf_token, name="csrf-token"),
    path("auth/login/", login_view, name="login"),
    path("auth/logout/", LogoutView.as_view(), name="logout"),
    path("auth/me/", CurrentUserView.as_view(), name="current-user"),
    path("shop/settings/", ShopSettingsView.as_view(), name="shop-settings"),
]
