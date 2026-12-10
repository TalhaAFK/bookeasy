import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { toast } from 'sonner';
import { ApiError } from './api';

/**
 * Shows a server error on the form: field-level validation issues go next to their inputs,
 * anything else becomes a toast. The client validates with the same Zod schemas, so
 * field errors from the server are rare (e.g. a slug that someone else just took).
 */
export function showServerError<T extends FieldValues>(
  error: unknown,
  setError?: UseFormSetError<T>,
  conflictField?: Path<T>,
): void {
  if (error instanceof ApiError) {
    if (setError && error.issues.length > 0) {
      for (const issue of error.issues) {
        setError(issue.path as Path<T>, { message: issue.message });
      }
      return;
    }
    if (setError && conflictField && error.status === 409) {
      setError(conflictField, { message: error.message });
      return;
    }
    toast.error(error.message);
    return;
  }
  toast.error('Something went wrong. Check your connection and try again.');
}
