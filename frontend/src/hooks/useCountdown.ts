import { useEffect, useState } from 'react';

/** Whole seconds left until `endsAt`, derived from the clock so throttled tabs stay accurate. */
export function useCountdown(endsAt: number) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}
