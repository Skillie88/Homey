import { type LicenceCheck, getProperty, isSyncEnabled, pendingCount, staffUser, syncConflicts } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { errorMessage, useAction, useApp, useCan, useCtx, useQuery, useT } from '@/lib/app';
import {
  CloudError,
  type ImportDraftRow,
  addMember,
  claimProperty,
  cloudInfo,
  deleteMyCloudData,
  ensureInboundAddress,
  fetchImportDrafts,
  fetchSubscription,
  resolveImportDraft,
  subscriptionRunning,
} from '@/lib/cloud';
import {
  type Session,
  cloudConfig,
  cloudConfigured,
  cloudDeletedAt,
  extra,
  getSession,
  importConfigured,
  linkedAccount,
  markCloudDeleted,
  playBuild,
  licenceState,
  refreshLicence,
  requestCode,
  runSync,
  verifyCode,
} from '@/lib/cloudSession';
import { connectProperty } from '@/lib/join';
import { signOutHere } from '@/lib/leave';
import { isDemo, openOwnGuesthouse } from '@/platform/demo';
import { Banner, Btn, Card, Chips, Divider, Empty, Field, Info, Line, ListItem, money, Screen, Section, Txt } from '@/ui';
import { confirm, notify, promptText } from '@/ui/dialogs';

type StaffRole = 'manager' | 'staff';

