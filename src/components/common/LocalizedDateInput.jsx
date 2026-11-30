import { useRef } from 'react';
import { Calendar } from 'lucide-react';
import { formatDisplayDate, normalizeDateToISO } from '../../utils/dateUtils';

/**
 * Language-aware date input wrapper over native <input type="date">.
 * Always displays DD/MM/YYYY in Hebrew and MM/DD/YYYY in English regardless of
 * the browser's OS locale (fixing Chromium's en-US mm/dd/yyyy display in Hebrew mode),
 * while opening the native calendar picker on click.
 */
export function LocalizedDateInput({
    value,
    onChange,
    language = 'he',
    placeholder,
    className = '',
    disabled = false,
    name,
    showIcon = true,
    isLight = false,
}) {
    const inputRef = useRef(null);
    const isoValue = normalizeDateToISO(value);
    const displayText = isoValue
        ? formatDisplayDate(isoValue, language)
        : (placeholder || (language === 'he' ? 'יום/חודש/שנה' : 'MM/DD/YYYY'));

    const openPicker = () => {
        if (disabled || !inputRef.current) return;
        try {
            if (typeof inputRef.current.showPicker === 'function') {
                inputRef.current.showPicker();
            } else {
                inputRef.current.focus();
                inputRef.current.click();
            }
        } catch {
            inputRef.current.focus();
            inputRef.current.click();
        }
    };

    return (
        <div
            role="button"
            tabIndex={disabled ? -1 : 0}
            onClick={openPicker}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openPicker();
                }
            }}
            className={`relative flex min-w-0 items-center justify-between gap-1.5 cursor-pointer select-none overflow-hidden ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className}`}
        >
            <span
                dir="ltr"
                className={`tabular-nums whitespace-nowrap leading-normal ${isoValue ? '' : (isLight ? 'text-gray-400' : 'text-gray-500')}`}
            >
                {displayText}
            </span>
            {showIcon && (
                <Calendar size={12} className={`shrink-0 ${isLight ? 'text-slate-500' : 'text-gray-400'}`} />
            )}
            <input
                ref={inputRef}
                type="date"
                name={name}
                value={isoValue}
                disabled={disabled}
                onChange={(e) => onChange?.(e.target.value, e)}
                tabIndex={-1}
                aria-label={name || 'date'}
                className="localized-date-native pointer-events-none opacity-0"
                style={{
                    position: 'absolute',
                    width: '1px',
                    height: '1px',
                    padding: 0,
                    margin: 0,
                    border: 0,
                    overflow: 'hidden',
                    clip: 'rect(0, 0, 0, 0)',
                }}
            />
        </div>
    );
}
