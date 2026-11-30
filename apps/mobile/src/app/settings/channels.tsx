import { type PaymentModel, addChannel, listChannels, updateChannel, channelName } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useCan, useCtx, useQuery, useApp } from '@/lib/app';
import { Btn, Card, Chips, Divider, Empty, Field, Info, ListItem, Row, Screen, Txt } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { NUMBER_RULES, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

/** A platform's usual commission: 0 to 50 %. */
const COMMISSION = { ...NUMBER_RULES.percent, max: 5_000 };
/** Days until the platform pays out: 0 to 120. */
const DELAY = { decimals: 0, max: 120 } as const;

interface Draft {
  id: string | null;
  name: string;
  kind: 'direct' | 'ota';
  commission: string;
  model: PaymentModel;
  delay: string;
}

const percent = (bps: number) => String(bps / 100);

export default function ChannelsSettings() {
  const { t, lang } = useApp();
  const owner = useCan('settings');
  const act = useAction();
  const check = useNumberCheck();
  const ctx = useCtx();
  const channels = useQuery((c) => listChannels(c));
  const [draft, setDraft] = useState<Draft | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = () => {
    if (!draft) return;
    if (!draft.name.trim()) return void notify(t('errors.name_required'));
    if (!check([draft.commission, COMMISSION], [draft.model === 'platform_collects' ? draft.delay : '', DELAY])) return;
    const bps = valueOf(draft.commission, COMMISSION, 0);
    const delay = valueOf(draft.delay, DELAY, 0);
    const model: PaymentModel = draft.kind === 'ota' ? draft.model : 'pay_at_property';
    const ok = act(() => {
      if (draft.id) updateChannel(ctx, draft.id, { name: draft.name.trim(), default_commission_bps: bps, default_payment_model: model, payout_delay_days: delay });
      else addChannel(ctx, { name: draft.name.trim(), kind: draft.kind, commissionBps: bps, paymentModel: model, payoutDelayDays: delay });
      return true;
    });
    if (ok) setDraft(null);
  };

  const archive = async (id: string) => {
    if (!(await confirm(t('settings.channel_archive_confirm'), { danger: true, confirmLabel: t('common.remove') }))) return;
    act(() => updateChannel(ctx, id, { archived: 1 }));
    setDraft(null);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.channels_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Info text={t('settings.channels_hint')} />
          <Card>
            {channels.map((c, i) => (
              <View key={c.id}>
                {i > 0 ? <Divider /> : null}
                <ListItem
                  testID={`channel-${c.key}-${c.name}`}
                  title={channelName(c.name, lang)}
                  subtitle={c.kind === 'ota' ? t(`common.model_${c.default_payment_model}`) : t('settings.channel_direct')}
                  right={c.default_commission_bps > 0 ? `${percent(c.default_commission_bps)}%` : null}
                  rightSub={c.default_commission_bps > 0 ? t('settings.channel_commission_short') : null}
                  onPress={() => setDraft({ id: c.id, name: c.name, kind: c.kind, commission: percent(c.default_commission_bps), model: c.default_payment_model, delay: String(c.payout_delay_days) })}
                />
              </View>
            ))}
          </Card>

          {draft ? (
            <Card testID="channel-form">
              <Txt bold>{draft.id ? t('settings.channel_edit') : t('settings.channel_add')}</Txt>
              <Field testID="channel-name" label={t('common.name')} value={draft.name} onChangeText={(v) => set({ name: v })} />
              {!draft.id ? (
                <Chips
                  label={t('settings.channel_kind')}
                  value={draft.kind}
                  options={[
                    { value: 'ota', label: t('settings.channel_ota') },
                    { value: 'direct', label: t('settings.channel_direct') },
                  ]}
                  onChange={(v) => set({ kind: v })}
                />
              ) : null}
              <Field testID="channel-commission" label={t('settings.channel_commission')} hint={t('settings.channel_commission_hint')} number={COMMISSION} value={draft.commission} onChangeText={(v) => set({ commission: v })} />
              {draft.kind === 'ota' ? (
                <>
                  <Chips
                    label={t('settings.channel_model')}
                    value={draft.model}
                    options={[
                      { value: 'pay_at_property', label: t('common.model_pay_at_property') },
                      { value: 'platform_collects', label: t('common.model_platform_collects') },
                    ]}
                    onChange={(v) => set({ model: v })}
                  />
                  <Txt variant="small">{t(`settings.channel_model_${draft.model}_hint`)}</Txt>
                  {draft.model === 'platform_collects' ? <Field label={t('settings.channel_delay')} hint={t('settings.channel_delay_hint')} number={DELAY} value={draft.delay} onChangeText={(v) => set({ delay: v })} /> : null}
                </>
              ) : null}
              <Row>
                <Btn kind="ghost" label={t('common.cancel')} onPress={() => setDraft(null)} style={{ flex: 1 }} />
                <Btn testID="channel-save" label={t('common.save')} onPress={save} style={{ flex: 1 }} />
              </Row>
              {draft.id ? <Btn small kind="ghost" label={t('settings.channel_archive')} onPress={() => void archive(draft.id!)} /> : null}
            </Card>
          ) : (
            <Btn testID="channel-add" kind="secondary" label={`+ ${t('settings.channel_add')}`} onPress={() => setDraft({ id: null, name: '', kind: 'ota', commission: '15', model: 'pay_at_property', delay: '7' })} />
          )}
        </>
      )}
    </Screen>
  );
}
