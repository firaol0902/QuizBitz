import { Route, Routes } from 'react-router';
import { RequireAuth } from './auth/RequireAuth';
import { AppLayout } from './components/layout/AppLayout';
import { AdminCachePage } from './pages/admin/AdminCachePage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminSessionsPage } from './pages/admin/AdminSessionsPage';
import { AdminUsersPage } from './pages/admin/AdminUsersPage';
import { HomePage } from './pages/HomePage';
import { HostDashboardPage } from './pages/host/HostDashboardPage';
import { HostGamePage } from './pages/host/HostGamePage';
import { QuizBuilderPage } from './pages/host/QuizBuilderPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { GameResultsPage } from './pages/player/GameResultsPage';
import { JoinPage } from './pages/player/JoinPage';
import { MyGamesPage } from './pages/player/MyGamesPage';
import { PlayPage } from './pages/player/PlayPage';

const signedIn = (page: React.ReactNode) => <RequireAuth>{page}</RequireAuth>;
const adminOnly = (page: React.ReactNode) => <RequireAuth role="admin">{page}</RequireAuth>;

// The guards decide what to show. The API independently enforces every permission.
export function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="join" element={signedIn(<JoinPage />)} />
        <Route path="me/games" element={signedIn(<MyGamesPage />)} />
        <Route path="games/:gameId/results" element={signedIn(<GameResultsPage />)} />
        {/* Only the holder of the Hosting class is an admin; the API enforces the same rule. */}
        <Route path="host" element={adminOnly(<HostDashboardPage />)} />
        <Route path="host/quizzes/new" element={adminOnly(<QuizBuilderPage key="new" />)} />
        <Route path="host/quizzes/:quizId" element={adminOnly(<QuizBuilderPage />)} />
        <Route path="admin" element={adminOnly(<AdminLayout />)}>
          <Route index element={<AdminDashboardPage />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="cache" element={<AdminCachePage />} />
          <Route path="sessions" element={<AdminSessionsPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      {/* Live game screens use the full viewport, without navigation. */}
      <Route path="play/:gameId" element={signedIn(<PlayPage />)} />
      <Route path="host/games/:gameId" element={adminOnly(<HostGamePage />)} />
    </Routes>
  );
}