export default function CloudScreen() {
  const t = useT();
  const { lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const owner = useCan('settings');
  const property = useQuery((c) => getProperty(c));
  const syncOn = useQuery((c) => isSyncEnabled(c.db));
  const pending = useQuery((c) => pendingCount(c.db));
  const lastSync = useQuery((c) => c.db.getMeta('last_sync_at'));
  const conflicts = useQuery((c) => syncConflicts(c.db).length);
  const deletedAt = useQuery((c) => cloudDeletedAt(c.db));
  const linked = useQuery((c) => linkedAccount(c.db));

  const [session, setSession] = useState<Session | null>(null);
  const [licence, setLicence] = useState<LicenceCheck | null>(null);
  const [region, setRegion] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<StaffRole>('staff');
  const [address, setAddress] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<ImportDraftRow[] | null>(null);
  /** The Cloud payment still runs, so the Cloud data cannot be deleted yet. */
  const [paymentRuns, setPaymentRuns] = useState(false);

  const load = useCallback(async () => {
    const s = await getSession();
    setSession(s);
    setLicence(await licenceState(ctx.propertyId));
    if (s && syncOn) {
      setLicence(await refreshLicence(ctx.propertyId));
      void cloudInfo(cloudConfig())
        .then((i) => setRegion(i.data_region))
        .catch(() => undefined);
    }
  }, [ctx, syncOn]);

  useEffect(() => {
    if (cloudConfigured) void load();
  }, [load]);

  /** Run a network action with a busy flag; errors are shown, never thrown at the user. */
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (e) {
      // The server is the authority: it refuses deleting while the payment runs (0016_accounts.sql).
      if (e instanceof CloudError && e.code === 'subscription_active') setPaymentRuns(true);
      else setMessage(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  const sync = () =>
    run(async () => {
      const r = await runSync(ctx);
      // "Received": what changed here; this device's own changes coming back are not counted.
      setMessage(
        r.state === 'ok'
          ? t('cloud.sync_ok', { pushed: r.result.pushed, pulled: r.result.applied })
          : r.state === 'read_only'
            ? t('cloud.sync_read_only', { pulled: r.received })
            : r.state === 'offline'
              ? t('cloud.sync_offline')
              : r.state === 'other_account'
                ? t('cloud.linked_other', { email: r.email })
                : r.state === 'error'
                  ? t('cloud.sync_error', { message: errorMessage(r.error, t) })
                  : null,
      );
      await load();
    });

  const connect = (again = false) =>
    run(async () => {
      const done = await connectProperty(ctx, { again });
      // Without an active plan the guesthouse is linked to the account, and that is all for now.
      if (done === 'needs_plan') return setMessage(t(playBuild ? 'cloud.needs_plan_plain' : 'cloud.needs_plan'));
      if (done === 'deleted') return;
      await sync();
    });

  /** After "Delete my Cloud data": only when the owner asks, and says yes once more. */
  const uploadAgain = async () => {
    if (await confirm(t('cloud.upload_again_confirm'), { confirmLabel: t('cloud.upload_again') })) await connect(true);
  };

  /**
   * The owner fills in name, role and e-mail; the person need not have an account yet: they are
   * let in when they first sign in with that e-mail. Trying again never adds a second app user.
   */
  const addStaff = () =>
    run(async () => {
      const name = staffName.trim();
      const email = staffEmail.trim().toLowerCase();
      const appUserId = act(() => staffUser(ctx, { name, role: staffRole }));
      if (!appUserId) return;
      await runSync(ctx);
      const added = await addMember(cloudConfig(), { propertyId: ctx.propertyId, email, role: staffRole, appUserId });
      setMessage(added.invited ? t('cloud.staff_invited', { name, email }) : t('cloud.staff_added', { name }));
      setStaffName('');
      setStaffEmail('');
    });

  const loadDrafts = () =>
    run(async () => {
      const cfg = cloudConfig();
      if (!address) setAddress(await ensureInboundAddress(cfg, ctx.propertyId));
      setDrafts(await fetchImportDrafts(cfg, ctx.propertyId));
    });

  const useDraft = (d: ImportDraftRow) => {
    const x = d.extracted_json.draft;
    const q = new URLSearchParams({
      draft: d.id,
      name: x.guestName,
      date: x.checkIn,
      until: x.checkOut,
      rate: String(x.rateMinor / 100),
      currency: x.currency,
      channelKey: x.channelKey,
      ref: x.bookingRef ?? '',
      phone: x.phone ?? '',
      country: x.country ?? '',
      commission: x.commissionBps != null ? String(x.commissionBps / 100) : '',
      model: x.paymentModel ?? '',
      roomHint: x.roomHint ?? '',
    });
    router.push(`/booking/new?${q.toString()}`);
  };

  const discard = (d: ImportDraftRow) =>
    run(async () => {
      await resolveImportDraft(cloudConfig(), d.id, 'discarded');
      setDrafts((drafts ?? []).filter((x) => x.id !== d.id));
    });

  /**
   * Not while the Cloud payment runs (the owner would lose sight of it and keep paying): then the
   * screen says so, with the way to stop it. Afterwards this device remembers the deletion, so the
   * guesthouse is never uploaded again by itself.
   */
  const removeCloudData = () =>
    run(async () => {
      if (subscriptionRunning(await fetchSubscription(cloudConfig(), ctx.propertyId))) return setPaymentRuns(true);
      setPaymentRuns(false);
      const typed = await promptText(t('cloud.delete_title'), { message: t('cloud.delete_confirm'), danger: true });
      if (typed === null) return;
      if (typed.trim().toUpperCase() !== 'DELETE') return void (await notify(t('cloud.delete_typed_wrong')));
      await deleteMyCloudData(cloudConfig(), ctx.propertyId);
      markCloudDeleted(ctx.db, new Date().toISOString());
      await notify(t('cloud.delete_done'));
    });

  const accountPage = () => void Linking.openURL(`${extra.siteUrl}/${lang}/account`);

  // The demo's made-up guesthouse never goes online and is never linked to an account.
  if (isDemo) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('cloud.title') }} />
        <Txt testID="cloud-intro">{t('cloud.intro')}</Txt>
        <Banner tone="ok" text={t('cloud.demo_offline')} />
        <Btn testID="cloud-demo-own" label={t('cloud.demo_own')} onPress={() => openOwnGuesthouse(lang)} />
      </Screen>
    );
  }
  if (!cloudConfigured) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('cloud.title') }} />
        <Txt>{t('cloud.intro')}</Txt>
        <Banner tone="ok" text={t('cloud.not_configured')} />
      </Screen>
    );
  }
  if (!owner) return <Empty text={t('common.none')} />;

  // Cloud off is the normal state: the app works fully on this phone.
  const on = licence?.state === 'active' || licence?.state === 'grace';
  // The payment's own state, from the signed licence: a renewal Stripe is still retrying (Cloud on), or one it gave up on (off).
  // Not in the Google Play build, which never shows a way to pay.
  const payment = playBuild ? undefined : licence?.payload?.status;
  const toFix = payment === 'past_due' || payment === 'unpaid';
  const stateText = (() => {
    if (!licence) return t('cloud.state_off');
    if (licence.state === 'active' && payment === 'past_due') return t('cloud.state_payment_failed');
    if (!on && payment === 'unpaid') return t('cloud.state_payment_stopped');
    // The paid period's end, not the token's own limit (at most 30 days ahead); older tokens have only validUntil.
    const paidUntil = (licence.payload?.paidUntil ?? licence.validUntil ?? '').slice(0, 10);
    if (licence.state === 'active' && licence.payload?.stopsAt) return t('cloud.state_ending', { date: licence.payload.stopsAt.slice(0, 10) });
    if (licence.state === 'active') return t('cloud.state_active', { date: paidUntil });
    if (licence.state === 'grace') return t('cloud.state_grace', { date: (licence.graceUntil ?? '').slice(0, 10) });
    if (licence.state === 'lapsed' || licence.readOnlyReason === 'subscription_ended') return t('cloud.state_lapsed');
    return t('cloud.state_off');
  })();

  /** To the account page of the website, where the owner pays. The guesthouse is linked to the account first, so it is listed there. */
  const openPayment = () =>
    run(async () => {
      if (!on && !deletedAt) await claimProperty(cloudConfig(), ctx.propertyId);
      await Linking.openURL(`${extra.siteUrl}/${lang}/account`);
    });

  return (
    <Screen>
      <Stack.Screen options={{ title: t('cloud.title') }} />
      <Txt testID="cloud-intro">{t('cloud.intro')}</Txt>
      <Txt bold testID="cloud-state">
        {stateText}
      </Txt>
      {message ? <Banner tone="ok" text={message} /> : null}

      {!session ? (
        <Card>
          <Txt variant="small">{t('cloud.site_sign_in')}</Txt>
          <Field testID="cloud-email" label={t('cloud.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
          {codeSent ? (
            <>
              <Txt variant="small">{t('cloud.code_sent', { email })}</Txt>
              <Field testID="cloud-code" label={t('cloud.code')} value={code} onChangeText={setCode} keyboardType="number-pad" />
              <Btn label={t('cloud.sign_in')} disabled={busy || code.length < 6} onPress={() => void run(async () => (await verifyCode(email, code), await load()))} />
            </>
          ) : null}
          <Btn kind={codeSent ? 'ghost' : 'primary'} testID="cloud-send-code" label={t('cloud.send_code')} disabled={busy || !/.+@.+\..+/.test(email)} onPress={() => void run(async () => (await requestCode(email), setCodeSent(true)))} />
        </Card>
      ) : (
        <>
          <Card>
            <Txt bold testID="cloud-signed-in">
              {t('cloud.signed_in_as', { email: session.email })}
            </Txt>
            {linked && linked.id !== session.userId ? <Banner tone="danger" text={t('cloud.linked_other', { email: linked.email })} /> : null}
            {region && region !== 'unset' ? <Txt variant="small">{t('cloud.region', { region })}</Txt> : null}
            {/* Google Play build: the explanation, never a price or a way to pay. */}
            {/* After a deletion: first "Upload to Cloud again" below, so the guesthouse is linked when the payment page opens. */}
            {playBuild || (deletedAt && !syncOn) ? null : <Btn small kind={on ? 'secondary' : 'primary'} testID="cloud-payment" label={t(on || toFix ? 'cloud.manage' : 'cloud.start')} disabled={busy} onPress={() => void openPayment()} />}
            <Btn small kind="ghost" testID="cloud-sign-out" label={t('cloud.sign_out')} onPress={() => void run(async () => void ((await signOutHere(ctx, t, lang)) && (await load())))} />
          </Card>

          {!syncOn && deletedAt ? (
            <Card>
              <Txt testID="cloud-deleted">{t('cloud.deleted_note', { date: deletedAt.slice(0, 10) })}</Txt>
              <Btn testID="cloud-upload-again" kind="secondary" label={t('cloud.upload_again')} disabled={busy} onPress={() => void uploadAgain()} />
            </Card>
          ) : !syncOn ? (
            <Card>
              <Info text={t('cloud.connect_hint')} />
              <Btn testID="cloud-connect" label={t('cloud.connect')} disabled={busy} onPress={() => void connect()} />
            </Card>
          ) : (
            <Card>
              <Txt bold>{t('cloud.connected')}</Txt>
              <Line label={t('cloud.pending', { n: pending })} value="" />
              <Line label={t('cloud.last_sync', { when: lastSync ? lastSync.slice(0, 16).replace('T', ' ') : t('cloud.never') })} value="" />
              {conflicts > 0 ? <Banner tone="danger" text={t('cloud.conflicts', { n: conflicts })} /> : null}
              <Btn testID="cloud-sync" label={t('cloud.sync_now')} disabled={busy} onPress={() => void sync()} />
            </Card>
          )}

          {syncOn ? (
            <>
              {importConfigured ? (
              <Section title={t('cloud.import_title')}>
                <Card>
                  <Info text={t('cloud.import_hint')} />
                  {address ? <Line bold label={t('cloud.import_address')} value={extra.inboundDomain ? `${address}@${extra.inboundDomain}` : address} /> : null}
                  <Btn small kind="secondary" label={address ? t('cloud.import_refresh') : t('cloud.import_get')} disabled={busy} onPress={() => void loadDrafts()} />
                  {drafts && drafts.length === 0 ? <Txt variant="small">{t('cloud.import_none')}</Txt> : null}
                  {(drafts ?? []).map((d) => {
                    const x = d.extracted_json.draft;
                    return (
                      <View key={d.id}>
                        <Divider />
                        <ListItem title={x.guestName} subtitle={`${x.checkIn} → ${x.checkOut} · ${x.channelKey}${x.bookingRef ? ` · ${x.bookingRef}` : ''}`} right={money(x.totalMinor, x.currency)} />
                        {d.extracted_json.warnings.map((w) => (
                          <Txt key={w} variant="small">
                            {t('cloud.import_warning', { text: w })}
                          </Txt>
                        ))}
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <Btn small label={t('cloud.import_use')} onPress={() => useDraft(d)} style={{ flex: 2 }} />
                          <Btn small kind="ghost" label={t('cloud.import_discard')} onPress={() => void discard(d)} style={{ flex: 1 }} />
                        </View>
                      </View>
                    );
                  })}
                </Card>
              </Section>
              ) : null}

              <Section title={t('cloud.staff_title')}>
                <Card>
                  <Info text={t('cloud.staff_hint')} />
                  <Field label={t('cloud.staff_name')} value={staffName} onChangeText={setStaffName} />
                  <Field label={t('cloud.staff_email')} value={staffEmail} onChangeText={setStaffEmail} keyboardType="email-address" autoCapitalize="none" />
                  <Chips<StaffRole>
                    value={staffRole}
                    options={[
                      { value: 'staff', label: t('cloud.role_staff') },
                      { value: 'manager', label: t('cloud.role_manager') },
                    ]}
                    onChange={setStaffRole}
                  />
                  <Btn small label={t('cloud.add_staff')} disabled={busy || !staffName.trim() || !/.+@.+\..+/.test(staffEmail)} onPress={() => void addStaff()} />
                </Card>
              </Section>

              <Section title={t('cloud.delete_title')}>
                <Card>
                  <Info text={t('cloud.delete_hint')} />
                  {paymentRuns ? <Banner tone="danger" text={t(playBuild ? 'cloud.delete_stop_first_plain' : 'cloud.err_payment_runs')} /> : null}
                  {paymentRuns && !playBuild ? <Btn small kind="secondary" testID="cloud-stop-payment" label={t('cloud.stop_payment')} onPress={accountPage} /> : null}
                  <Btn small kind="danger" testID="cloud-delete" label={t('cloud.delete_title')} disabled={busy} onPress={() => void removeCloudData()} />
                </Card>
              </Section>
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}
