from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from uuid import uuid4

import pytest
from django.conf import settings
from django.core.management import call_command
from django.db import close_old_connections, connection, connections
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.accounts.models import Shop, User
from apps.billing.models import Invoice, InvoicePayment
from apps.billing.payments import record_payment
from apps.billing.serializers import InvoiceWriteSerializer
from apps.billing.services import create_draft, finalize_invoice

pytestmark = [
    pytest.mark.postgres_integration,
    pytest.mark.skipif(
        connection.vendor != "postgresql",
        reason="PostgreSQL row locks are required for this integration test.",
    ),
]


@pytest.fixture
def isolated_postgres_schema(django_db_blocker):
    """Run migrations in a disposable schema inside the configured PostgreSQL database."""
    if connection.vendor != "postgresql":
        pytest.skip("PostgreSQL is required.")
    schema = f"vyapar_test_{uuid4().hex}"
    database_options = settings.DATABASES["default"].setdefault("OPTIONS", {})
    wrapper_options = connection.settings_dict.setdefault("OPTIONS", {})
    original_setting = database_options.get("options")
    original_wrapper = wrapper_options.get("options")
    with django_db_blocker.unblock():
        with connection.cursor() as cursor:
            cursor.execute(f'CREATE SCHEMA "{schema}"')
        search_path = f"-c search_path={schema}"
        database_options["options"] = search_path
        wrapper_options["options"] = search_path
        connection.close()
        try:
            connection.ensure_connection()
            with connection.cursor() as cursor:
                cursor.execute(f'SET search_path TO "{schema}"')
                cursor.execute("SELECT current_schema()")
                assert cursor.fetchone()[0] == schema
            call_command("migrate", verbosity=0, interactive=False)
            with connection.cursor() as cursor:
                cursor.execute("SELECT current_schema()")
                assert cursor.fetchone()[0] == schema
            yield schema
        finally:
            close_old_connections()
            connection.close()
            database_options["options"] = original_setting
            wrapper_options["options"] = original_wrapper
            with connection.cursor() as cursor:
                cursor.execute("SET search_path TO public")
                cursor.execute(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE')
            connection.close()

VALID_GSTIN = "27AAPFU0939F1ZV"


def test_parallel_finalization_allocates_distinct_numbers_and_replays_same_key(
    isolated_postgres_schema,
):
    schema = isolated_postgres_schema
    owner = User.objects.create_user(username="parallel-owner", password="test-password")
    shop = Shop.objects.create(
        owner=owner,
        shop_name="Parallel Test Shop",
        is_gst_registered=True,
        gstin=VALID_GSTIN,
    )
    source = {
        "invoice_date": timezone.localdate().isoformat(),
        "place_of_supply": "27",
        "pricing_mode": "tax_exclusive",
        "customer_name": "Concurrent customer",
        "lines": [{
            "description": "Manual item",
            "quantity": "1.000",
            "unit_price": "10.00",
            "discount_type": "none",
            "discount_value": "0.00",
            "tax_category": "taxable",
            "tax_rate": "18.00",
        }],
    }
    serializer = InvoiceWriteSerializer(data=source, context={"shop": shop})
    assert serializer.is_valid(), serializer.errors
    first = create_draft(shop, owner, serializer.validated_data)
    second = create_draft(shop, owner, serializer.validated_data)
    barrier = Barrier(2)

    def run_finalize(invoice_id, key):
        close_old_connections()
        try:
            db = connections["default"]
            db.ensure_connection()
            with db.cursor() as cursor:
                cursor.execute(f'SET search_path TO "{schema}"')
            local_user = User.objects.get(pk=owner.pk)
            barrier.wait(timeout=10)
            return finalize_invoice(shop.pk, local_user, invoice_id, key)
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        one = pool.submit(run_finalize, first.public_id, "parallel-key-one")
        two = pool.submit(run_finalize, second.public_id, "parallel-key-two")
        result_one = one.result(timeout=30)
        result_two = two.result(timeout=30)

    numbers = {result_one[0]["invoice_number"], result_two[0]["invoice_number"]}
    assert len(numbers) == 2
    sequences = {
        Invoice.objects.get(pk=first.pk).sequence_number,
        Invoice.objects.get(pk=second.pk).sequence_number,
    }
    assert sequences == {1, 2}

    third = create_draft(shop, owner, serializer.validated_data)
    barrier = Barrier(2)
    with ThreadPoolExecutor(max_workers=2) as pool:
        duplicate_one = pool.submit(run_finalize, third.public_id, "parallel-same-key")
        duplicate_two = pool.submit(run_finalize, third.public_id, "parallel-same-key")
        duplicate_result_one = duplicate_one.result(timeout=30)
        duplicate_result_two = duplicate_two.result(timeout=30)

    assert duplicate_result_one[0] == duplicate_result_two[0]
    assert {duplicate_result_one[1], duplicate_result_two[1]} == {False, True}
    assert Invoice.objects.get(pk=third.pk).sequence_number == 3

    replay, was_replay = finalize_invoice(shop.pk, owner, first.public_id, "parallel-key-one")
    assert was_replay is True
    assert replay["invoice_number"] == Invoice.objects.get(pk=first.pk).invoice_number


def test_parallel_payment_attempts_cannot_overpay_the_outstanding_balance(
    isolated_postgres_schema,
):
    schema = isolated_postgres_schema
    owner = User.objects.create_user(username="parallel-payment-owner", password="test-password")
    shop = Shop.objects.create(
        owner=owner,
        shop_name="Parallel Payment Shop",
        is_gst_registered=True,
        gstin=VALID_GSTIN,
    )
    source = {
        "invoice_date": timezone.localdate().isoformat(),
        "place_of_supply": "27",
        "pricing_mode": "tax_exclusive",
        "customer_name": "Concurrent customer",
        "lines": [
            {
                "description": "Manual item",
                "quantity": "1.000",
                "unit_price": "100.00",
                "discount_type": "none",
                "discount_value": "0.00",
                "tax_category": "taxable",
                "tax_rate": "18.00",
            }
        ],
    }
    serializer = InvoiceWriteSerializer(data=source, context={"shop": shop})
    assert serializer.is_valid(), serializer.errors
    draft = create_draft(shop, owner, serializer.validated_data)
    finalized, _ = finalize_invoice(shop.pk, owner, draft.public_id, "parallel-payment-finalize")
    invoice_id = finalized["id"]
    barrier = Barrier(2)

    def attempt_payment():
        close_old_connections()
        try:
            db = connections["default"]
            db.ensure_connection()
            with db.cursor() as cursor:
                cursor.execute(f'SET search_path TO "{schema}"')
            local_user = User.objects.get(pk=owner.pk)
            barrier.wait(timeout=10)
            try:
                return record_payment(
                    shop_id=shop.pk,
                    invoice_public_id=invoice_id,
                    actor=local_user,
                    amount=Decimal("70.00"),
                    method="cash",
                )
            except ValidationError as exc:
                return exc
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        one = pool.submit(attempt_payment)
        two = pool.submit(attempt_payment)
        outcomes = [one.result(timeout=30), two.result(timeout=30)]

    assert sum(isinstance(result, ValidationError) for result in outcomes) == 1
    assert InvoicePayment.objects.filter(invoice__public_id=invoice_id).count() == 1
    successful = next(result for result in outcomes if isinstance(result, dict))
    assert successful["paid_total"] == "70.00"
    assert successful["balance_due"] == "48.00"
