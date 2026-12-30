import React, { createContext, useContext } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInputInstance, TextInputProps, useColorScheme, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from './strings';
import { TextBox } from './TextBox';

const light = { bg: '#FFFFFF', card: '#EFF3F2', ink: '#10201F', dim: '#536664', line: '#D5DEDC', field: '#0E3B43', onField: '#FFFFFF', onFieldDim: '#B9D0D0', in: '#11714F', out: '#B53A1E', onTone: '#FFFFFF', chosen: '#0E3B43', onChosen: '#FFFFFF' };
const dark: typeof light = { bg: '#0B1617', card: '#16282A', ink: '#EAF2F1', dim: '#9DB2B0', line: '#294043', field: '#0E3B43', onField: '#FFFFFF', onFieldDim: '#B9D0D0', in: '#5CCB9F', out: '#FF9478', onTone: '#0B1617', chosen: '#B9D0D0', onChosen: '#0B1617' };
export const useTheme = () => (useColorScheme() === 'dark' ? dark : light);
export const nums = { fontVariant: ['tabular-nums' as const] };
export const MAX = 560;

export function T({ size = 16, w = '400', dim, color, style, ...p }: any) {
  const c = useTheme();
  return <Text {...p} style={[{ fontSize: size, fontWeight: w, color: color ?? (dim ? c.dim : c.ink) }, style]} />;
}

export function Button({ label, onPress, tone = 'field', busy, flex }: { label: string; onPress: () => void; tone?: 'field' | 'in' | 'out' | 'plain'; busy?: boolean; flex?: boolean }) {
  const c = useTheme();
  const bg = tone === 'plain' ? c.card : c[tone];
  const fg = tone === 'plain' ? c.ink : tone === 'field' ? c.onField : c.onTone;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={busy} onPress={onPress}
      style={({ pressed }) => [s.button, { backgroundColor: bg, opacity: pressed || busy ? 0.7 : 1 }, flex && { flex: 1 }]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{label}</Text>}
    </Pressable>
  );
}

/** Opens a page in the browser. */
export const WebLink = ({ label, page }: { label: string; page: string }) => (
  <Pressable accessibilityRole="link" accessibilityLabel={label} onPress={() => { Linking.openURL(page).catch(() => {}); }}
    style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
    <T size={15} dim style={{ textDecorationLine: 'underline' }}>{label}</T>
  </Pressable>
);

/** Both stores want the privacy policy inside the app. */
export const PrivacyLink = () => <WebLink label={t.privacy} page={t.privacyPage} />;

/** A small choice. on: chosen. */
export function Chip({ label, on, radio, onPress }: { label: string; on?: boolean; radio?: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole={radio ? 'radio' : 'button'} accessibilityState={radio ? { checked: !!on } : undefined}
      style={({ pressed }) => ({ minHeight: 44, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: 16, borderRadius: 22, backgroundColor: on ? c.chosen : c.card, opacity: pressed ? 0.7 : 1 })}>
      <T w="600" numberOfLines={1} color={on ? c.onChosen : c.ink}>{label}</T>
    </Pressable>
  );
}

export function Field({ label, big, ...p }: TextInputProps & { label: string; value: string; big?: boolean; ref?: React.Ref<TextInputInstance> }) {
  const c = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T size={14} dim>{label}</T>
      <TextBox accessibilityLabel={label} placeholderTextColor={c.dim} {...p}
        style={[s.input, { color: c.ink, backgroundColor: c.card, borderColor: c.line }, big && { fontSize: 32, fontWeight: '700', minHeight: 64 }, big && nums]} />
    </View>
  );
}

export const Notice = ({ text }: { text: string }) => {
  const c = useTheme();
  return text ? <View accessibilityRole="alert" style={[s.notice, { borderColor: c.out }]}><T size={15}>{text}</T></View> : null;
};

/** True while the app is locked. The screens stay, so nothing typed is lost, but they must not show or react. */
export const Covered = createContext(false);

export function Sheet({ title, close, onClose, children }: { title: string; close: string; onClose: () => void; children: React.ReactNode }) {
  const c = useTheme();
  const pad = useSafeAreaInsets();
  return (
    <Modal visible={!useContext(Covered)} transparent animationType="slide" onRequestClose={onClose}>
      {/* Not 'height': it resizes the view it measures, and on Android the sheet then jumps up and down without end. */}
      <KeyboardAvoidingView behavior="padding" style={s.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel={close} />
        <View style={[s.sheet, { backgroundColor: c.bg, maxHeight: '90%' }]}>
          <View style={s.sheetHead}>
            <T size={20} w="700" style={{ flex: 1 }}>{title}</T>
            <Pressable onPress={onClose} hitSlop={8} style={s.close} accessibilityRole="button"><T w="600">{close}</T></Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 16, padding: 20, paddingTop: 4, paddingBottom: 20 + pad.bottom }}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  button: { minHeight: 52, borderRadius: 14, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 50, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontSize: 17 },
  notice: { borderWidth: 1.5, borderRadius: 12, padding: 12 },
  backdrop: { flex: 1, backgroundColor: 'rgba(5,20,22,0.55)' },
  sheet: { width: '100%', maxWidth: MAX, alignSelf: 'center', borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 14, paddingBottom: 8 },
  close: { minHeight: 44, justifyContent: 'center' },
});
