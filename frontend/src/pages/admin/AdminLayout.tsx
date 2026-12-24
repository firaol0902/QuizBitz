import { NavLink, Outlet } from 'react-router';

const TABS = [
  { to: '/admin', label: 'Overview' },
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/cache', label: 'Cache' },
  { to: '/admin/sessions', label: 'Sessions' },
];

export function AdminLayout() {
  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Admin" className="flex flex-wrap gap-2">
        {TABS.map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            end
            className={({ isActive }) =>
              `flex min-h-11 items-center rounded-full px-4 font-bold ${
                isActive ? 'bg-electric' : 'bg-surface text-muted hover:bg-raised'
              }`
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
