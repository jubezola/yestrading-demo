import { useState, type InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number | null;
  onValue: (v: number | null) => void;
  /** Casas decimais ao exibir (fora do foco). */
  decimals?: number;
};

/** Lê "0,5", "0.5" ou "1.234,5" (pt-BR) como número; null se vazio ou inválido. */
export function parseDecimal(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^-?\d*\.?\d*$/.test(normalized) || normalized === '.' || normalized === '-') return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/**
 * Campo decimal: guarda o texto digitado enquanto tem foco (não perde "0," nem "50,"),
 * aceita vírgula ou ponto e só repassa números válidos. Fora do foco, mostra o valor formatado.
 */
export function DecimalInput({ value, onValue, decimals, onFocus, onBlur, ...rest }: Props) {
  const [text, setText] = useState<string | null>(null);
  const shown =
    text ??
    (value === null
      ? ''
      : value.toLocaleString('pt-BR', {
          useGrouping: false,
          ...(decimals !== undefined
            ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
            : { maximumFractionDigits: 6 }),
        }));
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={shown}
      onFocus={(e) => {
        setText(shown);
        onFocus?.(e);
      }}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') onValue(null);
        else {
          const n = parseDecimal(t);
          if (n !== null) onValue(n);
        }
      }}
      onBlur={(e) => {
        setText(null);
        onBlur?.(e);
      }}
    />
  );
}
