import { useCallback, useState } from 'react';
import { useToast } from '../context/ToastContext.jsx';

/**
 * Runs an async API call with pending state, field-error capture and toasts.
 * Returns { run, pending, errors, setErrors, formError }.
 */
export function useAction() {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');

  const run = useCallback(
    async (fn, { success, successMsg, errorTitle = 'Action failed' } = {}) => {
      setPending(true);
      setErrors({});
      setFormError('');
      try {
        const result = await fn();
        if (success) toast.success(typeof success === 'function' ? success(result) : success, typeof successMsg === 'function' ? successMsg(result) : successMsg);
        return { ok: true, result };
      } catch (e) {
        const fields = e.fields || {};
        setErrors(fields);
        setFormError(e.detail || e.message);
        const title = e.status === 403 ? 'Permission denied' : e.status === 409 ? 'Not allowed' : errorTitle;
        toast.error(title, e.detail || e.message);
        return { ok: false, error: e };
      } finally {
        setPending(false);
      }
    },
    [toast],
  );

  return { run, pending, errors, setErrors, formError, setFormError };
}
