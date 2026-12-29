// The date picker is native. The web build only runs the demo, so a text field is enough.
import React, { useState } from 'react';
import type { DateFieldProps } from './DateField';
import { formatDate, parseDate } from './format';
import { Field } from './ui';
export function DateField({ label, value, onChange, empty }: DateFieldProps) {
  const [text, setText] = useState<string | null>(null);
  return <Field label={label} placeholder={empty} value={text ?? (value === null ? '' : formatDate(value))}
    onChangeText={(s) => { setText(s); onChange(parseDate(s)); }} onBlur={() => setText(null)} />;
}
