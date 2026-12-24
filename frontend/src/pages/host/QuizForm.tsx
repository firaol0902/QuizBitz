import { useRef, useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { TextField } from '../../components/ui/TextField';
import { ApiError, errorMessage } from '../../lib/apiClient';
import type { QuizDraft, QuizQuestion, QuizStatus } from '../../types/quiz';
import { LIMITS, mapServerProblems, validateDraft, validateQuiz } from '../../utils/validation';
import { QuestionEditor } from './QuestionEditor';
import { createQuestion } from './quizDraft';

export type SaveIntent = 'draft' | 'publish';

interface QuizFormProps {
  initial: QuizDraft;
  status: QuizStatus | null;
  onSave: (draft: QuizDraft, intent: SaveIntent) => Promise<void>;
}

export function QuizForm({ initial, status, onSave }: QuizFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(initial);
  const [intent, setIntent] = useState<SaveIntent | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const published = status === 'published';

  // A published quiz must stay complete, so every save of one is checked like a publish.
  const check = (which: SaveIntent) => (which === 'publish' || published ? validateQuiz(draft) : validateDraft(draft));
  const errors = intent ? { ...check(intent), ...serverErrors } : serverErrors;

  const change = (next: QuizDraft) => {
    setServerErrors({});
    setDraft(next);
  };
  const updateQuestion = (next: QuizQuestion) =>
    change({ ...draft, questions: draft.questions.map((question) => (question.id === next.id ? next : question)) });

  const focusFirstError = () =>
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

  async function save(which: SaveIntent, event?: FormEvent) {
    event?.preventDefault();
    setIntent(which);
    setServerErrors({});
    setSaveError(null);
    if (Object.keys(check(which)).length > 0) return focusFirstError();

    setSaving(true);
    try {
      await onSave(draft, which);
    } catch (error) {
      if (error instanceof ApiError && error.details.length > 0) {
        setServerErrors(mapServerProblems(draft, error.details));
        focusFirstError();
      }
      setSaveError(errorMessage(error, 'The quiz could not be saved. Please try again.'));
      setSaving(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={(event) => void save(published ? 'publish' : 'draft', event)} noValidate className="flex flex-col gap-6">
      <Card className="flex flex-col gap-4">
        <TextField
          label="Title"
          value={draft.title}
          maxLength={LIMITS.title}
          error={errors.title}
          onChange={(event) => change({ ...draft, title: event.target.value })}
        />
        <TextField
          label="Description (optional)"
          value={draft.description}
          maxLength={LIMITS.description}
          onChange={(event) => change({ ...draft, description: event.target.value })}
        />
      </Card>

      {draft.questions.map((question, i) => (
        <QuestionEditor
          key={question.id}
          number={i + 1}
          question={question}
          errors={errors}
          onChange={updateQuestion}
          onRemove={() => change({ ...draft, questions: draft.questions.filter((item) => item.id !== question.id) })}
        />
      ))}
      {errors.questions && (
        <p role="alert" className="text-danger">
          {errors.questions}
        </p>
      )}

      <Button variant="secondary" onClick={() => change({ ...draft, questions: [...draft.questions, createQuestion()] })}>
        Add question
      </Button>

      {Object.keys(errors).length > 0 && (
        <p role="alert" className="text-danger">
          Some fields still need attention.
        </p>
      )}
      {saveError && (
        <p role="alert" className="text-danger">
          {saveError}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        <ButtonLink to="/host" variant="secondary">
          Cancel
        </ButtonLink>
        {published ? (
          <Button type="submit" variant="accent" disabled={saving}>
            Save changes
          </Button>
        ) : (
          <>
            <Button type="submit" variant="secondary" disabled={saving}>
              Save draft
            </Button>
            <Button variant="accent" disabled={saving} onClick={() => void save('publish')}>
              Save and publish
            </Button>
          </>
        )}
      </div>
    </form>
  );
}
