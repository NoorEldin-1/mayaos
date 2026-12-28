import { forwardRef, InputHTMLAttributes, ReactNode, useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@hooks/useTranslation';

interface InputFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
    label: string;
    error?: string;
    hint?: string;
    className?: string;
    /** Optional element at the end of the label row (e.g. "Forgot password?"). */
    action?: ReactNode;
}

export const inputCls = (invalid?: string | boolean) =>
    cn(
        'h-11 w-full rounded-lg border bg-card px-4 text-body-sm text-carbon-900 outline-none transition-colors',
        'placeholder:text-carbon-400 focus:border-carbon-300 focus:ring-2 focus:ring-pulse-500/15',
        invalid ? 'border-error' : 'border-carbon-200',
    );

/**
 * MayaOS form field: label row (with optional action), input, error or hint.
 * Password inputs get a show/hide toggle.
 */
const InputField = forwardRef<HTMLInputElement, InputFieldProps>(
    ({ label, error, hint, className, id, action, type, ...rest }, ref) => {
        const { t } = useTranslation();
        const autoId  = useId();
        const inputId = id ?? `field-${rest.name ?? autoId}`;
        const [show, setShow] = useState(false);
        const isPassword = type === 'password';

        return (
            <div className={cn('w-full', className)}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label htmlFor={inputId} className="block text-caption font-semibold text-carbon-600">
                        {label}
                    </label>
                    {action}
                </div>
                <div className="relative">
                    <input
                        {...rest}
                        ref={ref}
                        id={inputId}
                        type={isPassword && show ? 'text' : type}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error || hint ? `${inputId}-msg` : undefined}
                        className={cn(inputCls(error), isPassword && 'pe-11')}
                    />
                    {isPassword && (
                        <button
                            type="button"
                            onClick={() => setShow(v => !v)}
                            aria-label={show ? t('auth.hidePassword') : t('auth.showPassword')}
                            className="absolute end-3 top-1/2 -translate-y-1/2 text-carbon-400 transition-colors hover:text-carbon-600"
                        >
                            {show ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                    )}
                </div>
                {error && <p id={`${inputId}-msg`} dir="auto" className="mt-1.5 text-caption text-error">{error}</p>}
                {!error && hint && <p id={`${inputId}-msg`} className="mt-1.5 text-caption text-carbon-500">{hint}</p>}
            </div>
        );
    },
);

InputField.displayName = 'InputField';
export default InputField;
