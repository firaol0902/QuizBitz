import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthContext';

const linkStyle = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center rounded-xl px-4 font-bold hover:bg-raised ${isActive ? 'bg-raised text-sun' : 'text-muted'}`;

export function AppLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const { state, logout } = useAuth();
  const navigate = useNavigate();
  const user = state.status === 'signedIn' ? state.user : null;

  const links = [
    { to: '/join', label: 'Class room' },
    ...(user ? [{ to: '/me/games', label: 'My games' }] : []),
    // Only the holder of the Hosting class is an admin.
    ...(user?.role === 'admin'
      ? [
          { to: '/host', label: 'Host' },
          { to: '/admin', label: 'Admin' },
        ]
      : []),
  ];

  async function signOut() {
    setSignOutFailed(false);
    try {
      await logout();
      await navigate('/');
    } catch {
      setSignOutFailed(true);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-sun focus:p-3 focus:text-navy"
      >
        Skip to content
      </a>
      <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between px-4 py-3 sm:px-6">
        <Link to="/" className="text-2xl font-black tracking-tight">
          Quiz<span className="text-sun">Blitz</span>
        </Link>
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          onClick={() => setMenuOpen((open) => !open)}
          className="min-h-11 rounded-xl bg-raised px-4 font-bold sm:hidden"
        >
          {menuOpen ? 'Close' : 'Menu'}
        </button>
        <nav
          id="main-nav"
          aria-label="Main"
          className={`${menuOpen ? 'flex' : 'hidden'} w-full flex-col gap-1 pt-3 sm:flex sm:w-auto sm:flex-row sm:items-center sm:pt-0`}
        >
          {links.map(({ to, label }) => (
            <NavLink key={to} to={to} onClick={() => setMenuOpen(false)} className={linkStyle}>
              {label}
            </NavLink>
          ))}
          {user ? (
            <>
              <span className="truncate px-4 text-sm text-muted sm:max-w-40" title={user.email}>
                {user.displayName}
              </span>
              <button type="button" onClick={() => void signOut()} className={linkStyle({ isActive: false })}>
                Sign out
              </button>
            </>
          ) : (
            state.status !== 'loading' && (
              <NavLink to="/login" onClick={() => setMenuOpen(false)} className={linkStyle}>
                Sign in
              </NavLink>
            )
          )}
        </nav>
      </header>
      {signOutFailed && (
        <p role="alert" className="mx-auto w-full max-w-6xl px-6 text-danger">
          Signing out failed. Check your connection and try again.
        </p>
      )}
      <main id="main" className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-6 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
