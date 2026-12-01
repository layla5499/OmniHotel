import { useState } from 'react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, EmptyState, PageHeader } from '../components/ui.jsx';
import { GuestFields } from '../components/domain.jsx';

export default function Profile() {
  const data = useData();
  const { user } = useAuth();
  const act = useAction();
  const [f, setF] = useState(() => ({ ...(data.me || {}) }));
  if (!data.me) return <Card><EmptyState title="No guest profile linked" message="Ask the front desk to link your account to a guest profile." /></Card>;
  const dirty = ['firstName', 'lastName', 'email', 'phone', 'country'].some((k) => f[k] !== data.me[k]);
  return (
    <>
      <PageHeader title="My profile" description={`Signed in as ${user.username}. Keep your contact details up to date — fictional data only.`} />
      <Card title="Contact details" subtitle="Used on reservations and invoices.">
        <form className="card-body" noValidate onSubmit={async (e) => { e.preventDefault(); await act.run(() => api.saveGuest(f, data.me.id), { success: 'Profile saved' }); }}>
          <GuestFields f={f} setF={setF} errors={act.errors} self />
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
            <Button variant="ghost" disabled={!dirty} onClick={() => setF({ ...data.me })}>Discard</Button>
            <Button type="submit" variant="primary" disabled={!dirty} loading={act.pending}>Save profile</Button>
          </div>
        </form>
      </Card>
    </>
  );
}
