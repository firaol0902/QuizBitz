import type { ReactNode } from 'react';

const TONES = {
  neutral: 'bg-raised text-muted',
  accent: 'bg-sun text-navy',
  success: 'bg-answer-d text-white',
};

export function StatusBadge({
  tone = 'neutral',
  children,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-bold ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
