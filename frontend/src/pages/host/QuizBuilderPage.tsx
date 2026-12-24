import { useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router';
import { PageHeader } from '../../components/layout/PageHeader';
import { ErrorMessage, LoadingIndicator } from '../../components/ui/Feedback';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useAsync } from '../../hooks/useAsync';
import { errorMessage } from '../../lib/apiClient';
import { quizService } from '../../services';
import type { Quiz, QuizDraft } from '../../types/quiz';
import { QuizForm, type SaveIntent } from './QuizForm';
import { createQuestion } from './quizDraft';

type Loaded = { draft: QuizDraft; status: Quiz['status'] | null };

export function QuizBuilderPage() {
  const { quizId = null } = useParams();
  const navigate = useNavigate();
  const load = useCallback(
    async (): Promise<Loaded> =>
      quizId
        ? quizService.get(quizId).then((quiz) => ({ draft: quiz, status: quiz.status }))
        : { draft: { title: '', description: '', questions: [createQuestion()] }, status: null },
    [quizId],
  );
  const { state, reload } = useAsync(load);
  // Set once a new quiz exists on the server, so a retry after a failed publish updates it
  // instead of creating a second copy.
  const createdId = useRef<string | null>(null);

  async function save(draft: QuizDraft, intent: SaveIntent) {
    // Every step is a real request; navigation happens only after the server accepted it.
    const existingId = quizId ?? createdId.current;
    const saved = existingId ? await quizService.update(existingId, draft) : await quizService.create(draft);
    createdId.current = saved.id;
    if (intent === 'publish' && saved.status !== 'published') await quizService.publish(saved.id);
    await navigate('/host');
  }

  const status = state.status === 'success' ? state.data.status : null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageHeader
        title={quizId ? 'Edit quiz' : 'New quiz'}
        action={status && <StatusBadge tone={status === 'published' ? 'success' : 'neutral'}>{status === 'published' ? 'Published' : 'Draft'}</StatusBadge>}
      />
      {state.status === 'loading' && <LoadingIndicator />}
      {state.status === 'error' && (
        <ErrorMessage onRetry={reload}>{errorMessage(state.error, 'This quiz could not be loaded.')}</ErrorMessage>
      )}
      {state.status === 'success' && <QuizForm initial={state.data.draft} status={state.data.status} onSave={save} />}
    </div>
  );
}
