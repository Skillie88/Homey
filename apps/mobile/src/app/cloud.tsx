import { type LicenceCheck, addUser, getProperty, isSyncEnabled, pendingCount, syncConflicts } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery, useT } from '@/lib/app';
import { type ImportDraftRow, addMember, claimProperty, cloudInfo, deleteMyCloudData, ensureInboundAddress, fetchImportDrafts, resolveImportDraft } from '@/lib/cloud';
import { type Session, cloudConfig, cloudConfigured, extra, getSession, importConfigured, playBuild, licenceState, refreshLicence, requestCode, runSync, signOut, verifyCode } from '@/lib/cloudSession';
import { connectProperty } from '@/lib/join';
import { Banner, Btn, Card, Chips, Divider, Empty, Field, Info, Line, ListItem, money, Screen, Section, Txt } from '@/ui';
import { notify, promptText } from '@/ui/dialogs';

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
  const series = useQuery((c) => c.db.scalar<string>('SELECT series FROM devices WHERE id = ?', [c.deviceId], 'A'));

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
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const sync = () =>
    run(async () => {
      const r = await runSync(ctx);
      setMessage(
        r.state === 'ok'
          ? t('cloud.sync_ok', { pushed: r.result.pushed, pulled: r.result.pulled })
          : r.state === 'read_only'
            ? t('cloud.sync_read_only', { pulled: r.pulled })
            : r.state === 'offline'
              ? t('cloud.sync_offline')
              : r.state === 'error'
                ? t('cloud.sync_error', { message: r.message })
                : null,
      );
      await load();
    });

  const connect = () =>
    run(async () => {
      // Without an active plan the guesthouse is linked to the account, and that is all for now.
      if ((await connectProperty(ctx)) === 'needs_plan') return setMessage(t(playBuild ? 'cloud.needs_plan_plain' : 'cloud.needs_plan'));
      await sync();
    });

  const addStaff = () =>
    run(async () => {
      const appUserId = act(() => addUser(ctx, { name: staffName, role: staffRole }));
      if (!appUserId) return;
      await runSync(ctx);
      await addMember(cloudConfig(), { propertyId: ctx.propertyId, email: staffEmail.trim().toLowerCase(), role: staffRole, appUserId });
      setMessage(t('cloud.staff_added', { name: staffName }));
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

  const removeCloudData = async () => {
    const typed = await promptText(t('cloud.delete_title'), { message: t('cloud.delete_confirm'), danger: true });
    if (typed !== 'DELETE') return;
    await run(async () => {
      await deleteMyCloudData(cloudConfig(), ctx.propertyId);
      ctx.db.tx(() => ctx.db.setMeta('sync_enabled', '0'));
      ctx.db.trackOutbox = false;
      await notify(t('cloud.delete_done'));
    });
  };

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
      if (!on) await claimProperty(cloudConfig(), ctx.propertyId);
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
            <Txt bold>{t('cloud.signed_in_as', { email: session.email })}</Txt>
            {region && region !== 'unset' ? <Txt variant="small">{t('cloud.region', { region })}</Txt> : null}
            {/* Google Play build: the explanation, never a price or a way to pay. */}
            {playBuild ? null : <Btn small kind={on ? 'secondary' : 'primary'} testID="cloud-payment" label={t(on || toFix ? 'cloud.manage' : 'cloud.start')} disabled={busy} onPress={() => void openPayment()} />}
            <Btn small kind="ghost" label={t('cloud.sign_out')} onPress={() => void run(async () => (await signOut(), await load()))} />
          </Card>

          {!syncOn ? (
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
                  <Btn small kind="danger" label={t('cloud.delete_title')} disabled={busy} onPress={() => void removeCloudData()} />
                </Card>
              </Section>
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}
