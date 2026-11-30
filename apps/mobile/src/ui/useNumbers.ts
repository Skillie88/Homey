import { useApp } from '@/lib/app';
import { notify } from '@/ui/dialogs';
import { type FieldRule, numberError, revealNumberErrors } from '@/ui/numbers';

/**
 * For a save or "Next" button: true when every typed number is taken. Otherwise every field on
 * screen shows its own error and the first one is said in a message; nothing is saved.
 */
export function useNumberCheck() {
  const { t } = useApp();
  return (...fields: Array<[text: string | undefined, rule: FieldRule]>): boolean => {
    for (const [text, rule] of fields) {
      const error = numberError(t, text, rule, true);
      if (error) {
        revealNumberErrors();
        void notify(error);
        return false;
      }
    }
    return true;
  };
}
