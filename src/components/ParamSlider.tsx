import { useState, useEffect, useRef } from 'react';

function formatValue(value: number, step: number): string {
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return value.toFixed(decimals);
}

export function ParamSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  onAdjustStart,
  onAdjustEnd,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
  onAdjustStart?: () => void;
  onAdjustEnd?: () => void;
}) {
  const [editText, setEditText] = useState(formatValue(value, step));
  const [isFocused, setIsFocused] = useState(false);
  const lastCommittedRef = useRef(value);

  // Sync editText with external value changes (but not while user is editing)
  useEffect(() => {
    if (!isFocused) {
      setEditText(formatValue(value, step));
      lastCommittedRef.current = value;
    }
  }, [value, step, isFocused]);

  const commitValue = (text: string) => {
    const parsed = parseFloat(text);
    if (isNaN(parsed)) {
      // Invalid: revert
      setEditText(formatValue(lastCommittedRef.current, step));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    onChange(clamped);
    lastCommittedRef.current = clamped;
    setEditText(formatValue(clamped, step));
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(true);
    e.target.select();
  };

  const handleBlur = () => {
    setIsFocused(false);
    commitValue(editText);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      commitValue(editText);
      (e.target as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      setEditText(formatValue(lastCommittedRef.current, step));
      (e.target as HTMLInputElement).blur();
    }
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: '12px',
          marginBottom: '2px',
        }}
      >
        <span>{label}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
          <input
            type="text"
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            style={{
              width: '50px',
              textAlign: 'right',
              fontWeight: 600,
              fontSize: '12px',
              border: isFocused ? '1px solid #1976d2' : '1px solid transparent',
              borderRadius: '3px',
              padding: '1px 4px',
              outline: 'none',
              backgroundColor: isFocused ? '#fff' : 'transparent',
            }}
          />
          <span style={{ fontWeight: 600, fontSize: '12px' }}>{unit}</span>
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onPointerDown={onAdjustStart}
        onPointerUp={onAdjustEnd}
        onPointerCancel={onAdjustEnd}
        style={{ width: '100%', margin: 0 }}
      />
    </div>
  );
}
