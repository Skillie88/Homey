import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { useT } from '@/lib/app';
import { Btn, Txt } from '@/ui';
import { type FieldRule, numberError } from '@/ui/numbers';
import { colors, radius, space } from '@/ui/theme';

/**
 * One dialog host for the whole app: messages, confirmations and "give a reason" prompts.
 * (React Native's Alert has no text input on Android and does nothing on the web.)
 */
interface Dialog {
  kind: 'notify' | 'confirm' | 'prompt';
  title?: string;
  message?: string;
  placeholder?: string;
  initial?: string;
  confirmLabel?: string;
  danger?: boolean;
  /** A number by this rule: OK is refused with the reason under the input until it can be taken. */
  number?: FieldRule;
  /** One more check of the typed text after the number rule (a discount above the bill): its sentence, or null when fine. */
  check?: (text: string) => string | null;
  secure?: boolean;
  /** A reason that must not stay empty: OK says "Type a reason." and the dialog stays open. */
  required?: boolean;
  resolve(value: string | boolean | null): void;
}

let push: ((d: Dialog) => void) | null = null;
const queue: Dialog[] = [];
const open = (d: Dialog) => (push ? push(d) : queue.push(d));

export function notify(message: string, title?: string): Promise<void> {
  return new Promise((resolve) => open({ kind: 'notify', message, title, resolve: () => resolve() }));
}

export function confirm(message: string, opts: { title?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => open({ kind: 'confirm', message, ...opts, resolve: (v) => resolve(v === true) }));
}

/** Ask for a line of text (a reason, a passphrase). Resolves null when cancelled or left empty. */
export function promptText(
  title: string,
  opts: { message?: string; placeholder?: string; initial?: string; confirmLabel?: string; danger?: boolean; number?: FieldRule; check?: (text: string) => string | null; secure?: boolean; required?: boolean } = {},
): Promise<string | null> {
  return new Promise((resolve) => open({ kind: 'prompt', title, ...opts, resolve: (v) => resolve(typeof v === 'string' && v.trim() ? v.trim() : null) }));
}

export function DialogHost() {
  const t = useT();
  const [stack, setStack] = useState<Dialog[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const current = stack[0];

  useEffect(() => {
    push = (d) => setStack((s) => [...s, d]);
    if (queue.length) setStack((s) => [...s, ...queue.splice(0)]);
    return () => {
      push = null;
    };
  }, []);

  useEffect(() => {
    setText(current?.initial ?? '');
    setError(null);
  }, [current]);

  if (!current) return null;
  const close = (value: string | boolean | null) => {
    current.resolve(value);
    setStack((s) => s.slice(1));
  };
  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => close(current.kind === 'notify' ? true : null)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => close(current.kind === 'notify' ? true : null)} />
        <View style={styles.box} testID="dialog">
          {current.title ? <Txt variant="h2">{current.title}</Txt> : null}
          {current.message ? <Txt style={{ marginTop: current.title ? space.sm : 0 }}>{current.message}</Txt> : null}
          {current.kind === 'prompt' ? (
            <TextInput
              testID="dialog-input"
              autoFocus
              value={text}
              onChangeText={(v) => {
                setText(v);
                if (error && current.number) setError(numberError(t, v, current.number) ?? current.check?.(v) ?? null);
                else if (error && current.required && v.trim()) setError(null);
              }}
              placeholder={current.placeholder}
              placeholderTextColor={colors.muted}
              keyboardType={current.number ? (current.number.decimals === 0 ? 'number-pad' : 'decimal-pad') : 'default'}
              secureTextEntry={current.secure}
              style={[styles.input, error ? { borderColor: colors.danger } : null]}
            />
          ) : null}
          {error ? (
            <Txt variant="small" color={colors.danger} testID="dialog-error" style={{ marginTop: 4 }}>
              {error}
            </Txt>
          ) : null}
          <View style={styles.actions}>
            {current.kind !== 'notify' ? <Btn testID="dialog-cancel" kind="ghost" label={t('common.cancel')} onPress={() => close(null)} style={{ flex: 1 }} /> : null}
            <Btn
              testID="dialog-ok"
              kind={current.danger ? 'danger' : 'primary'}
              label={current.confirmLabel ?? t('common.ok')}
              onPress={() => {
                const problem =
                  current.kind === 'prompt' && current.required && !text.trim() ? t('common.type_reason') : current.kind === 'prompt' && current.number ? (numberError(t, text, current.number) ?? current.check?.(text) ?? null) : null;
                if (problem) setError(problem);
                else close(current.kind === 'prompt' ? text : true);
              }}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(20,32,30,0.55)', justifyContent: 'center', padding: space.xl },
  box: { backgroundColor: colors.card, borderRadius: radius, padding: space.lg, maxWidth: 480, width: '100%', alignSelf: 'center' },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: space.md, fontSize: 17, marginTop: space.md, color: colors.text },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.lg },
});
