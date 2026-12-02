import React from 'react';
import { Wallet } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

/**
 * Pension Income Button - placed in toolbar (extracted so PensionIncomeModal + xlsx can be lazy-loaded)
 */
export function PensionIncomeButton({ onClick, t, disabled = false }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';

    return (
        <button
            onClick={onClick}
            disabled={disabled}
            title={t('pensionIncomeBtn') || 'Pension Income'}
            className={`p-2 rounded-lg transition-all flex items-center gap-1.5 text-xs font-medium
                ${disabled
                    ? 'opacity-40 cursor-not-allowed'
                    : isLight
                        ? 'bg-white border border-slate-200 text-slate-700 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700 shadow-sm'
                        : 'bg-indigo-600/20 border border-indigo-500/30 text-indigo-300 hover:bg-indigo-600/40 hover:text-indigo-200'
                }`}
        >
            <Wallet size={14} />
            <span className="hidden sm:inline">{t('pensionIncomeBtn') || 'פנסיה'}</span>
        </button>
    );
}
