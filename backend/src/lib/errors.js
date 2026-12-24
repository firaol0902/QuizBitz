/**
 * An expected failure whose message is safe to show to API clients.
 * `details` carries client-facing specifics such as which fields failed validation.
 */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
