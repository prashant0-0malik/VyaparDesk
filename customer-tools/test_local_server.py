import unittest
from unittest.mock import Mock

from serve_local import run, validate_local_environment


class LocalServerTests(unittest.TestCase):
    def environment(self):
        return {
            "DJANGO_ENVIRONMENT": "production",
            "DJANGO_DEBUG": "false",
            "DJANGO_ALLOWED_HOSTS": "localhost",
            "FRONTEND_ORIGIN": "https://localhost:8443",
            "DJANGO_SECURE_SSL_REDIRECT": "true",
            "DJANGO_SECURE_PROXY_SSL_HEADER": "HTTP_X_FORWARDED_PROTO,https",
            "DATABASE_URL": (
                "postgresql://test:test@localhost:55432/"
                "vyapardesk_local?sslmode=verify-full&sslrootcert=C%3A%5C%5Ctest%5Croot.crt"
            ),
        }

    def test_only_loopback_server_and_explicit_proxy_trust(self):
        get_app, serve = Mock(), Mock()
        run(self.environment(), get_app, serve)
        get_app.assert_called_once_with()
        self.assertEqual(serve.call_args.kwargs["host"], "127.0.0.1")
        self.assertEqual(serve.call_args.kwargs["port"], 18000)
        self.assertEqual(serve.call_args.kwargs["trusted_proxy"], "127.0.0.1")
        self.assertTrue(serve.call_args.kwargs["clear_untrusted_proxy_headers"])
        self.assertFalse(serve.call_args.kwargs["expose_tracebacks"])

    def test_bad_configuration_never_initializes_application_or_server(self):
        for key, value in (
            ("DJANGO_ENVIRONMENT", "development"), ("DJANGO_DEBUG", "true"),
            ("DJANGO_ALLOWED_HOSTS", "*"), ("FRONTEND_ORIGIN", "http://localhost"),
            ("DJANGO_SECURE_SSL_REDIRECT", "false"),
            ("DJANGO_SETTINGS_MODULE", "config.settings_test"),
        ):
            with self.subTest(key=key):
                env = self.environment()
                env[key] = value
                app, serve = Mock(), Mock()
                with self.assertRaises(ValueError):
                    run(env, app, serve)
                app.assert_not_called()
                serve.assert_not_called()

    def test_database_endpoint_or_privileged_identity_rejected(self):
        for old, new in (
            ("55432", "5432"), ("localhost", "192.168.1.1"),
            ("vyapardesk_app", "postgres"),
            ("/vyapardesk_local?", "/postgres?"),
            ("sslmode=verify-full", "sslmode=disable"),
            ("sslmode=verify-full", "sslmode=verify-full&host=other-host"),
            ("sslmode=verify-full", "sslmode=verify-full&port=5432"),
            ("sslmode=verify-full", "sslmode=verify-full&sslmode=disable"),
            ("55432", "not-a-port"),
        ):
            with self.subTest(new=new):
                env = self.environment()
                env["DATABASE_URL"] = env["DATABASE_URL"].replace(old, new)
                with self.assertRaises(ValueError) as caught:
                    validate_local_environment(env)
                self.assertNotIn("synthetic", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
