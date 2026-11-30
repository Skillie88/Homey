import { BASE_CURRENCY, addDays, formatAmount, isDate, moneyRule, parseAmount } from '@homey/core';
import { type ReactNode, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useApp } from '@/lib/app';
import { type FieldRule, numberError, onReveal } from '@/ui/numbers';
import { colors, fontFor, radius, space } from '@/ui/theme';

type Variant = 'title' | 'h2' | 'body' | 'small' | 'label' | 'big' | 'huge';
const SIZES: Record<Variant, TextStyle> = {
  title: { fontSize: 22, lineHeight: 30 },
  h2: { fontSize: 18, lineHeight: 26 },
  body: { fontSize: 16, lineHeight: 24 },
  small: { fontSize: 13, lineHeight: 19 },
  label: { fontSize: 13, lineHeight: 19 },
  big: { fontSize: 24, lineHeight: 32 },
  huge: { fontSize: 32, lineHeight: 42 },
};
const BOLD: Variant[] = ['title', 'h2', 'big', 'huge'];

export interface TxtProps extends TextProps {
  variant?: Variant;
  bold?: boolean;
  color?: string;
  center?: boolean;
}

/** All text goes through here so the Sinhala / Tamil fonts apply and line heights leave room for tall glyphs. */
export function Txt({ variant = 'body', bold, color, center, style, ...rest }: TxtProps) {
  const { lang } = useApp();
  const isBold = bold ?? BOLD.includes(variant);
  const family = fontFor(lang, isBold);
  return (
    <Text
      {...rest}
      style={[
        SIZES[variant],
        { color: color ?? (variant === 'label' || variant === 'small' ? colors.muted : colors.text) },
        family ? { fontFamily: family } : { fontWeight: isBold ? '700' : '400' },
        center && { textAlign: 'center' },
        style,
      ]}
    />
  );
}

export function Screen({ children, footer, scroll = true, pad = true }: { children: ReactNode; footer?: ReactNode; scroll?: boolean; pad?: boolean }) {
  const insets = useSafeAreaInsets();
  const body = scroll ? (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[pad && { padding: space.lg, gap: space.md }, { paddingBottom: space.xl * 2 }]}>
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, pad && { padding: space.lg, gap: space.md }]}>{children}</View>
  );
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {body}
      {footer ? <View style={[styles.footer, { paddingBottom: space.md + insets.bottom }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

export function Card({ children, style, onPress, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; testID?: string }) {
  if (onPress) {
    return (
      <Pressable testID={testID} onPress={onPress} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }, style]}>
        {children}
      </Pressable>
    );
  }
  return (
    <View testID={testID} style={[styles.card, style]}>
      {children}
    </View>
  );
}

export function Section({ title, children, right, info }: { title: string; children: ReactNode; right?: ReactNode; info?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.rowBetween}>
        <View style={[styles.labelRow, { flex: 1 }]}>
          <Txt variant="label" bold style={{ textTransform: 'uppercase', flexShrink: 1 }}>
            {title}
          </Txt>
          {info ? <InfoDot open={open} onPress={() => setOpen(!open)} label={info} /> : null}
        </View>
        {right}
      </View>
      {info && open ? <Txt variant="small">{info}</Txt> : null}
      {children}
    </View>
  );
}

type BtnKind = 'primary' | 'secondary' | 'danger' | 'ghost';
export interface BtnProps {
  label: string;
  onPress(): void;
  kind?: BtnKind;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Height grows with the label (min 48 dp), so long Sinhala or Tamil text wraps instead of clipping. */
export function Btn({ label, onPress, kind = 'primary', disabled, small, style, testID }: BtnProps) {
  const bg = { primary: colors.primary, secondary: colors.primarySoft, danger: colors.danger, ghost: 'transparent' }[kind];
  const fg = { primary: colors.white, secondary: colors.primaryDark, danger: colors.white, ghost: colors.primaryDark }[kind];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        small && { minHeight: 40, paddingVertical: 6, paddingHorizontal: space.md },
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: colors.border },
        style,
      ]}>
      <Txt bold center color={fg} variant={small ? 'small' : 'body'}>
        {label}
      </Txt>
    </Pressable>
  );
}

