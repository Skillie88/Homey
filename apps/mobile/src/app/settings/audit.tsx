import { getProperty } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { useCan, useQuery, useT } from '@/lib/app';
import { Btn, Card, Empty, Screen, Txt } from '@/ui';
import { colors } from '@/ui/theme';

interface AuditRow {
  id: string;
  at: string;
  action: string;
  entity: string;
  entity_id: string | null;
  detail_json: string | null;
  user_name: string | null;
}

const PAGE = 50;

export default function AuditScreen() {
  const t = useT();
  const owner = useCan('settings');
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const tz = useQuery((ctx) => getProperty(ctx).tz_offset_min);
  const rows = useQuery(
    (ctx) =>
      ctx.db.all<AuditRow>(
        `SELECT a.id, a.at, a.action, a.entity, a.entity_id, a.detail_json, u.name AS user_name
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
          WHERE a.property_id = ? ORDER BY a.at DESC, a.id LIMIT ?`,
        [ctx.propertyId, limit + 1],
      ),
    [limit],
  );

  /** Stored in UTC; shown in the property's own time. */
  const when = (iso: string) => new Date(Date.parse(iso) + tz * 60_000).toISOString().slice(0, 16).replace('T', ' ');
  const label = (prefix: string, value: string) => {
    const key = `settings.${prefix}_${value}`;
    const text = t(key);
    return text === key ? value.replace(/_/g, ' ') : text;
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.audit_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Txt variant="small">{t('settings.audit_hint')}</Txt>
          {rows.length === 0 ? <Empty text={t('common.none')} /> : null}
          {rows.slice(0, limit).map((r) => (
            <Pressable key={r.id} onPress={() => setOpen(open === r.id ? null : r.id)}>
              <Card>
                <Txt bold>
                  {label('au', r.action)} · {label('ent', r.entity)}
                </Txt>
                <Txt variant="small">
                  {when(r.at)} · {r.user_name ?? t('settings.audit_unknown_user')}
                </Txt>
                {open === r.id && r.detail_json ? (
                  <Txt variant="small" color={colors.text} selectable>
                    {r.detail_json}
                  </Txt>
                ) : null}
              </Card>
            </Pressable>
          ))}
          {rows.length > limit ? <Btn testID="audit-more" kind="ghost" label={t('dash.show_more')} onPress={() => setLimit(limit + PAGE)} /> : null}
        </>
      )}
    </Screen>
  );
}
