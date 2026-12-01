import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LogOut, Menu, FlaskConical } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useData } from '../context/DataContext.jsx';
import { ROUTES } from '../routes/routes.jsx';
import { canAny, ROLES } from '../services/permissions.js';
import { Button, Logo } from '../components/ui.jsx';
import { initials } from '../services/format.js';

export default function AppLayout() {
  const { user, logout } = useAuth();
  const data = useData();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => setOpen(false), [loc.pathname]);

  const visible = ROUTES.filter((r) => canAny(user, r.perms));
  const groups = [...new Set(visible.map((r) => r.group))];
  const current = ROUTES.find((r) => loc.pathname === r.path || loc.pathname.startsWith(`${r.path}/`));
  useEffect(() => {
    document.title = `${current ? current.title : 'OmniHotel'} · OmniHotel`;
  }, [current]);

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <div className="sidebar-head">
          <Logo height={34} />
          <div className="product">
            OmniHotel
            <small>Powered by OmniTeckno</small>
          </div>
        </div>
        <div className="sidebar-hotel">
          <strong>{data?.hotel?.name}</strong>
          <span>{data?.hotel?.city}</span>
        </div>
        <nav className="nav">
          {groups.map((g) => (
            <div className="nav-group" key={g}>
              <div className="nav-group-label">{g}</div>
              {visible.filter((r) => r.group === g).map((r) => (
                <NavLink key={r.path} to={r.path}>
                  <r.icon size={17} /> {r.title}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">© {new Date().getFullYear()} OmniTeckno · OmniHotel v0.1</div>
      </aside>
      <div className={`scrim ${open ? 'open' : ''}`} onClick={() => setOpen(false)} aria-hidden="true" />

      <div className="main">
        <header className="topbar">
          <Button variant="ghost" icon={Menu} className="menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Open navigation" aria-expanded={open} />
          <div className="topbar-title">
            <div className="crumbs">{current?.group || 'OmniHotel'}</div>
            <h1>{current?.title || 'OmniHotel'}</h1>
          </div>
          <div className="user-chip">
            <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
            <div className="who">
              <strong>{user.name}</strong>
              <span>{ROLES[user.role]}</span>
            </div>
          </div>
          <Button variant="ghost" icon={LogOut} onClick={async () => { await logout(); nav('/login'); }} aria-label="Sign out" title="Sign out" />
        </header>
        <div className="demo-banner" role="note">
          <FlaskConical size={14} /> Assessment prototype: connected to the OmniHotel API (PostgreSQL). All data is fictional and payments are simulated.
        </div>
        <main className="content" id="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
