import { type AccountRow, type AccountType, accountName, addAccount, listAccounts, updateAccount } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Chips, Divider, Empty, Field, ListItem, Row, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';

const TYPES: AccountType[] = ['revenue', 'expense', 'asset', 'liability', 'equity'];
type Behaviour = 'fixed' | 'variable' | 'none';

interface Edit {
  id: string;
  name: string;
  behaviour: Behaviour;
  account: AccountRow;
}
interface NewAccount {
  name: string;
  type: 'revenue' | 'expense';
  behaviour: 'fixed' | 'variable';
}

export default function AccountsSettings() {
  const { t, lang } = useApp();
  const owner = useCan('settings');
  const act = useAction();
  const ctx = useCtx();
  const accounts = useQuery((c) => listAccounts(c));
  const [edit, setEdit] = useState<Edit | null>(null);
  const [fresh, setFresh] = useState<NewAccount | null>(null);

  const behaviourChoices = [
    { value: 'fixed' as const, label: t('common.fixed') },
    { value: 'variable' as const, label: t('common.variable') },
  ];

  const saveEdit = () => {
    if (!edit) return;
    const isPlatform = edit.account.key.startsWith('platform_receivable:');
    const ok = act(() => {
      updateAccount(ctx, edit.id, {
        // An empty name returns a built-in account to its translated default name.
        ...(isPlatform ? {} : { name: edit.name.trim() || (edit.account.key.startsWith('custom:') ? edit.account.name : null) }),
        ...(edit.account.type === 'expense' ? { cost_behavior: edit.behaviour === 'none' ? null : edit.behaviour } : {}),
      });
      return true;
    });
    if (ok) setEdit(null);
  };

  const saveNew = () => {
    if (!fresh) return;
    if (!fresh.name.trim()) return void notify(t('errors.name_required'));
    const ok = act(() => (addAccount(ctx, { name: fresh.name.trim(), type: fresh.type, behavior: fresh.behaviour }), true));
    if (ok) setFresh(null);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.accounts_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Txt variant="small">{t('settings.accounts_hint')}</Txt>
          {fresh ? (
            <Card testID="account-form">
              <Txt bold>{t('settings.account_add')}</Txt>
              <Chips
                value={fresh.type}
                options={[
                  { value: 'expense', label: t('settings.type_expense') },
                  { value: 'revenue', label: t('settings.type_revenue') },
                ]}
                onChange={(v) => setFresh({ ...fresh, type: v })}
              />
              <Field testID="account-name" label={t('common.name')} value={fresh.name} onChangeText={(v) => setFresh({ ...fresh, name: v })} />
              {fresh.type === 'expense' ? <Chips label={t('settings.account_behaviour')} value={fresh.behaviour} options={behaviourChoices} onChange={(v) => setFresh({ ...fresh, behaviour: v })} /> : null}
              <Row>
                <Btn kind="ghost" label={t('common.cancel')} onPress={() => setFresh(null)} style={{ flex: 1 }} />
                <Btn testID="account-save" label={t('common.save')} onPress={saveNew} style={{ flex: 1 }} />
              </Row>
            </Card>
          ) : (
            <Btn testID="account-add" kind="secondary" label={`+ ${t('settings.account_add')}`} onPress={() => setFresh({ name: '', type: 'expense', behaviour: 'variable' })} />
          )}

          {TYPES.map((type) => {
            const rows = accounts.filter((a) => a.type === type);
            if (rows.length === 0) return null;
            return (
              <Section key={type} title={t(`settings.type_${type}`)}>
                <Card>
                  {rows.map((a, i) => (
                    <View key={a.id}>
                      {i > 0 ? <Divider /> : null}
                      {edit?.id === a.id ? (
                        <View style={{ gap: 8, paddingVertical: 8 }}>
                          {a.key.startsWith('platform_receivable:') ? (
                            <Txt bold>{accountName(a, lang)}</Txt>
                          ) : (
                            <Field testID="account-rename" label={`${a.code} · ${t('common.name')}`} placeholder={accountName({ key: a.key, name: null }, lang)} value={edit.name} onChangeText={(v) => setEdit({ ...edit, name: v })} />
                          )}
                          {a.type === 'expense' ? (
                            <>
                              <Chips label={t('settings.account_behaviour')} value={edit.behaviour === 'none' ? null : edit.behaviour} options={behaviourChoices} onChange={(v) => setEdit({ ...edit, behaviour: v })} />
                              <Txt variant="small">{t('settings.account_behaviour_hint')}</Txt>
                            </>
                          ) : null}
                          <Row>
                            <Btn small kind="ghost" label={t('common.cancel')} onPress={() => setEdit(null)} style={{ flex: 1 }} />
                            <Btn testID="account-edit-save" small label={t('common.save')} onPress={saveEdit} style={{ flex: 1 }} />
                          </Row>
                        </View>
                      ) : (
                        <ListItem
                          testID={`account-${a.key}`}
                          title={`${a.code}  ${accountName(a, lang)}`}
                          subtitle={a.type === 'expense' && a.cost_behavior ? t(`common.${a.cost_behavior}`) : a.currency && a.is_money ? a.currency : null}
                          right="›"
                          onPress={() => setEdit({ id: a.id, name: a.name ?? '', behaviour: a.cost_behavior ?? 'none', account: a })}
                        />
                      )}
                    </View>
                  ))}
                </Card>
              </Section>
            );
          })}
        </>
      )}
    </Screen>
  );
}
