import BookingFlow from '../components/BookingFlow.jsx';
import { PageHeader } from '../components/ui.jsx';
import { useData } from '../context/DataContext.jsx';

export default function GuestBook() {
  const data = useData();
  return (
    <>
      <PageHeader eyebrow={data.hotel.name} title="Book your stay" description="Choose your dates, compare rates and confirm instantly. Your reservation appears under My reservations." />
      <BookingFlow mode="guest" />
    </>
  );
}
