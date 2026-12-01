import {
  LayoutDashboard, CalendarRange, CalendarSearch, ConciergeBell, Users, BedDouble, Tags, SprayCan, Wrench, Receipt, ReceiptText, BarChart3, UserCog, Settings, Luggage, UserRound, Hotel,
} from 'lucide-react';
import Dashboard from '../pages/Dashboard.jsx';
import BookingEngine from '../pages/BookingEngine.jsx';
import CalendarPage from '../pages/Calendar.jsx';
import FrontDesk from '../pages/FrontDesk.jsx';
import Guests from '../pages/Guests.jsx';
import Rooms from '../pages/Rooms.jsx';
import RoomTypes from '../pages/RoomTypes.jsx';
import Housekeeping from '../pages/Housekeeping.jsx';
import Maintenance from '../pages/Maintenance.jsx';
import Charges from '../pages/Charges.jsx';
import Billing from '../pages/Billing.jsx';
import Reports from '../pages/Reports.jsx';
import UsersPage from '../pages/Users.jsx';
import SettingsPage from '../pages/Settings.jsx';
import GuestBook from '../pages/GuestBook.jsx';
import MyStays from '../pages/MyStays.jsx';
import Profile from '../pages/Profile.jsx';

/**
 * Route table. `perms` = any-of permissions required (UI guard only in Phase 2;
 * the API enforces the same rules server-side from Phase 3).
 */
export const ROUTES = [
  { path: '/book', title: 'Book a stay', group: 'Guest', icon: Hotel, perms: ['reservation.create_own'], element: <GuestBook /> },
  { path: '/my-stays', title: 'My reservations', group: 'Guest', icon: Luggage, perms: ['invoice.view_own'], element: <MyStays /> },
  { path: '/profile', title: 'My profile', group: 'Guest', icon: UserRound, perms: ['profile.edit_own'], element: <Profile /> },

  { path: '/dashboard', title: 'Dashboard', group: 'Overview', icon: LayoutDashboard, perms: ['dashboard.view'], element: <Dashboard /> },
  { path: '/booking', title: 'Booking engine', group: 'Reservations', icon: CalendarSearch, perms: ['reservation.create'], element: <BookingEngine /> },
  { path: '/calendar', title: 'Reservation calendar', group: 'Reservations', icon: CalendarRange, perms: ['reservation.view'], element: <CalendarPage /> },
  { path: '/guests', title: 'Guest profiles', group: 'Reservations', icon: Users, perms: ['guest.view'], element: <Guests /> },

  { path: '/front-desk', title: 'Front desk', group: 'Operations', icon: ConciergeBell, perms: ['frontdesk.operate'], element: <FrontDesk /> },
  { path: '/housekeeping', title: 'Housekeeping', group: 'Operations', icon: SprayCan, perms: ['housekeeping.view'], element: <Housekeeping /> },
  { path: '/maintenance', title: 'Maintenance', group: 'Operations', icon: Wrench, perms: ['maintenance.view'], element: <Maintenance /> },
  { path: '/rooms', title: 'Rooms', group: 'Operations', icon: BedDouble, perms: ['room.view'], element: <Rooms /> },

  { path: '/charges', title: 'Service charges', group: 'Finance', icon: ReceiptText, perms: ['charge.view'], element: <Charges /> },
  { path: '/billing', title: 'Billing & invoices', group: 'Finance', icon: Receipt, perms: ['invoice.view'], element: <Billing /> },
  { path: '/reports', title: 'Occupancy & revenue', group: 'Finance', icon: BarChart3, perms: ['reports.view'], element: <Reports /> },

  { path: '/room-types', title: 'Room types & rates', group: 'Administration', icon: Tags, perms: ['roomtype.view'], element: <RoomTypes /> },
  { path: '/users', title: 'Users & roles', group: 'Administration', icon: UserCog, perms: ['users.manage'], element: <UsersPage /> },
  { path: '/settings', title: 'Settings', group: 'Administration', icon: Settings, perms: ['settings.manage'], element: <SettingsPage /> },
];
