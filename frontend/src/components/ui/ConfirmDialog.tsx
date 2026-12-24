import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../lib/apiClient';
import { Button } from './Button';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
  children: ReactNode;
}

export function ConfirmDialog({
  title,
  confirmLabel,
  onConfirm,
  onClose,
  children,
}: ConfirmDialogProps) {
  const [status, setStatus] = useState<'idle' | 'working' | 'failed'>('idle');
  const [failure, setFailure] = useState('');

  async function confirm() {
    setStatus('working');
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      // The server's own explanation, e.g. "This quiz is being played right now".
      setFailure(errorMessage(error, 'That did not work. Please try again.'));
      setStatus('failed');
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <div className="text-muted">{children}</div>
      {status === 'failed' && (
        <p role="alert" className="mt-3 text-danger">
          {failure}
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" onClick={confirm} disabled={status === 'working'}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
