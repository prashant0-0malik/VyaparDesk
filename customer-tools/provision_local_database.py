"""Create only the new application's PostgreSQL role/database and grants."""

import os
import sys

import psycopg
from psycopg import sql

BOOTSTRAP_DSN = os.environ.get("VD_BOOTSTRAP_DSN", "")
DATABASE_ADMIN_DSN = os.environ.get("VD_DATABASE_ADMIN_DSN", "")
MIGRATOR_PASSWORD = os.environ.get("VD_MIGRATOR_PASSWORD", "")
APP_PASSWORD = os.environ.get("VD_APP_PASSWORD", "")
MIGRATOR_ROLE = "vyapardesk_migrator"
APP_ROLE = "vyapardesk_app"
DATABASE = "vyapardesk_local"


def provision():
    if not all((BOOTSTRAP_DSN, MIGRATOR_PASSWORD, APP_PASSWORD)):
        raise RuntimeError("Required setup values were not provided")
    with psycopg.connect(BOOTSTRAP_DSN, autocommit=True, connect_timeout=5) as conn:
        conn.execute(
            sql.SQL("CREATE ROLE {} LOGIN PASSWORD %s").format(sql.Identifier(MIGRATOR_ROLE)),
            (MIGRATOR_PASSWORD,),
        )
        conn.execute(
            sql.SQL("CREATE ROLE {} LOGIN PASSWORD %s").format(sql.Identifier(APP_ROLE)),
            (APP_PASSWORD,),
        )
        conn.execute(
            sql.SQL("CREATE DATABASE {} OWNER {} ENCODING 'UTF8'").format(
                sql.Identifier(DATABASE), sql.Identifier(MIGRATOR_ROLE)
            )
        )
        conn.execute(
            sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
                sql.Identifier(DATABASE), sql.Identifier(APP_ROLE)
            )
        )
    print("Created the dedicated VyaparDesk database and roles.")


def grant_runtime_access():
    if not DATABASE_ADMIN_DSN:
        raise RuntimeError("Required setup values were not provided")
    with psycopg.connect(DATABASE_ADMIN_DSN, autocommit=True, connect_timeout=5) as conn:
        conn.execute(sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(sql.Identifier(APP_ROLE)))
        conn.execute(
            sql.SQL(
                "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {}"
            ).format(sql.Identifier(APP_ROLE))
        )
        conn.execute(
            sql.SQL("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {}").format(
                sql.Identifier(APP_ROLE)
            )
        )
        conn.execute(
            sql.SQL(
                "ALTER DEFAULT PRIVILEGES FOR ROLE {} IN SCHEMA public "
                "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {}"
            ).format(sql.Identifier(MIGRATOR_ROLE), sql.Identifier(APP_ROLE))
        )
        conn.execute(
            sql.SQL(
                "ALTER DEFAULT PRIVILEGES FOR ROLE {} IN SCHEMA public "
                "GRANT USAGE, SELECT ON SEQUENCES TO {}"
            ).format(sql.Identifier(MIGRATOR_ROLE), sql.Identifier(APP_ROLE))
        )
    print("Granted the runtime role only application data access.")


def disable_bootstrap_login():
    if not DATABASE_ADMIN_DSN:
        raise RuntimeError("Required setup values were not provided")
    with psycopg.connect(DATABASE_ADMIN_DSN, autocommit=True, connect_timeout=5) as conn:
        conn.execute("ALTER ROLE vyapardesk_setup NOLOGIN PASSWORD NULL")
    print("Disabled the temporary database bootstrap login.")


def create_local_owner():
    backend = os.environ.get("VD_BACKEND_ROOT", "")
    username = os.environ.get("VD_OWNER_USERNAME", "")
    email = os.environ.get("VD_OWNER_EMAIL", "")
    password = os.environ.get("VD_OWNER_PASSWORD", "")
    if not (backend and username and password):
        raise RuntimeError("Required owner setup values were not provided")
    sys.path.insert(0, backend)
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django

    django.setup()
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError

    from apps.accounts.models import User

    user = User(username=username, email=email)
    try:
        validate_password(password, user=user)
        user.full_clean(exclude=("password",))
    except ValidationError as exc:
        raise RuntimeError("Local owner account details did not validate") from exc
    if User.objects.filter(username=username).exists():
        raise RuntimeError("Local owner account name is already in use")
    User.objects.create_user(username=username, email=email, password=password)
    print("Created the local shop-owner account.")


def validate_local_owner_password():
    backend = os.environ.get("VD_BACKEND_ROOT", "")
    username = os.environ.get("VD_OWNER_USERNAME", "")
    email = os.environ.get("VD_OWNER_EMAIL", "")
    password = os.environ.get("VD_OWNER_PASSWORD", "")
    if not (backend and username and password):
        raise RuntimeError("Required owner setup values were not provided")
    sys.path.insert(0, backend)
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django

    django.setup()
    from django.contrib.auth.password_validation import validate_password
    from django.core.exceptions import ValidationError

    from apps.accounts.models import User

    if not username or len(username) > User._meta.get_field("username").max_length:
        print("Account name is required and must fit the supported length.")
        return False
    if len(password) < 12:
        print("Choose a password with at least 12 characters.")
        return False
    if User.objects.filter(username=username).exists():
        print("That account name is already in use.")
        return False
    try:
        User(username=username, email=email).full_clean(exclude=("password",))
        validate_password(password, user=User(username=username, email=email))
    except ValidationError:
        print("Account details or password do not meet security requirements.")
        return False
    print("Password meets the account security requirements.")
    return True


if __name__ == "__main__":
    actions = {
        "create": provision,
        "grant": grant_runtime_access,
        "disable-bootstrap": disable_bootstrap_login,
        "owner": create_local_owner,
        "validate-owner": validate_local_owner_password,
    }
    if len(sys.argv) != 2 or sys.argv[1] not in actions:
        raise SystemExit("Local database setup mode is invalid.")
    try:
        result = actions[sys.argv[1]]()
        if result is False:
            raise SystemExit(2)
    except Exception:
        raise SystemExit("Local PostgreSQL setup failed; review the protected setup log.")
