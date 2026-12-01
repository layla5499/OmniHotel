import BookingFlow from '../components/BookingFlow.jsx';
import { PageHeader } from '../components/ui.jsx';

export default function BookingEngine() {
  return (
    <>
      <PageHeader eyebrow="F03 · Availability search" title="Booking engine" description="Search availability, quote rate plans and create reservations for phone, walk-in and corporate guests. Availability is re-checked when you confirm." />
      <BookingFlow mode="staff" />
    </>
  );
}
