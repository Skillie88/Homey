import { type TaxRow, addTax, getProperty, listTaxes, updateProperty, updateTax } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';

import { useAction, useCan, useCtx, useQuery, useT } from '@/lib/app';
import { Banner, Btn, Card, Chips, Empty, Field, Row, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { colors } from '@/ui/theme';

type Applies = TaxRow['applies_to'];
interface Draft {
  id: string | null;
  name: string;
  rate: string;
  applies: Applies;
  inclusive: 'yes' | 'no';
  onServiceCharge: 'yes' | 'no';
}

const percent = (bps: number) => String(bps / 100);
const yesNo = (t: (k: string) => string) => [
  { value: 'no' as const, label: t('common.no') },
  { value: 'yes' as const, label: t('common.yes') },
];

export default function TaxesSettings() {
  const t = useT();
  const owner = useCan('settings');
  const act = useAction();
  const ctx = useCtx();
  const property = useQuery((c) => getProperty(c));
  const taxes = useQuery((c) => listTaxes(c));
  const [service, setService] = useState(percent(property.service_charge_bps));
  const [draft, setDraft] = useState<Draft | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const anythingOn = property.service_charge_bps > 0 || taxes.some((x) => x.enabled);

  const saveService = () => {
    const pct = Number(service || '0');
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) return void notify(t('errors.invalid_rate'));
    if (act(() => (updateProperty(ctx, { service_charge_bps: Math.round(pct * 100) }), true))) void notify(t('common.saved'));
  };

  const save = () => {
    if (!draft) return;
    const pct = Number(draft.rate);
    if (!draft.name.trim()) return void notify(t('errors.name_required'));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return void notify(t('errors.invalid_rate'));
    const ok = act(() => {
      const fields = { name: draft.name.trim(), rate_bps: Math.round(pct * 100), applies_to: draft.applies, inclusive: draft.inclusive === 'yes' ? 1 : 0, on_service_charge: draft.onServiceCharge === 'yes' ? 1 : 0 };
      // A new tax is saved switched off; the owner turns it on deliberately in the list.
      if (draft.id) updateTax(ctx, draft.id, fields);
      else addTax(ctx, { name: fields.name, rateBps: fields.rate_bps, appliesTo: fields.applies_to, inclusive: !!fields.inclusive, onServiceCharge: !!fields.on_service_charge, enabled: false });
      return true;
    });
    if (ok) setDraft(null);
  };

  const describe = (x: TaxRow) =>
    [t(`settings.tax_applies_${x.applies_to}`), x.inclusive ? t('settings.tax_inclusive_short') : t('settings.tax_exclusive_short'), x.on_service_charge ? t('settings.tax_on_sc_short') : null].filter(Boolean).join(' · ');

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.taxes_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Banner tone={anythingOn ? 'warn' : 'ok'} text={anythingOn ? t('settings.taxes_some_on') : t('settings.taxes_all_off')} />
          <Txt variant="small">{t('settings.taxes_hint')}</Txt>

          <Section title={t('settings.service_charge')}>
            <Card>
              <Field testID="service-charge" label={t('settings.service_charge_rate')} hint={t('settings.service_charge_hint')} keyboardType="decimal-pad" value={service} onChangeText={setService} />
              <Btn testID="service-save" small kind="secondary" label={t('common.save')} onPress={saveService} />
            </Card>
          </Section>

          <Section title={t('settings.taxes_list')}>
            {taxes.length === 0 ? <Txt color={colors.muted}>{t('settings.taxes_none')}</Txt> : null}
            {taxes.map((x) => (
              <Card key={x.id} testID={`tax-${x.name}`}>
                <Row style={{ alignItems: 'center' }}>
                  <Txt bold style={{ flex: 1 }}>
                    {x.name} · {percent(x.rate_bps)}%
                  </Txt>
                  <Txt bold color={x.enabled ? colors.warn : colors.muted} testID={`tax-state-${x.name}`}>
                    {x.enabled ? t('settings.tax_on') : t('settings.tax_off')}
                  </Txt>
                </Row>
                <Txt variant="small">{describe(x)}</Txt>
                <Row>
                  <Btn small kind="ghost" label={t('common.edit')} onPress={() => setDraft({ id: x.id, name: x.name, rate: percent(x.rate_bps), applies: x.applies_to, inclusive: x.inclusive ? 'yes' : 'no', onServiceCharge: x.on_service_charge ? 'yes' : 'no' })} style={{ flex: 1 }} />
                  <Btn testID={`tax-toggle-${x.name}`} small kind={x.enabled ? 'ghost' : 'secondary'} label={x.enabled ? t('settings.tax_switch_off') : t('settings.tax_switch_on')} onPress={() => act(() => updateTax(ctx, x.id, { enabled: x.enabled ? 0 : 1 }))} style={{ flex: 1 }} />
                </Row>
              </Card>
            ))}

            {draft ? (
              <Card testID="tax-form">
                <Txt bold>{draft.id ? t('settings.tax_edit') : t('settings.tax_add')}</Txt>
                <Field testID="tax-name" label={t('common.name')} placeholder={t('settings.tax_name_ph')} value={draft.name} onChangeText={(v) => set({ name: v })} />
                <Field testID="tax-rate" label={t('settings.tax_rate')} keyboardType="decimal-pad" value={draft.rate} onChangeText={(v) => set({ rate: v })} />
                <Chips
                  label={t('settings.tax_applies')}
                  value={draft.applies}
                  options={(['all', 'rooms', 'extras'] as Applies[]).map((v) => ({ value: v, label: t(`settings.tax_applies_${v}`) }))}
                  onChange={(v) => set({ applies: v })}
                />
                <Chips label={t('settings.tax_inclusive')} value={draft.inclusive} options={yesNo(t)} onChange={(v) => set({ inclusive: v })} />
                <Txt variant="small">{t(draft.inclusive === 'yes' ? 'settings.tax_inclusive_hint' : 'settings.tax_exclusive_hint')}</Txt>
                <Chips label={t('settings.tax_on_sc')} value={draft.onServiceCharge} options={yesNo(t)} onChange={(v) => set({ onServiceCharge: v })} />
                {!draft.id ? <Txt variant="small">{t('settings.tax_saved_off')}</Txt> : null}
                <Row>
                  <Btn kind="ghost" label={t('common.cancel')} onPress={() => setDraft(null)} style={{ flex: 1 }} />
                  <Btn testID="tax-save" label={t('common.save')} onPress={save} style={{ flex: 1 }} />
                </Row>
              </Card>
            ) : (
              <Btn testID="tax-add" kind="secondary" label={`+ ${t('settings.tax_add')}`} onPress={() => setDraft({ id: null, name: '', rate: '', applies: 'all', inclusive: 'no', onServiceCharge: 'no' })} />
            )}
          </Section>
        </>
      )}
    </Screen>
  );
}
