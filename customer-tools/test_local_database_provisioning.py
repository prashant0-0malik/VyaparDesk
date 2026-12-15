import unittest
from unittest.mock import patch

import provision_local_database as local_database


class LocalDatabaseProvisioningTests(unittest.TestCase):
    def test_create_uses_bootstrap_connection_to_admin_database(self):
        with (
            patch.object(local_database, "BOOTSTRAP_DSN", "bootstrap-dsn"),
            patch.object(local_database, "MIGRATOR_PASSWORD", "synthetic-migrator"),
            patch.object(local_database, "APP_PASSWORD", "synthetic-app"),
            patch.object(local_database.psycopg, "connect") as connect,
        ):
            local_database.provision()
        connect.assert_called_once_with("bootstrap-dsn", autocommit=True, connect_timeout=5)

    def test_runtime_grants_target_the_application_database_connection(self):
        with (
            patch.object(local_database, "DATABASE_ADMIN_DSN", "bootstrap-app-db-dsn"),
            patch.object(local_database.psycopg, "connect") as connect,
        ):
            connection = connect.return_value.__enter__.return_value
            local_database.grant_runtime_access()
        connect.assert_called_once_with(
            "bootstrap-app-db-dsn", autocommit=True, connect_timeout=5
        )
        self.assertEqual(connection.execute.call_count, 5)

    def test_bootstrap_login_is_disabled_using_target_database_connection(self):
        with (
            patch.object(local_database, "DATABASE_ADMIN_DSN", "bootstrap-app-db-dsn"),
            patch.object(local_database.psycopg, "connect") as connect,
        ):
            local_database.disable_bootstrap_login()
        connect.assert_called_once_with(
            "bootstrap-app-db-dsn", autocommit=True, connect_timeout=5
        )
        connect.return_value.__enter__.return_value.execute.assert_called_once_with(
            "ALTER ROLE vyapardesk_setup NOLOGIN PASSWORD NULL"
        )


if __name__ == "__main__":
    unittest.main()
