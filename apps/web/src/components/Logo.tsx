import { site } from '@/config';

/** The mark: a capital H whose two posts carry a roof, so it reads as a letter and as a little house. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="3 2 26 28" aria-hidden="true" focusable="false">
      <path d="M5 13.5 16 4.2l11 9.3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 13.5V28.2M22 13.5V28.2M10 21h12" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Wordmark: the house-H followed by the rest of the name. Read aloud as the plain name. */
export function Logo() {
  return (
    <span className="logo" role="img" aria-label={site.name}>
      <LogoMark className="logo-mark" />
      <span aria-hidden="true">{site.name.slice(1)}</span>
    </span>
  );
}
