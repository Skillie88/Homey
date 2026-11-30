import { type TaxRow, addTax, getProperty, listTaxes, setGuestTax, setInputTax, switchOffGuestTax, taxSetup, updateProperty, updateTax } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Switch } from 'react-native';

import { useAction, useCan, useCtx, useQuery, useT } from '@/lib/app';
import { Banner, Btn, Card, Chips, Empty, Field, Info, Row, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { NUMBER_RULES, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

/** Service charge: 0 to 50 %. */
const SERVICE = { ...NUMBER_RULES.percent, max: 5_000 };
/** A tax: more than 0, at most 100 %. */
const TAX = { ...NUMBER_RULES.percent, min: 'positive', required: true } as const;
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
type Placement = 'inside' | 'top';

/**
 * The standard VAT rate as published by the Inland Revenue Department (18 % from 1 January 2024,
 * notice PN/VAT/2023-02). Shown only as a starting value; the owner changes it if theirs differs.
 */
const USUAL_RATE_LK = '18';

const percent = (bps: number) => String(bps / 100);
const yesNo = (t: (k: string) => string) => [
  { value: 'no' as const, label: t('common.no') },
  { value: 'yes' as const, label: t('common.yes') },
];

/** A label on the left, a switch on the right: one decision per row. */
function SwitchRow({ label, value, onChange, testID }: { label: string; value: boolean; onChange(v: boolean): void; testID: string }) {
  return (
    <Row style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'nowrap' }}>
      <Txt bold style={{ flex: 1 }}>
        {label}
      </Txt>
      <Switch testID={testID} accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.white} />
    </Row>
  );
}

export default function TaxesSettings() {
  const t = useT();
  const owner = useCan('settings');
  const act = useAction();
  const check = useNumberCheck();
  const ctx = useCtx();
  const property = useQuery((c) => getProperty(c));
  const taxes = useQuery((c) => listTaxes(c));
  const setup = useQuery((c) => taxSetup(c));
  const usual = property.base_currency === 'LKR' ? USUAL_RATE_LK : '';

  const [service, setService] = useState(percent(property.service_charge_bps));
  const [opening, setOpening] = useState(false);
  const [rate, setRate] = useState(setup.main ? percent(setup.main.rate_bps) : usual);
  const [placement, setPlacement] = useState<Placement>(setup.main?.inclusive ? 'inside' : 'top');
  const [more, setMore] = useState(taxes.length > 1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const anythingOn = property.service_charge_bps > 0 || setup.guestTax;
  const guestSwitch = setup.guestTax || opening;

  const saveService = () => {
    if (!check([service, SERVICE])) return;
    const bps = valueOf(service, SERVICE, 0);
    if (act(() => (updateProperty(ctx, { service_charge_bps: bps }), true))) void notify(t('common.saved'));
  };

  const switchGuestTax = (on: boolean) => {
    if (on) {
      setRate(setup.main ? percent(setup.main.rate_bps) : usual);
      setPlacement(setup.main?.inclusive ? 'inside' : 'top');
      return setOpening(true);
    }
    setOpening(false);
    if (setup.guestTax && act(() => (switchOffGuestTax(ctx), true))) void notify(t('common.saved'));
  };

  const saveGuestTax = () => {
    if (!check([rate, TAX])) return;
    const rateBps = valueOf(rate, TAX, 0);
    const ok = act(() => (setGuestTax(ctx, { rateBps, inclusive: placement === 'inside', name: t('settings.tax_default_name') }), true));
    if (ok) {
      setOpening(false);
      void notify(t('common.saved'));
    }
  };

  const save = () => {
    if (!draft) return;
    if (!draft.name.trim()) return void notify(t('errors.name_required'));
    if (!check([draft.rate, TAX])) return;
    const rateBps = valueOf(draft.rate, TAX, 0);
    const ok = act(() => {
      const fields = { name: draft.name.trim(), rate_bps: rateBps, applies_to: draft.applies, inclusive: draft.inclusive === 'yes' ? 1 : 0, on_service_charge: draft.onServiceCharge === 'yes' ? 1 : 0 };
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

          <Section title={t('settings.tax_section')} info={t('settings.taxes_hint')}>
            <Card testID="tax-simple">
              <SwitchRow testID="tax-guests" label={t('settings.guest_tax')} value={guestSwitch} onChange={switchGuestTax} />
              {guestSwitch ? (
                <>
                  <Field
                    testID="tax-percent"
                    label={setup.enabledCount > 1 && setup.main ? t('settings.tax_percent_of', { name: setup.main.name }) : t('settings.tax_percent')}
                    number={TAX}
                    value={rate}
                    onChangeText={setRate}
                    placeholder="0"
                  />
                  {!setup.main && usual ? <Txt variant="small">{t('settings.tax_usual', { rate: usual })}</Txt> : null}
                  <Chips<Placement>
                    testID="tax-placement"
                    value={placement}
                    onChange={setPlacement}
                    options={[
                      { value: 'top', label: t('settings.tax_on_top') },
                      { value: 'inside', label: t('settings.tax_in_prices') },
                    ]}
                  />
                  {setup.enabledCount > 1 ? <Txt variant="small">{t('settings.tax_several_on', { n: setup.enabledCount })}</Txt> : null}
                  <Btn testID="tax-save-simple" label={t('common.save')} onPress={saveGuestTax} />
                </>
              ) : null}
            </Card>

            {setup.guestTax ? (
              <Card testID="tax-purchases-card">
                <SwitchRow testID="tax-purchases" label={t('settings.input_tax')} value={setup.inputTax} onChange={(on) => act(() => setInputTax(ctx, on))} />
                <Info text={t('settings.input_tax_hint')} />
              </Card>
            ) : null}
          </Section>

          <Section title={t('settings.service_charge')}>
            <Card>
              <Field testID="service-charge" label={t('settings.service_charge_rate')} hint={t('settings.service_charge_hint')} number={SERVICE} value={service} onChangeText={setService} />
              <Btn testID="service-save" small kind="secondary" label={t('common.save')} onPress={saveService} />
            </Card>
          </Section>

          <Btn testID="tax-more" kind="ghost" label={`${more ? '▴' : '▾'} ${more ? t('settings.tax_less') : t('settings.tax_more')}`} onPress={() => setMore(!more)} />

          {more ? (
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
                  <Field testID="tax-rate" label={t('settings.tax_rate')} number={TAX} value={draft.rate} onChangeText={(v) => set({ rate: v })} />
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
          ) : null}
        </>
      )}
    </Screen>
  );
}
