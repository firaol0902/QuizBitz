import { SystemStatus } from '../components/SystemStatus';
import { ButtonLink } from '../components/ui/Button';

export function HomePage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-7 text-center">
      <title>QuizBlitz</title>
      <h1 className="animate-rise text-5xl leading-none font-black tracking-tight sm:text-7xl lg:text-8xl">
        Live quizzes,
        <br />
        <span className="text-sun">one room.</span>
      </h1>
      <p className="max-w-md text-lg text-muted">
        Questions on the big screen, answers on your phone, and a leaderboard that moves with every
        round.
      </p>
      <div className="flex flex-wrap justify-center gap-4">
        <ButtonLink to="/join" variant="accent" size="lg">
          Join a game
        </ButtonLink>
        <ButtonLink to="/host" size="lg">
          Host a quiz
        </ButtonLink>
      </div>
      <SystemStatus />
    </div>
  );
}
