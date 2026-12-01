from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import User


@admin.register(User)
class OmniUserAdmin(UserAdmin):
    list_display = ('username', 'email', 'first_name', 'last_name', 'role', 'hotel', 'is_active')
    list_filter = ('role', 'hotel', 'is_active', 'is_staff')
    fieldsets = UserAdmin.fieldsets + (('OmniHotel', {'fields': ('role', 'hotel')}),)
    add_fieldsets = UserAdmin.add_fieldsets + (('OmniHotel', {'fields': ('role', 'hotel')}),)