export interface FieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  hint?: string;
  error?: string | null;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /**
   * The field takes a number by this rule (see `readNumber`). What cannot be taken is said under
   * the field when the owner leaves it, and when a save is refused (`useNumberCheck`).
   */
  number?: FieldRule;
}

export function Field({ label, hint, error, right, style, number, ...input }: FieldProps) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<'left' | 'save' | null>(null);
  const hasRule = !!number;
  useEffect(() => (hasRule ? onReveal(() => setChecked('save')) : undefined), [hasRule]);
  const shown = error ?? (number && checked ? numberError(t, input.value, number, checked === 'save') : null);
  return (
    <View style={[{ gap: 4 }, style]}>
      <View style={styles.labelRow}>
        <Txt variant="label" style={{ flexShrink: 1 }}>
          {label}
        </Txt>
        {hint ? <InfoDot open={open} onPress={() => setOpen(!open)} label={hint} /> : null}
      </View>
      <View style={[styles.inputWrap, shown ? { borderColor: colors.danger } : null]}>
        <TextInput
          placeholderTextColor="#9AA5A2"
          keyboardType={number ? (number.decimals === 0 ? 'number-pad' : 'decimal-pad') : undefined}
          {...input}
          onBlur={(e) => {
            if (number) setChecked((c) => c ?? 'left');
            input.onBlur?.(e);
          }}
          style={styles.input}
        />
        {right}
      </View>
      {shown ? (
        <Txt variant="small" color={colors.danger} testID={input.testID ? `${input.testID}-error` : undefined}>
          {shown}
        </Txt>
      ) : hint && open ? (
        <Txt variant="small">{hint}</Txt>
      ) : null}
    </View>
  );
}

/** Amount typed as text, with the currency shown; read by the money rule of that currency unless `number` says otherwise. */
export function MoneyField({ currency = BASE_CURRENCY, ...rest }: FieldProps & { currency?: string }) {
  return (
    <Field
      keyboardType="decimal-pad"
      selectTextOnFocus
      number={moneyRule(currency || BASE_CURRENCY)}
      right={
        <Txt bold color={colors.muted} style={{ paddingRight: space.md }}>
          {currency}
        </Txt>
      }
      {...rest}
    />
  );
}

/** Minor units from typed text; null when empty or not a number. */
export function amountOf(text: string, currency: string = BASE_CURRENCY): number | null {
  return parseAmount(text, currency);
}

export function money(minor: number, currency: string = BASE_CURRENCY): string {
  const cents = Math.abs(minor) % 100 !== 0;
  return `${currency} ${formatAmount(minor, currency, { decimals: cents })}`;
}

export interface Choice<T extends string> {
  value: T;
  label: string;
}

/** Single-choice chips that wrap onto several lines when labels are long. */
/** `T` is taken from `value` / `onChange`, so a union-typed state setter can be passed directly. */
export function Chips<T extends string>({ value, options, onChange, label, testID, oneLine }: { value: T | null; options: Choice<NoInfer<T>>[]; onChange(v: T): void; label?: string; testID?: string; /** Keep the choices on one line that slides sideways, instead of wrapping. */ oneLine?: boolean }) {
  const chips = (
    <>
      {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable key={o.value} testID={testID ? `${testID}-${o.value}` : undefined} onPress={() => onChange(o.value)} style={[styles.chip, on && styles.chipOn]}>
              <Txt variant="small" bold={on} color={on ? colors.white : colors.text}>
                {o.label}
              </Txt>
            </Pressable>
          );
      })}
    </>
  );
  return (
    <View style={{ gap: 4 }}>
      {label ? <Txt variant="label">{label}</Txt> : null}
      {oneLine ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} testID={testID} contentContainerStyle={{ gap: space.sm, paddingRight: space.sm }}>
          {chips}
        </ScrollView>
      ) : (
        <View style={styles.chips} testID={testID}>
          {chips}
        </View>
      )}
    </View>
  );
}

