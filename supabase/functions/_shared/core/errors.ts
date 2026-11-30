// GENERATED COPY of packages/core/src/errors.ts. Do not edit.
// Regenerate: npm run gen:functions -w @homey/core

/**
 * A rule of the books said no. Its own module without imports, so the pure modules the edge functions
 * share (money.ts) can refuse with it too; `db.ts` exports it with the rest.
 */
export class DomainError extends Error {
  /** `code` is an i18n key under `errors.` so the UI can show a translated message. */
  constructor(
    readonly code: string,
    message?: string,
    readonly vars: Record<string, string | number> = {},
  ) {
    super(message ?? code);
    this.name = 'DomainError';
  }
}
