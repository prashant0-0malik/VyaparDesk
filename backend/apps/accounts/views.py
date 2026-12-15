import hashlib
import hmac
import json
from json import JSONDecodeError

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth import login as auth_login
from django.contrib.auth import logout as auth_logout
from django.core.cache import cache
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Shop
from .serializers import ShopSettingsSerializer, UserSummarySerializer

LOGIN_FAILURE_LIMIT = 5
LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60


def _login_failure_cache_key(request, username):
    """Keep account and address identifiers out of cache keys and logs."""
    identity = f"{username.strip().casefold()}\0{request.META.get('REMOTE_ADDR', '')}"
    digest = hmac.new(
        settings.SECRET_KEY.encode("utf-8"), identity.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return f"vyapardesk:login-fail:{digest}"


@require_GET
@ensure_csrf_cookie
def csrf_token(request):
    """Set the readable CSRF cookie used by the browser client."""
    get_token(request)
    return JsonResponse({"detail": "CSRF cookie set."})


def csrf_failure(request, reason=""):
    return JsonResponse({"detail": "CSRF verification failed."}, status=403)


@require_POST
@csrf_protect
def login_view(request):
    if request.content_type != "application/json":
        return JsonResponse({"detail": "Send credentials as JSON."}, status=415)
    try:
        data = json.loads(request.body)
    except (JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"detail": "Invalid JSON request."}, status=400)
    if not isinstance(data, dict):
        return JsonResponse({"detail": "Credentials must be a JSON object."}, status=400)

    username = data.get("username")
    password = data.get("password")
    credentials_missing = (
        not isinstance(username, str)
        or not username.strip()
        or not isinstance(password, str)
        or not password
    )
    if credentials_missing:
        return JsonResponse({"detail": "Username and password are required."}, status=400)

    failure_key = _login_failure_cache_key(request, username)
    if cache.get(failure_key, 0) >= LOGIN_FAILURE_LIMIT:
        return JsonResponse(
            {"detail": "Too many login attempts. Try again later."},
            status=429,
            headers={"Retry-After": str(LOGIN_FAILURE_WINDOW_SECONDS)},
        )

    user = authenticate(request, username=username.strip(), password=password)
    if user is None:
        added = cache.add(failure_key, 1, timeout=LOGIN_FAILURE_WINDOW_SECONDS)
        if not added:
            try:
                cache.incr(failure_key)
            except ValueError:
                # A concurrent expiry/eviction can remove the key after add.
                cache.add(failure_key, 1, timeout=LOGIN_FAILURE_WINDOW_SECONDS)
        return JsonResponse({"detail": "Invalid username or password."}, status=401)

    cache.delete(failure_key)
    auth_login(request, user)
    return JsonResponse({"user": UserSummarySerializer(user).data})


class CurrentUserView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(UserSummarySerializer(request.user).data)


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        auth_logout(request)
        return Response(status=204)


class ShopSettingsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        shop = Shop.objects.filter(owner=request.user).first()
        return Response({
            "configured": shop is not None,
            "shop": ShopSettingsSerializer(shop).data if shop else None,
        })

    def put(self, request):
        shop = Shop.objects.filter(owner=request.user).first()
        serializer = ShopSettingsSerializer(instance=shop, data=request.data)
        serializer.is_valid(raise_exception=True)
        saved_shop = serializer.save(owner=request.user)
        return Response({
            "configured": True,
            "shop": ShopSettingsSerializer(saved_shop).data,
        })
