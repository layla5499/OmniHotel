import { Navigate, Route, Routes, useLocation, Link } from 'react-router-dom';
import { ShieldAlert, Compass } from 'lucide-react';
import { useAuth } from './context/AuthContext.jsx';
import { DataProvider } from './context/DataContext.jsx';
import AppLayout from './layouts/AppLayout.jsx';
import Login from './pages/Login.jsx';
import { ROUTES } from './routes/routes.jsx';
import { canAny, homePathFor } from './services/permissions.js';
import { EmptyState } from './components/ui.jsx';

function RequireAuth({ children }) {
  const { user, status } = useAuth();
  const loc = useLocation();
  if (status === 'restoring')
    return (
      <div className="shell-loading" role="status" aria-live="polite">
        <span className="muted">Restoring your session…</span>
      </div>
    );
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return children;
}

function Guard({ perms, children }) {
  const { user } = useAuth();
  if (!canAny(user, perms))
    return (
      <div className="card">
        <EmptyState
          icon={ShieldAlert}
          title="Permission denied"
          message="Your role does not have access to this module. If you believe this is a mistake, contact your hotel manager."
          action={<Link className="btn btn-outline" to={homePathFor(user)}>Go to my home page</Link>}
        />
      </div>
    );
  return children;
}

function Home() {
  const { user } = useAuth();
  return <Navigate to={homePathFor(user)} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RequireAuth>
            <DataProvider>
              <AppLayout />
            </DataProvider>
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        {ROUTES.map((r) => (
          <Route key={r.path} path={r.path} element={<Guard perms={r.perms}>{r.element}</Guard>} />
        ))}
        <Route
          path="*"
          element={
            <div className="card">
              <EmptyState icon={Compass} title="Page not found" message="The page you requested does not exist." action={<Link className="btn btn-outline" to="/">Back to home</Link>} />
            </div>
          }
        />
      </Route>
    </Routes>
  );
}
