import {
  type Ctx,
  type Db,
  DomainError,
  LANGS,
  type Lang,
  type UserRow,
  backupDue,
  currentUser,
  ensureRecurringDrafts,
  getUiLanguage,
  openSession,
  purgeSensitive,
  relabelDemo,
  isSyncEnabled,
  markWhatsNewSeen,
  restoreSyncState,
  seedDemo,
  setUiLanguage,
  whatsNewSeen,
} from '@homey/core';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { type Vars, tr } from '@/i18n';
import { CloudError, cloudErrorKey, pollIcalFeeds } from '@/lib/cloud';
import { bindAccount, getSession, runSync, watchAccount, webAccount } from '@/lib/cloudSession';
import { connectProperty, joinFromAccount } from '@/lib/join';
import { syncRates } from '@/lib/rates';
import { openDatabase, random } from '@/platform/database';
import { demoLanguage, demoRequest, deviceLanguage, goToSignIn, isDemo, pageLanguage } from '@/platform/demo';
import { hasPin } from '@/platform/security';
import { versionCode } from '@/platform/update';
import { notify } from '@/ui/dialogs';

export type Status = 'loading' | 'error' | 'onboarding' | 'locked' | 'ready';
export type Role = UserRow['role'];

interface AppValue {
  status: Status;
  error: string | null;
  /** The DomainError code behind `error` (e.g. database_newer_than_app), when there is one. */
  errorCode: string | null;
  db: Db | null;
  ctx: Ctx | null;
  lang: Lang;
  setLang(lang: Lang): void;
  cycleLang(): void;
  t(key: string, vars?: Vars): string;
  /** Re-reads the session after setup, restore or unlock. */
  refresh(): Promise<void>;
  unlock(): void;
  lock(): void;
}

const AppContext = createContext<AppValue | null>(null);
const AUTO_LOCK_MS = 2 * 60 * 1000;

export const host = { random };

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [db, setDb] = useState<Db | null>(null);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [lang, setLangState] = useState<Lang>('en');
  const dbRef = useRef<Db | null>(null);
  const backgroundedAt = useRef<number | null>(null);

  // Runs from an effect, so the first screen is already on view when the database is opened and
  // brought up to this version's schema. expo-updates only falls back to an older JavaScript for a
  // crash *before* the first screen (its error recovery), so it never falls back past a schema
  // change this version made. Keep it that way: no database access at module load or first render.
  const load = useCallback(async (unlocked: boolean) => {
    try {
      // The browser, signed in on the website: each account has its own database in this browser.
      let account: string | null = null;
      if (webAccount) {
        const signedIn = await getSession();
        if (!signedIn) return goToSignIn();
        account = signedIn.userId;
        // From here on this page works only as this account: a sign-in as someone else reopens the app.
        bindAccount(account);
      }
      const database = dbRef.current ?? (await openDatabase(account ? `u-${account}` : undefined));
      dbRef.current = database;
      restoreSyncState(database);
      setDb(database);
      let session = openSession(database, host);
      // Browser demo: an empty browser asked for the example guesthouse gets it, in the language asked for.
      const demo = session ? null : demoRequest();
      if (demo) {
        const language = demo.language ?? getUiLanguage(database);
        session = seedDemo(database, host, { language });
        setUiLanguage(database, language);
      }
      // Signed in, nothing in this browser yet: if the account has a guesthouse, open that one.
      if (!session && account) session = await joinFromAccount(database, host);
      // Opened from the website in a language: the app goes on in that language, also in the
      // set-up screens. In the demo the example guesthouse itself follows as well.
      // Not set up yet and no language chosen: the set-up starts in the language of the phone or
      // the browser when that is English, Sinhala or Tamil, else in English. No question about it.
      const asked = demoLanguage() ?? (!session && database.getMeta('ui_language') === null ? deviceLanguage() : null);
      if (asked && asked !== getUiLanguage(database)) {
        setUiLanguage(database, asked);
        if (session && isDemo) relabelDemo(session, asked);
      }
      setLangState(getUiLanguage(database));
      // A new install starts on this version: no "Updated to version X" for it (see whatsNewDue).
      if (!session && versionCode > 0 && whatsNewSeen(database) === null) markWhatsNewSeen(database, versionCode);
      setCtx(session);
      if (!session) return setStatus('onboarding');
      if (!unlocked && (await hasPin())) return setStatus('locked');
      // Housekeeping that must not block the UI if it fails.
      try {
        ensureRecurringDrafts(session);
        purgeSensitive(session);
      } catch {
        /* shown later in "needs attention" */
      }
      setStatus('ready');
    } catch (e) {
      // The language chosen in the app when the records could be read; else the address's (?lang=), the device's, English.
      const chosen = dbRef.current?.getMeta('ui_language');
      const language: Lang = chosen === 'si' || chosen === 'ta' || chosen === 'en' ? chosen : (pageLanguage() ?? deviceLanguage() ?? 'en');
      setLangState(language);
      setError(errorMessage(e, (key, vars) => tr(language, key, vars)));
      setErrorCode(e instanceof DomainError ? e.code : null);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  // Browser: another tab or the website signed in as someone else, or signed out.
  useEffect(() => (webAccount ? watchAccount() : undefined), []);

  // Channel calendars: check once when the app is ready and then every hour while it is open.
  // Failures (offline, bad link) are recorded on the feed and never interrupt the user.
  useEffect(() => {
    if (status !== 'ready' || !ctx) return;
    const poll = () => void pollIcalFeeds(ctx).catch(() => undefined);
    const first = setTimeout(poll, 5_000);
    const timer = setInterval(poll, 60 * 60 * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [status, ctx]);

  // Cloud plan: sync shortly after opening, when the app comes back to the front, and every five
  // minutes. `runSync` does nothing unless Cloud is set up, and never throws.
  useEffect(() => {
    if (status !== 'ready' || !ctx) return;
    const sync = async () => {
      // In the browser the visitor is signed in already: as soon as the plan is active, this
      // device registers itself and starts to sync, without a visit to the Cloud screen.
      if (webAccount && !isSyncEnabled(ctx.db)) await connectProperty(ctx).catch(() => undefined);
      await runSync(ctx);
    };
    const first = setTimeout(() => void sync(), 3_000);
    const timer = setInterval(() => void sync(), 5 * 60 * 1000);
    const sub = AppState.addEventListener('change', (state) => state === 'active' && void sync());
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      sub.remove();
    };
  }, [status, ctx]);

  // Exchange rates: fetched for every day, shortly after opening, when the app comes back to the
  // front and every six hours. Nobody has to type them; offline the last known rate is used.
  useEffect(() => {
    if (status !== 'ready' || !ctx) return;
    const rates = () => void syncRates(ctx);
    const first = setTimeout(rates, 1_500);
    const timer = setInterval(rates, 6 * 60 * 60 * 1000);
    const sub = AppState.addEventListener('change', (state) => state === 'active' && rates());
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      sub.remove();
    };
  }, [status, ctx]);

  // Auto-lock after two minutes in the background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') backgroundedAt.current = Date.now();
      else if (state === 'active' && backgroundedAt.current) {
        const away = Date.now() - backgroundedAt.current;
        backgroundedAt.current = null;
        if (away > AUTO_LOCK_MS) void hasPin().then((pin) => pin && setStatus((s) => (s === 'ready' ? 'locked' : s)));
      }
    });
    return () => sub.remove();
  }, []);

  const setLang = useCallback((next: Lang) => {
    // Only the language key is written; no screen is unmounted, so nothing typed is lost.
    setLangState(next);
    if (dbRef.current) setUiLanguage(dbRef.current, next);
  }, []);

  const value = useMemo<AppValue>(
    () => ({
      status,
      error,
      errorCode,
      db,
      ctx,
      lang,
      setLang,
      cycleLang: () => setLang(LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]),
      t: (key, vars) => tr(lang, key, vars),
      refresh: () => load(true),
      unlock: () => void load(true),
      lock: () => setStatus('locked'),
    }),
    [status, error, errorCode, db, ctx, lang, setLang, load],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppValue {
  const v = useContext(AppContext);
  if (!v) throw new Error('AppProvider missing');
  return v;
}

