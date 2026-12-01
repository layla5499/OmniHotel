from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register('cancellation-policies', views.CancellationPolicyViewSet, basename='cancellation-policy')  # F11
router.register('room-types', views.RoomTypeViewSet, basename='room-type')                               # F01
router.register('rate-plans', views.RatePlanViewSet, basename='rate-plan')                               # F01
router.register('rooms', views.RoomViewSet, basename='room')                                             # F02
router.register('guests', views.GuestViewSet, basename='guest')                                          # F05
router.register('reservations', views.ReservationViewSet, basename='reservation')                        # F04 F06 F11
router.register('stays', views.StayViewSet, basename='stay')                                             # F06
router.register('charges', views.ChargeViewSet, basename='charge')                                       # F09
router.register('invoices', views.InvoiceViewSet, basename='invoice')                                    # F10
router.register('payments', views.PaymentViewSet, basename='payment')                                    # F10
router.register('housekeeping-tasks', views.HousekeepingTaskViewSet, basename='housekeeping-task')       # F07
router.register('maintenance-blocks', views.MaintenanceBlockViewSet, basename='maintenance-block')       # F08
router.register('users', views.UserViewSet, basename='user')
router.register('audit-logs', views.AuditLogViewSet, basename='audit-log')

urlpatterns = [
    path('health/', views.HealthView.as_view(), name='health'),
    path('auth/login/', views.LoginView.as_view(), name='login'),
    path('auth/refresh/', views.RefreshView.as_view(), name='token-refresh'),
    path('auth/logout/', views.LogoutView.as_view(), name='logout'),
    path('auth/register/', views.RegisterView.as_view(), name='register'),
    path('me/', views.MeView.as_view(), name='me'),
    path('hotel/', views.HotelView.as_view(), name='hotel'),
    path('availability/', views.AvailabilityView.as_view(), name='availability'),            # F03
    path('quotes/', views.QuoteView.as_view(), name='quote'),                               # F03
    path('calendar/', views.CalendarView.as_view(), name='calendar'),                       # F04
    path('reports/summary/', views.ReportView.as_view(), name='report-summary'),            # F12
    path('reports/dashboard/', views.DashboardView.as_view(), name='report-dashboard'),     # F12
    path('', include(router.urls)),
]
