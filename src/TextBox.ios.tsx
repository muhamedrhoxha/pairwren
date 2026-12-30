import React, { useImperativeHandle, useRef } from 'react';
import { TextInput, TextInputInstance, TextInputProps } from 'react-native';

/**
 * With `value`, React Native on iPhone writes the text back after every letter. Letters typed in the meantime are lost, so a name
 * could be saved with some missing. Here the field keeps its own text and only reports it. It must never get text that changes while
 * someone types: not as `value`, and not as `defaultValue` either.
 * When the app itself changes the text (a suggestion, the clear button), a new field takes its place with that text.
 */
export function TextBox({ value, onChangeText, autoFocus, ref, ...p }: TextInputProps & { value: string; ref?: React.Ref<TextInputInstance> }) {
  const input = useRef<TextInputInstance>(null);
  const now = useRef({ text: value, start: value, field: 0, focus: autoFocus });
  if (value !== now.current.text) now.current = { text: value, start: value, field: now.current.field + 1, focus: input.current?.isFocused() ?? false };
  useImperativeHandle(ref, () => input.current!);
  return (
    <TextInput {...p} key={now.current.field} ref={input} defaultValue={now.current.start} autoFocus={now.current.focus}
      onChangeText={(text) => { now.current.text = text; onChangeText?.(text); }} />
  );
}
