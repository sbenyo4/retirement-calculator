import React from 'react';
import { ShoppingBasket } from 'lucide-react';
import { useDisplayPref } from '../../utils/displayPrefs';
import { isNominalModel } from '../../utils/calculator';
import { canShowPurchasingPower } from '../../utils/valueView';

/**
 * Switch between amounts as the account will show them and today's purchasing power.
 * Shared (and saved) across screens. Shown only when the inflation rate in the parameters is above 0.
 * keepPlace = stay in place, disabled and with the reason, when there is nothing to convert.
 * variant 'icon' = icon only, 'pill' = icon + short label (label hidden on small screens).
 */
export function ValueViewToggle({ inputs, language = 'he', isLight, variant = 'icon', keepPlace = false, className = '' }) {
    const [valueView, setValueView] = useDisplayPref('valueView');
    const available = canShowPurchasingPower(inputs);
    if (!available && !keepPlace) return null;
    const isHe = language === 'he';
    const active = available && valueView === 'today';
    const rate = parseFloat(inputs?.inflationRate) || 0;
    const unavailableLabel = isNominalModel(inputs)
        ? (isHe ? 'לא הוגדרה אינפלציה בפרופיל הזה, ולכן אין מה להמיר' : 'This profile has no inflation rate, so there is nothing to convert')
        : (isHe ? 'הסכומים בפרופיל הזה כבר מחושבים בכוח קנייה של היום' : "This profile is already calculated in today's purchasing power");
    const label = !available ? unavailableLabel : isHe
        ? (active
            ? `מוצג בכוח קנייה של היום (אינפלציה ${rate}%). לחץ להצגת הסכומים בחשבון`
            : `הצג בכוח קנייה של היום (אינפלציה ${rate}%)`)
        : (active
            ? `Showing today's purchasing power (${rate}% inflation). Click for account amounts`
            : `Show in today's purchasing power (${rate}% inflation)`);
    const colors = active
        ? (isLight ? 'text-amber-700 bg-amber-100 border-amber-300' : 'text-amber-300 bg-amber-500/20 border-amber-400/40')
        : (isLight ? 'text-slate-500 bg-white/60 border-slate-200 hover:text-slate-700 hover:bg-slate-100' : 'text-gray-400 bg-white/5 border-white/10 hover:text-gray-200 hover:bg-white/10');
    return (
        <button
            type="button"
            onClick={() => setValueView(active ? 'account' : 'today')}
            disabled={!available}
            aria-pressed={active}
            aria-label={label}
            title={label}
            data-testid="value-view-toggle"
            className={`inline-flex items-center gap-1 rounded-md border transition-colors shrink-0 print:hidden disabled:opacity-50 disabled:cursor-not-allowed ${variant === 'pill' ? 'px-2.5 py-1 text-xs font-medium whitespace-nowrap' : 'p-1'} ${colors} ${className}`}
        >
            <ShoppingBasket size={13} />
            {variant === 'pill' && <span className="hidden sm:inline">{isHe ? 'כוח קנייה' : 'Buying power'}</span>}
        </button>
    );
}

export default ValueViewToggle;
