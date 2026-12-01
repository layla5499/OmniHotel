import { useState } from 'react';
import { UserPlus, Pencil, UserCog } from 'lucide-react';
import { api } from '../services/api.js';
import { useData } from '../context/DataContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAction } from '../hooks/useAction.js';
import { Button, Card, Checkbox, DataTable, EmptyState, FormAlert, Input, Modal, PageHeader, Select, StatusBadge } from '../components/ui.jsx';
import { ROLES } from '../services/permissions.js';

export default function UsersPage() {
  const data = useData();
  const { user } = useAuth();
  const [edit, setEdit] = useState(null);
  return (
    <>
      <PageHeader title="Users & roles" description="Staff accounts and role assignments for this hotel. Roles drive what each person can see and do, enforced by the server." actions={<Button variant="primary" icon={UserPlus} onClick={() => setEdit('new')}>Add staff user</Button>} />
      <Card>
        <DataTable
          rows={data.users}
          searchKeys={['name', 'username', 'email']}
          searchPlaceholder="Search people…"
          filters={[
            { key: 'role', label: 'Role', options: Object.entries(ROLES).map(([value, label]) => ({ value, label })) },
            { key: 'active', label: 'Status', options: [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Deactivated' }] },
          ]}
          empty={<EmptyState icon={UserCog} title="No users" />}
          columns={[
            { key: 'name', label: 'Name', sortable: true, render: (u) => <><div className="cell-main">{u.name}{u.id === user.id && <span className="subtle"> (you)</span>}</div><div className="cell-sub">{u.email}</div></> },
            { key: 'username', label: 'Username', render: (u) => <span className="mono">{u.username}</span> },
            { key: 'role', label: 'Role', sortable: true, render: (u) => <StatusBadge status={u.role} label={ROLES[u.role]} /> },
            { key: 'tasks', label: 'Open tasks', render: (u) => (u.role === 'housekeeper' ? data.housekeepingTasks.filter((t) => t.assignedTo === u.id && t.status !== 'completed').length : '—') },
            { key: 'active', label: 'Status', render: (u) => <StatusBadge status={u.active ? 'active' : 'inactive'} label={u.active ? 'Active' : 'Deactivated'} /> },
            { key: 'a', label: '', align: 'right', render: (u) => <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${u.name}`} onClick={() => setEdit(u)} /> },
          ]}
        />
      </Card>
      {edit && <UserForm u={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function UserForm({ u, onClose }) {
  const act = useAction();
  const [f, setF] = useState(() => (u ? { ...u } : { name: '', username: '', email: '', role: 'receptionist', active: true, password: '' }));
  const roles = Object.entries(ROLES).filter(([k]) => (u?.role === 'guest' ? k === 'guest' : k !== 'guest'));
  const submit = async () => {
    const r = await act.run(() => api.saveUser(f, u?.id || null), { success: u ? 'User updated' : 'User created', successMsg: u ? undefined : 'Share the initial password with the user privately.' });
    if (r.ok) onClose();
  };
  return (
    <Modal open title={u ? `Edit ${u.name}` : 'Add staff user'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" loading={act.pending} onClick={submit}>Save</Button></>}>
      <div className="form-grid">
        <div className="span-2"><FormAlert>{act.formError && !Object.keys(act.errors).length ? act.formError : ''}</FormAlert></div>
        <Input label="Full name" required value={f.name} error={act.errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="Username" required value={f.username} error={act.errors.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} />
        <Input label="Email" type="email" required value={f.email} error={act.errors.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Select label="Role" required value={f.role} error={act.errors.role} options={roles.map(([value, label]) => ({ value, label }))} onChange={(e) => setF({ ...f, role: e.target.value })} />
        {u && <Checkbox label="Account active" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
        <Input label={u ? 'New password (optional)' : 'Initial password'} type="password" autoComplete="new-password" required={!u} value={f.password || ''} error={act.errors.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <p className="subtle span-2" style={{ fontSize: 12 }}>Passwords are hashed on the server and must be at least 8 characters, not common and not entirely numeric.{u ? ' Leave blank to keep the current password.' : ''}</p>
      </div>
    </Modal>
  );
}
