from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Application user. Every non-superuser belongs to exactly one hotel (the tenant)."""

    class Role(models.TextChoices):
        GUEST = 'guest', 'Guest'
        RECEPTIONIST = 'receptionist', 'Receptionist'
        HOUSEKEEPER = 'housekeeper', 'Housekeeper'
        MANAGER = 'manager', 'Manager'

    role = models.CharField(max_length=20, choices=Role.choices, default=Role.GUEST, db_index=True)
    hotel = models.ForeignKey('hotel.Hotel', on_delete=models.PROTECT, null=True, blank=True, related_name='users')
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['username']
        indexes = [models.Index(fields=['hotel', 'role'])]

    @property
    def full_name(self):
        return self.get_full_name() or self.username

    def __str__(self):
        return f'{self.username} ({self.role})'
