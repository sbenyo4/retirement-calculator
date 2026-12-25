import { useState } from 'react';
import { numberOr } from '../../utils/numberOr';

const MAX_AGE = 100;

/**
 * Age from which the pension interest rate applies to the savings.
 * `value` null = the plan's end age (`minAge`), which is also the earliest age allowed.
 */
export function RateStartAgeInput({ value, minAge, onChange, isLight, language }) {
    const isHe = language === 'he';
    // Text being typed; an age below the minimum stays a draft (e.g. "7" on the way to "70")
    const [draft, setDraft] = useState(null);
    const shown = Math.max(minAge, value ?? minAge);
    const textCls = isLight ? 'text-amber-600' : 'text-amber-400';

    const handleChange = (text) => {
        setDraft(text);
        const age = numberOr(text, null);
        if (age !== null && age >= minAge && age <= MAX_AGE) onChange(age > minAge ? age : null);
    };
    // Up and down keys move one whole year; the plan's end age itself may have a fraction (53.7 → 54 → 55)
    const handleKeyDown = (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const from = Math.min(MAX_AGE, Math.max(minAge, numberOr(draft, shown)));
        const next = e.key === 'ArrowUp' ? Math.min(MAX_AGE, Math.floor(from) + 1) : Math.max(minAge, Math.ceil(from) - 1);
        setDraft(null);
        onChange(next > minAge ? next : null);
    };
    const handleBlur = () => {
        if (draft === null) return;
        const age = Math.min(MAX_AGE, numberOr(draft, minAge));
        onChange(age > minAge ? age : null);
        setDraft(null);
    };

    return (
        <label className="flex items-center gap-1">
            <span className={`text-[10px] whitespace-nowrap ${textCls}`}>{isHe ? 'מגיל' : 'from age'}</span>
            <input
                type="number"
                data-testid="pension-rate-start-age"
                aria-label={isHe ? 'הגיל שממנו ריבית הפנסיה חלה על החיסכון' : 'Age from which the pension rate applies to the savings'}
                value={draft ?? shown}
                onChange={(e) => handleChange(e.target.value)}
                onKeyDown={handleKeyDown}
                onBlur={handleBlur}
                min={minAge}
                max={MAX_AGE}
                step="1"
                className={`w-12 px-1 py-0 rounded text-xs text-center no-spinner bg-transparent font-bold border ${isLight ? 'text-amber-800 border-amber-200' : 'text-amber-300 border-amber-500/30'}`}
            />
        </label>
    );
}
