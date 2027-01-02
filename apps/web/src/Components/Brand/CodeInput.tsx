import { useId, useState } from 'react';
import { cn } from '@/lib/utils';

interface Props {
    label: string;
    name: string;
    value: string;
    onChange: (code: string) => void;
    error?: string;
    autoFocus?: boolean;
    required?: boolean;
    autoComplete?: string;
}
const LONG = 6;

/** A code of six numbers. One field is under the six boxes, so pasting, the keyboard of a phone and password managers all work. */
export default function CodeInput({ label, name, value, onChange, error, ...rest }: Props) {
    const id = useId();
    const [on, setOn] = useState(false);
    const at = Math.min(value.length, LONG - 1);
    return (
        <div>
            <label htmlFor={id} className="mb-1.5 block text-caption font-semibold text-carbon-600">{label}</label>
            <div dir="ltr" className="relative">
                <input
                    {...rest} id={id} name={name} type="text" inputMode="numeric" value={value}
                    onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, LONG))}
                    onFocus={() => setOn(true)} onBlur={() => setOn(false)}
                    aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-msg` : undefined}
                    className="absolute inset-0 z-10 size-full cursor-text opacity-0"
                />
                <div aria-hidden className="grid grid-cols-6 gap-2">{Array.from({ length: LONG }, (_, i) => (
                    <span key={i} className={cn('grid h-14 place-items-center rounded-xl border bg-card font-display text-2xl font-semibold tabular-nums text-carbon-900 transition-colors', error ? 'border-error' : value[i] ? 'border-carbon-400' : 'border-carbon-200', on && i === at && 'border-blaze-400 ring-2 ring-blaze-400/40')}>{value[i]}</span>
                ))}</div>
            </div>
            {error && <p id={`${id}-msg`} dir="auto" className="mt-1.5 text-caption text-error">{error}</p>}
        </div>
    );
}
