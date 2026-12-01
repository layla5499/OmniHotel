from django.contrib import admin

from . import models

for m in (models.Hotel, models.CancellationPolicy, models.RoomType, models.RatePlan, models.Room, models.Guest, models.Reservation,
          models.Stay, models.Charge, models.Invoice, models.Payment, models.HousekeepingTask, models.MaintenanceBlock):
    admin.site.register(m)


@admin.register(models.AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ('created_at', 'hotel', 'user', 'action', 'detail')
    list_filter = ('hotel', 'action')
    readonly_fields = [f.name for f in models.AuditLog._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False
