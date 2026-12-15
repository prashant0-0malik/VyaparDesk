from django.urls import path

from .views import (
    CatalogueCollectionView,
    CatalogueItemDetailView,
    CustomerActivationView,
    CustomerCollectionView,
    CustomerDetailView,
    DashboardSummaryView,
    InvoiceCancelView,
    InvoiceCollectionView,
    InvoiceCsvExportView,
    InvoiceDetailView,
    InvoiceFinalizeView,
    InvoicePaymentsView,
    InvoicePreviewView,
    NumberingSettingsView,
    PaymentReversalView,
)

urlpatterns = [
    path("customers/", CustomerCollectionView.as_view(), name="customer-list-create"),
    path("customers/<uuid:customer_id>/", CustomerDetailView.as_view(), name="customer-detail"),
    path(
        "customers/<uuid:customer_id>/activate/",
        CustomerActivationView.as_view(),
        {"action": "activate"},
        name="customer-activate",
    ),
    path(
        "customers/<uuid:customer_id>/deactivate/",
        CustomerActivationView.as_view(),
        {"action": "deactivate"},
        name="customer-deactivate",
    ),
    path("items/", CatalogueCollectionView.as_view(), name="catalogue-list-create"),
    path("items/<uuid:item_id>/", CatalogueItemDetailView.as_view(), name="catalogue-detail"),
    path("invoices/preview/", InvoicePreviewView.as_view(), name="invoice-preview"),
    path("invoices/export.csv", InvoiceCsvExportView.as_view(), name="invoice-export"),
    path("dashboard/summary/", DashboardSummaryView.as_view(), name="dashboard-summary"),
    path("invoices/", InvoiceCollectionView.as_view(), name="invoice-list-create"),
    path(
        "invoices/<uuid:invoice_id>/payments/",
        InvoicePaymentsView.as_view(),
        name="invoice-payments",
    ),
    path("invoices/<uuid:invoice_id>/", InvoiceDetailView.as_view(), name="invoice-detail"),
    path(
        "invoices/<uuid:invoice_id>/finalize/",
        InvoiceFinalizeView.as_view(),
        name="invoice-finalize",
    ),
    path("invoices/<uuid:invoice_id>/cancel/", InvoiceCancelView.as_view(), name="invoice-cancel"),
    path(
        "payments/<uuid:payment_id>/reverse/",
        PaymentReversalView.as_view(),
        name="payment-reverse",
    ),
    path("invoice-settings/numbering/", NumberingSettingsView.as_view(), name="invoice-numbering"),
]
