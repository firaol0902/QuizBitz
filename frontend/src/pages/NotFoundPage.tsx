import { ButtonLink } from '../components/ui/Button';

export function NotFoundPage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
      <title>Page not found · QuizBlitz</title>
      <h1 className="text-4xl font-black">Page not found</h1>
      <ButtonLink to="/">Back to home</ButtonLink>
    </div>
  );
}
