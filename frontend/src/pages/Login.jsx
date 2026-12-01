import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { LogIn, ShieldCheck, CalendarCheck2, SprayCan, BarChart3 } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Button, Checkbox, FormAlert, Input, Logo } from '../components/ui.jsx';
import { homePathFor, ROLES } from '../services/permissions.js';
import { DEMO_PASSWORD } from '../services/constants.js';

const DEMO = [
  { username: 'amina.guest', role: 'guest', name: 'Amina Wanjiru' },
  { username: 'brian.front', role: 'receptionist', name: 'Brian Otieno' },
  { username: 'grace.hk', role: 'housekeeper', name: 'Grace Mutua' },
  { username: 'diana.manager', role: 'manager', name: 'Diana Achieng' },
];

export default function Login() {
  const { user, login, notice, clearNotice } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const [form, setForm] = useState({ username: '', password: '', remember: false });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);

  if (user) return <Navigate to={homePathFor(user)} replace />;

  async function submit(e, override) {
    e?.preventDefault();
    const creds = override || form;
    setPending(true);
    setErrors({});
    setFormError('');
    clearNotice();
    try {
      const u = await login(creds.username, creds.password, creds.remember);
      toast.success(`Welcome, ${u.name.split(' ')[0]}`, `Signed in as ${ROLES[u.role]}.`);
      const from = loc.state?.from;
      nav(from && from !== '/login' ? from : homePathFor(u), { replace: true });
    } catch (err) {
      setErrors(err.fields || {});
      setFormError(err.detail || 'Sign-in failed.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="login">
      <section className="login-hero">
        <div className="row" style={{ gap: 14 }}>
          <Logo height={46} />
        </div>
        <div className="stack" style={{ gap: 22 }}>
          <span className="pill">OmniHotel · Hotel Management System</span>
          <span className="eyebrow hide-sm">Reservations • Front desk • Housekeeping • Billing</span>
          <h1>
            Run every stay,
            <br />
            <span className="accent">from booking to clean room.</span>
          </h1>
          <ul className="hide-sm">
            <li><CalendarCheck2 size={18} /> Real-time availability with double-booking protection</li>
            <li><ShieldCheck size={18} /> Role-based access for guests, front desk, housekeeping and managers</li>
            <li><SprayCan size={18} /> Check-out automatically queues room cleaning</li>
            <li><BarChart3 size={18} /> Occupancy and revenue dashboards from live records</li>
          </ul>
        </div>
        <p className="subtle hide-sm" style={{ fontSize: 12 }}>
          OmniHotel is powered by OmniTeckno. Assessment prototype — all data is fictional and all payments are simulated.
        </p>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <div>
            <h2 style={{ fontSize: 'var(--fs-2xl)', fontWeight: 800 }}>Sign in</h2>
            <p className="muted" style={{ marginTop: 6 }}>Use your OmniHotel account to continue.</p>
          </div>
          <form className="stack" style={{ gap: 14 }} onSubmit={submit} noValidate>
            <FormAlert>{formError && !Object.keys(errors).length ? formError : notice}</FormAlert>
            <Input label="Username" autoComplete="username" value={form.username} error={errors.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
            <Input label="Password" type="password" autoComplete="current-password" value={form.password} error={errors.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            <Checkbox label="Keep me signed in on this device" checked={form.remember} onChange={(e) => setForm({ ...form, remember: e.target.checked })} />
            <Button type="submit" variant="primary" icon={LogIn} loading={pending} block>
              Sign in
            </Button>
          </form>

          <div className="stack" style={{ gap: 10 }}>
            <div className="spread">
              <span className="eyebrow">Fictional test accounts</span>
              <span className="subtle mono" style={{ fontSize: 12 }}>password: {DEMO_PASSWORD}</span>
            </div>
            <div className="demo-accounts">
              {DEMO.map((d) => (
                <button key={d.username} type="button" onClick={() => submit(null, { username: d.username, password: DEMO_PASSWORD, remember: false })} disabled={pending}>
                  <strong>{ROLES[d.role]}</strong>
                  <span>{d.name} · {d.username}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
