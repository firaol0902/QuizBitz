/**
 * Every successful JSON response is `{ data }`; every error is `{ error }` (see errorHandler).
 * Clients can therefore branch on the top-level key without inspecting the status code.
 */
export function sendData(res, data, status = 200) {
  return res.status(status).json({ data });
}