export function useT() {
  return useApp().t;
}

/** The ready session. Screens behind the gate can rely on it. */
export function useCtx(): Ctx {
  const { ctx } = useApp();
  if (!ctx) throw new Error('No session');
  return ctx;
}

/** Read from the database and re-read whenever any write commits. */
export function useQuery<T>(fn: (ctx: Ctx) => T, deps: unknown[] = []): T {
  const ctx = useCtx();
  const version = useSyncExternalStore(
    (cb) => ctx.db.subscribe(cb),
    () => ctx.db.version,
    () => ctx.db.version,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => fn(ctx), [ctx, version, ...deps]);
}

export function useUser(): UserRow {
  return useQuery((ctx) => currentUser(ctx));
}

const PERMISSIONS: Record<string, Role[]> = {
  profit: ['owner'],
  settings: ['owner'],
  cash: ['owner'],
  expenses: ['owner', 'manager'],
  bookings: ['owner', 'manager'],
  checkout: ['owner', 'manager'],
  extras: ['owner', 'manager', 'staff'],
  website: ['owner', 'manager'],
};

export function can(role: Role, what: keyof typeof PERMISSIONS | string): boolean {
  return PERMISSIONS[what]?.includes(role) ?? false;
}

export function useCan(what: string): boolean {
  return can(useUser().role, what);
}

export function useBackupDue(): boolean {
  return useQuery((ctx) => backupDue(ctx.db, ctx.now()));
}

/** Message for any thrown error, translated when it is a domain rule. */
export function errorMessage(e: unknown, t: (key: string, vars?: Vars) => string): string {
  if (e instanceof DomainError) {
    const key = `errors.${e.code}`;
    const msg = t(key, e.vars);
    return msg === key ? e.message : msg;
  }
  // A Cloud call: one short sentence, never the server's own text.
  if (e instanceof CloudError) return t(cloudErrorKey(e));
  return e instanceof Error ? e.message : String(e);
}

/** Run a write action; show a translated message instead of crashing when a rule refuses it. */
export function useAction() {
  const t = useT();
  return useCallback(
    <T,>(fn: () => T): T | undefined => {
      try {
        return fn();
      } catch (e) {
        notify(errorMessage(e, t));
        return undefined;
      }
    },
    [t],
  );
}