export function ListItem({
  title,
  subtitle,
  right,
  rightSub,
  left,
  onPress,
  tone,
  subtitleTone,
  testID,
}: {
  title: string;
  subtitle?: string | null;
  /** 'warn' shows the subtitle in the warning colour. */
  subtitleTone?: 'warn';
  right?: string | null;
  rightSub?: string | null;
  left?: string;
  onPress?: () => void;
  tone?: 'danger' | 'ok' | 'muted';
  testID?: string;
}) {
  const color = tone === 'danger' ? colors.danger : tone === 'ok' ? colors.ok : tone === 'muted' ? colors.muted : colors.text;
  const body = (
    <View style={styles.listItem}>
      {left ? <Text style={{ fontSize: 24, marginRight: space.md }}>{left}</Text> : null}
      <View style={{ flex: 1 }}>
        <Txt bold style={tone === 'muted' ? { textDecorationLine: 'line-through', color: colors.muted } : undefined}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt variant="small" color={subtitleTone === 'warn' ? colors.warn : undefined} bold={subtitleTone === 'warn' ? true : undefined}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {right || rightSub ? (
        <View style={{ alignItems: 'flex-end', marginLeft: space.sm, maxWidth: '50%' }}>
          {right ? (
            <Txt bold color={color} style={{ textAlign: 'right' }}>
              {right}
            </Txt>
          ) : null}
          {rightSub ? <Txt variant="small" style={{ textAlign: 'right' }}>{rightSub}</Txt> : null}
        </View>
      ) : null}
    </View>
  );
  return onPress ? (
    <Pressable testID={testID} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {body}
    </Pressable>
  ) : (
    <View testID={testID}>{body}</View>
  );
}

/** A label on the left, a switch on the right: one decision per row. */
export function SwitchRow({ label, value, onChange, testID }: { label: string; value: boolean; onChange(v: boolean): void; testID?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 48 }}>
      <Txt bold style={{ flex: 1 }}>
        {label}
      </Txt>
      <Switch testID={testID} accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.white} />
    </View>
  );
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />;
}

/** The small "i" that opens an explanation. Screens stay short; the words are one tap away. */
function InfoDot({ open, onPress, label, testID }: { open: boolean; onPress(): void; label: string; testID?: string }) {
  return (
    <Pressable onPress={onPress} hitSlop={12} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open }} testID={testID} style={[styles.infoDot, open && { backgroundColor: colors.primary }]}>
      <Text style={{ fontSize: 12, fontWeight: '700', color: open ? colors.white : colors.primaryDark }}>i</Text>
    </Pressable>
  );
}

/** An explanation that stays folded behind an "i" until it is tapped. */
export function Info({ text, testID }: { text: string; testID?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 4, alignItems: 'flex-start' }}>
      <InfoDot open={open} onPress={() => setOpen(!open)} label={text} testID={testID} />
      {open ? <Txt variant="small">{text}</Txt> : null}
    </View>
  );
}

/** A big number with a plain-language label; the heart of the dashboard. The explanation opens on a tap. */
export function Stat({ label, value, sub, tone, style, testID }: { label: string; value: string; sub?: string | null; tone?: 'ok' | 'danger' | 'warn'; style?: StyleProp<ViewStyle>; testID?: string }) {
  const [open, setOpen] = useState(false);
  const color = tone === 'ok' ? colors.ok : tone === 'danger' ? colors.danger : tone === 'warn' ? colors.warn : colors.text;
  return (
    <View style={[{ flex: 1, minWidth: 140 }, style]} testID={testID}>
      <View style={styles.labelRow}>
        <Txt variant="label" style={{ flexShrink: 1 }}>
          {label}
        </Txt>
        {sub ? <InfoDot open={open} onPress={() => setOpen(!open)} label={sub} /> : null}
      </View>
      <Txt variant="big" color={color} adjustsFontSizeToFit numberOfLines={1}>
        {value}
      </Txt>
      {sub && open ? <Txt variant="small">{sub}</Txt> : null}
    </View>
  );
}

