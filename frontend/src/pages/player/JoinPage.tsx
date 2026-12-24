import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useCurrentUser } from '../../auth/AuthContext';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { TextField } from '../../components/ui/TextField';
import { ApiError, errorMessage } from '../../lib/apiClient';
import { gameService } from '../../services';
import { GAME_CODE_LENGTH, LIMITS, validateGameCode, validateNickname } from '../../utils/validation';

const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, GAME_CODE_LENGTH);

export function JoinPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const user = useCurrentUser();
  const [code, setCode] = useState(() => digitsOnly(params.get('code') ?? ''));
  const [nickname, setNickname] = useState(() => user?.displayName.split(' ')[0]?.slice(0, LIMITS.nickname) ?? '');
  const [submitted, setSubmitted] = useState(false);
  const [joining, setJoining] = useState(false);
  const [serverError, setServerError] = useState<{ field: 'code' | 'nickname' | 'form'; message: string } | null>(null);

  const codeError = validateGameCode(code);
  const nicknameError = validateNickname(nickname);

  async function join(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    setServerError(null);
    if (codeError || nicknameError) return;
    setJoining(true);
    try {
      const { gameId } = await gameService.join(code, nickname.trim());
      await navigate(`/play/${gameId}`);
    } catch (error) {
      const message = errorMessage(error);
      const code = error instanceof ApiError ? error.code : '';
      setServerError({
        field: code === 'NICKNAME_TAKEN' ? 'nickname' : code === 'GAME_NOT_FOUND' ? 'code' : 'form',
        message,
      });
      setJoining(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5">
      <title>Join a game · QuizBlitz</title>
      <Card className="animate-rise">
        <form onSubmit={join} noValidate className="flex flex-col gap-5">
          <h1 className="text-center text-3xl font-black">Join a game</h1>
          <TextField
            label="Game code"
            value={code}
            // Filtering here rather than with maxLength keeps a pasted "123 456" intact.
            onChange={(event) => setCode(digitsOnly(event.target.value))}
            inputMode="numeric"
            autoComplete="off"
            placeholder="000000"
            error={(submitted ? codeError : undefined) ?? (serverError?.field === 'code' ? serverError.message : undefined)}
            className="text-center text-3xl font-black tracking-[0.3em]"
          />
          <TextField
            label="Nickname"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            maxLength={LIMITS.nickname}
            autoComplete="nickname"
            hint={`${nickname.length}/${LIMITS.nickname} characters`}
            error={(submitted ? nicknameError : undefined) ?? (serverError?.field === 'nickname' ? serverError.message : undefined)}
          />
          {serverError?.field === 'form' && (
            <p role="alert" className="text-center text-danger">
              {serverError.message}
            </p>
          )}
          <Button type="submit" variant="accent" size="lg" disabled={joining}>
            {joining ? 'Joining…' : 'Let’s go'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
