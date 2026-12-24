import { AppError } from '../lib/errors.js';

const PARTS = ['params', 'query', 'body'];

/**
 * Validates request parts against Zod schemas before the handler runs.
 * Parsed (and therefore coerced and stripped) values are placed on `req.valid`, so handlers
 * never read unvalidated input. Express 5 makes `req.query` read-only, hence a separate field.
 *
 * @param {{ params?: import('zod').ZodType, query?: import('zod').ZodType, body?: import('zod').ZodType }} schemas
 */
export function validate(schemas) {
  return (req, res, next) => {
    const valid = {};
    const issues = [];

    for (const part of PARTS) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (result.success) {
        valid[part] = result.data;
      } else {
        for (const issue of result.error.issues) {
          issues.push({ location: part, path: issue.path.join('.'), message: issue.message });
        }
      }
    }

    if (issues.length > 0) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', issues));
    }
    req.valid = valid;
    return next();
  };
}