export function Banner({ text, tone = 'warn', action, onPress }: { text: string; tone?: 'warn' | 'danger' | 'ok'; action?: string; onPress?: () => void }) {
  const bg = { warn: colors.warnSoft, danger: colors.dangerSoft, ok: colors.okSoft }[tone];
  const fg = { warn: colors.warn, danger: colors.danger, ok: colors.ok }[tone];
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[styles.banner, { backgroundColor: bg }]}>
      <Txt color={fg} style={{ flex: 1 }}>
        {text}
      </Txt>
      {action ? (
        <Txt bold color={fg}>
          {action} ›
        </Txt>
      ) : null}
    </Pressable>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <View style={{ padding: space.xl, alignItems: 'center' }}>
      <Txt color={colors.muted} center>
        {text}
      </Txt>
    </View>
  );
}

/** A horizontal bar; the only "chart" the dashboard needs, with no chart library to ship. */
export function Bar({ value, max, color = colors.primary }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <View style={styles.barTrack}>
      <View style={{ width: `${pct}%`, backgroundColor: color, height: '100%', borderRadius: 4 }} />
    </View>
  );
}

/** Date as YYYY-MM-DD with one-tap day steppers: quick for "today / tomorrow", no native picker needed. */
export function DateField({ label, value, onChange, testID }: { label: string; value: string; onChange(v: string): void; testID?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? value;
  const step = (n: number) => {
    if (isDate(value)) {
      setText(null);
      onChange(addDays(value, n));
    }
  };
  return (
    <View style={{ gap: 4, flex: 1 }}>
      <Txt variant="label">{label}</Txt>
      <View style={styles.inputWrap}>
        <Pressable onPress={() => step(-1)} style={styles.stepper} accessibilityLabel="-1">
          <Txt variant="h2" color={colors.primaryDark}>
            −
          </Txt>
        </Pressable>
        <TextInput
          testID={testID}
          value={shown}
          onChangeText={(v) => {
            setText(v);
            if (isDate(v)) {
              onChange(v);
              setText(null);
            }
          }}
          onBlur={() => setText(null)}
          placeholder="YYYY-MM-DD"
          keyboardType="numbers-and-punctuation"
          style={[styles.input, { textAlign: 'center', paddingHorizontal: 0 }]}
        />
        <Pressable onPress={() => step(1)} style={styles.stepper} accessibilityLabel="+1">
          <Txt variant="h2" color={colors.primaryDark}>
            +
          </Txt>
        </Pressable>
      </View>
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', gap: space.md, flexWrap: 'wrap' }, style]}>{children}</View>;
}

export function Line({ label, value, bold, tone }: { label: string; value: string; bold?: boolean; tone?: 'danger' | 'ok' }) {
  return (
    <View style={[styles.rowBetween, { paddingVertical: 3 }]}>
      <Txt bold={bold} style={{ flex: 1, paddingRight: space.sm }}>
        {label}
      </Txt>
      <Txt bold={bold} color={tone === 'danger' ? colors.danger : tone === 'ok' ? colors.ok : colors.text} style={{ textAlign: 'right' }}>
        {value}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius, padding: space.lg, gap: space.sm, borderWidth: 1, borderColor: colors.border },
  footer: { padding: space.md, paddingHorizontal: space.lg, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border, gap: space.sm },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  btn: { minHeight: 48, paddingVertical: 10, paddingHorizontal: space.lg, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  inputWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 10, minHeight: 48 },
  input: { flex: 1, fontSize: 17, paddingHorizontal: space.md, paddingVertical: 10, color: colors.text, minWidth: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { paddingVertical: 8, paddingHorizontal: space.md, borderRadius: 20, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, minHeight: 40, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  listItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.sm, minHeight: 48 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: 10 },
  barTrack: { height: 8, backgroundColor: colors.border, borderRadius: 4, overflow: 'hidden' },
  stepper: { width: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
