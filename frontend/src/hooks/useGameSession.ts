import { useEffect, useState } from 'react';
import type { GameSession } from '../services/contracts';

type Connection =
  | { status: 'connecting' }
  | { status: 'failed'; message: string }
  | { status: 'connected'; session: GameSession };

/** Opens a game session for the lifetime of the component. `open` must be stable. */
export function useGameSession(open: () => Promise<GameSession>): Connection {
  const [connection, setConnection] = useState<Connection>({ status: 'connecting' });

  useEffect(() => {
    let active = true;
    let session: GameSession | undefined;

    open().then(
      (opened) => {
        // Unmounted while connecting: nobody will use this session.
        if (!active) return opened.dispose();
        session = opened;
        setConnection({ status: 'connected', session: opened });
      },
      (error: unknown) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : 'Could not connect to the game';
        setConnection({ status: 'failed', message });
      },
    );

    return () => {
      active = false;
      session?.dispose();
    };
  }, [open]);

  return connection;
}
