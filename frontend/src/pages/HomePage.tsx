import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { SystemStatus } from '../components/SystemStatus';
import { Button, ButtonLink } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { errorMessage } from '../lib/apiClient';
import { gameService } from '../services';
import type { HostStatus } from '../types/game';

/** How often the home page asks whether the Hosting class has become free. */
const STATUS_POLL_MS = 10_000;

export function HomePage() {
  const { state, reload } = useAuth();
  const navigate = useNavigate();
  const user = state.status === 'signedIn' ? state.user : null;
  const [host, setHost] = useState<HostStatus | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  // Keeps the last known status when a request fails; the next poll tries again.
  const refresh = () =>
    gameService.hostStatus().then(setHost, () => {});

  useEffect(() => {
    if (!user) return undefined;
    let active = true;
    const load = () =>
      gameService.hostStatus().then(
        (status) => active && setHost(status),
        () => {},
      );
    void load();
    const timer = setInterval(() => void load(), STATUS_POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user]);

  // The server made this user the admin; open the host pages once the new role has loaded.
  useEffect(() => {
    if (claimed && user?.role === 'admin') void navigate('/host');
  }, [claimed, user, navigate]);

  async function takeHostingClass() {
    setClaiming(true);
    setClaimError(null);
    try {
      setHost(await gameService.claimHost());
      setClaimed(true);
      reload();
    } catch (error) {
      setClaimError(errorMessage(error));
      void refresh();
    } finally {
      setClaiming(false);
    }
  }

  const iAmHost = Boolean(host?.isMe || user?.role === 'admin');
  const takenByOther = Boolean(host?.taken && !host.isMe);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-7 text-center">
      <title>QuizBlitz</title>
      <h1 className="animate-rise text-5xl leading-none font-black tracking-tight sm:text-7xl lg:text-8xl">
        Live quizzes,
        <br />
        <span className="text-sun">one room.</span>
      </h1>
      <p className="max-w-md text-lg text-muted">
        One person takes the Hosting class and runs the quiz. Everyone else joins the Class room and
        plays on their own phone.
      </p>

      <div className="grid w-full max-w-3xl gap-4 sm:grid-cols-2">
        <Card className="flex flex-col items-center gap-3">
          <h2 className="text-2xl font-black">Hosting class</h2>
          {!user && <p className="text-muted">Sign in to see whether it is free.</p>}
          {user && iAmHost && <p className="text-muted">You are the host. It stays yours until you sign out.</p>}
          {user && !iAmHost && takenByOther && (
            <p role="status" className="text-muted">
              In use by <span className="font-bold text-white">{host?.hostName ?? 'someone'}</span>. It opens again
              when they sign out.
            </p>
          )}
          {user && !iAmHost && host && !host.taken && <p className="text-muted">Free. Only one person can host.</p>}

          {!user && (
            <ButtonLink to="/login" variant="accent" size="lg">
              Sign in to host
            </ButtonLink>
          )}
          {user && iAmHost && (
            <ButtonLink to="/host" variant="accent" size="lg">
              Open Hosting class
            </ButtonLink>
          )}
          {user && !iAmHost && (
            <Button
              variant="accent"
              size="lg"
              disabled={claiming || !host || takenByOther}
              onClick={() => void takeHostingClass()}
            >
              {takenByOther ? 'Hosting class in use' : 'Take the Hosting class'}
            </Button>
          )}
          {claimError && (
            <p role="alert" className="text-danger">
              {claimError}
            </p>
          )}
        </Card>

        <Card className="flex flex-col items-center gap-3">
          <h2 className="text-2xl font-black">Class room</h2>
          <p className="text-muted">
            {iAmHost ? 'The host runs the game, so cannot play in it.' : 'Open to everyone: join with the code from the host.'}
          </p>
          {iAmHost ? (
            <Button size="lg" disabled>
              Enter the Class room
            </Button>
          ) : (
            <ButtonLink to="/join" size="lg">
              Enter the Class room
            </ButtonLink>
          )}
        </Card>
      </div>
      <SystemStatus />
    </div>
  );
}
