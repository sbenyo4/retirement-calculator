import React from 'react';
import { createPortal } from 'react-dom';
import { X, Table } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';

// Button to open the amortization table modal
export function AmortizationTableButton({ onClick, t }) {
    return (
        <button
            onClick={onClick}
            className="px-3 py-1.5 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white text-xs font-medium rounded-lg transition-all flex items-center gap-1.5 shadow-lg"
            title={t('showYearlyProgress') || 'Year-by-Year Progress'}
        >
            <Table size={14} />
        </button>
    );
}

// Modal component for the amortization table
export function AmortizationTableModal({ isOpen, onClose, history, t, language }) {
    const themeContext = useTheme();
    // Fallback: check document class if context theme is undefined
    const theme = themeContext?.theme || (document.documentElement.classList.contains('light') ? 'light' : 'dark');
    const isLight = theme === 'light';
    const { dragStyle, overlayStyle, onDragMouseDown } = useDraggable(isOpen, { constrainToViewport: true, viewportMargin: 16, onEscape: onClose });

    if (!isOpen || !history || history.length === 0) return null;

    const formatCurrency = (value) => {
        const num = parseFloat(value);
        if (isNaN(num)) return '-';
        const sign = num < 0 ? '-' : '';
        const formatted = Math.abs(num).toLocaleString(language === 'he' ? 'he-IL' : 'en-US', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        });
        const currency = language === 'he' ? '₪' : '$';
        return language === 'he' ? `${sign}${formatted}\u00A0${currency}` : `${sign}${currency}${formatted}`;
    };

    // Calculate yearly data with accurate period contributions, withdrawals, and interest earned
    const yearlyData = history.map((point, idx) => {
        const prevBalance = idx > 0 ? history[idx - 1].balance : 0;
        const contribution = point.contribution || 0;
        const withdrawal = point.yearlyGrossWithdrawal ?? point.withdrawal ?? 0;
        const interest = idx > 0
            ? (point.interestEarned !== undefined
                ? point.interestEarned
                : (point.balance - prevBalance - contribution + withdrawal + (point.safeRefillTax || 0)))
            : 0;

        return {
            age: point.age,
            year: point.calendarYear ?? (new Date().getFullYear() + idx),
            balance: point.balance,
            contribution: contribution,
            withdrawal: withdrawal,
            interest: interest,
            phase: point.phase
        };
    });

    // Theme-aware styling
    const modalBg = theme === 'light' ? 'bg-white' : 'bg-gradient-to-br from-gray-900 to-blue-950';
    const borderColor = theme === 'light' ? 'border-slate-200' : 'border-white/15';
    const headerBorder = theme === 'light' ? 'border-slate-200' : 'border-white/10';
    const textColor = theme === 'light' ? 'text-slate-800' : 'text-white';
    const subTextColor = theme === 'light' ? 'text-slate-500' : 'text-gray-400';
    const tableBg = theme === 'light' ? 'bg-white' : 'bg-slate-900/60';
    const tableHeaderBg = theme === 'light' ? 'bg-slate-50' : 'bg-slate-800/95';

    // Dynamic color classes based on theme
    const balanceColor = (isNegative) => {
        if (theme === 'light') {
            return isNegative ? 'text-red-600' : 'text-green-600';
        }
        return isNegative ? 'text-red-400' : 'text-green-400';
    };
    const contributionColor = theme === 'light' ? 'text-blue-600' : 'text-blue-400';
    const withdrawalColor = theme === 'light' ? 'text-orange-600' : 'text-orange-400';
    const interestColor = (isNegative) => {
        if (theme === 'light') {
            return isNegative ? 'text-red-600' : 'text-emerald-600';
        }
        return isNegative ? 'text-red-400' : 'text-emerald-400';
    };

    return createPortal(
        <div className="fixed inset-0 flex items-center justify-center p-4" style={overlayStyle} dir={language === 'he' ? 'rtl' : 'ltr'}>
            {/* Backdrop */}
            <div
                className="absolute inset-0 backdrop-blur-sm bg-black/55"
                onClick={onClose}
            />

            {/* Modal */}
            <div data-draggable-modal style={dragStyle} className={`relative ${modalBg} border ${borderColor} rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden`}>
                {/* Header */}
                <div onMouseDown={onDragMouseDown} className={`flex items-center justify-between p-4 border-b cursor-grab active:cursor-grabbing select-none ${headerBorder}`}>
                    <h2 className={`text-lg font-bold flex items-center gap-2 ${textColor}`}>
                        <Table size={18} className="text-blue-500 shrink-0" />
                        <span>{t('showYearlyProgress') || 'Year-by-Year Progress'}</span>
                    </h2>
                    <button
                        onClick={onClose}
                        className={`p-1 rounded-lg hover:bg-gray-500/20 transition-colors ${subTextColor}`}
                        aria-label="Close"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Table Content - Direction inverted on container to control scrollbar side as requested */}
                {/* Hebrew: container LTR (scroll right), table RTL. English: container RTL (scroll left), table LTR */}
                <div
                    className="max-h-[70vh] overflow-y-auto overflow-x-auto custom-scrollbar px-4 pb-4"
                    dir="ltr"
                >
                    <table
                        className={`w-full text-sm ${tableBg} rounded-b-lg`}
                        dir={language === 'he' ? 'rtl' : 'ltr'}
                    >
                        <thead className={`sticky top-0 z-10 ${tableHeaderBg}`}>
                            <tr>
                                <th className={`p-3 text-center text-xs font-semibold ${subTextColor}`}>{t('age') || 'Age'}</th>
                                <th className={`p-3 text-center text-xs font-semibold ${subTextColor}`}>{t('year') || 'Year'}</th>
                                <th className={`p-3 text-right text-xs font-semibold ${subTextColor}`}>{t('balance') || 'Balance'}</th>
                                <th className={`p-3 text-right text-xs font-semibold ${subTextColor}`}>{t('contributionHeader') || 'Contrib.'}</th>
                                <th className={`p-3 text-right text-xs font-semibold ${subTextColor}`}>{t('withdrawalHeader') || 'Withdr.'}</th>
                                <th className={`p-3 text-right text-xs font-semibold ${subTextColor}`}>{t('interestEarned') || 'Interest'}</th>
                            </tr>
                        </thead>
                        <tbody className={`divide-y ${theme === 'light' ? 'divide-gray-100' : 'divide-gray-700'}`}>
                            {yearlyData.map((row, idx) => {
                                return (
                                    <tr
                                        key={idx}
                                        className={`hover:bg-gray-500/10 ${(row.phase === 'decumulation' || row.phase === 'withdrawal') ? (isLight ? 'bg-orange-50' : 'bg-orange-500/5') : ''} amortization-row`}
                                    >
                                        <td className={`p-3 text-center amortization-cell-age ${isLight ? 'text-gray-800' : 'text-gray-200'}`}>{row.age.toFixed(0)}</td>
                                        <td className={`p-3 text-center amortization-cell-year ${isLight ? 'text-gray-500' : 'text-gray-400'}`}>{row.year}</td>
                                        <td className={`p-3 text-right font-medium whitespace-nowrap amortization-cell-balance ${balanceColor(row.balance < 0)}`}>
                                            {formatCurrency(row.balance)}
                                        </td>
                                        <td className={`p-3 text-right whitespace-nowrap amortization-cell-contribution ${contributionColor}`}>
                                            {row.contribution > 0 ? formatCurrency(row.contribution) : '-'}
                                        </td>
                                        <td className={`p-3 text-right whitespace-nowrap amortization-cell-withdrawal ${withdrawalColor}`}>
                                            {row.withdrawal > 0 ? formatCurrency(row.withdrawal) : '-'}
                                        </td>
                                        <td className={`p-3 text-right whitespace-nowrap amortization-cell-interest ${interestColor(row.interest < 0)}`}>
                                            {formatCurrency(row.interest)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>,
        document.body
    );
}

// Keep the original component for backward compatibility
export function AmortizationTable({ history, t, language }) {
    // This is now a wrapper that just renders the table inline
    // For the modal version, use AmortizationTableModal instead
    const [isExpanded, setIsExpanded] = React.useState(false);

    if (!history || history.length === 0) return null;

    const formatCurrency = (value) => {
        const num = parseFloat(value);
        if (isNaN(num)) return '-';
        const sign = num < 0 ? '-' : '';
        const formatted = Math.abs(num).toLocaleString(language === 'he' ? 'he-IL' : 'en-US', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        });
        const currency = language === 'he' ? '₪' : '$';
        return language === 'he' ? `${sign}${formatted}\u00A0${currency}` : `${sign}${currency}${formatted}`;
    };

    const yearlyData = history.map((point, idx) => {
        const prevBalance = idx > 0 ? history[idx - 1].balance : 0;
        const contribution = point.contribution || 0;
        const withdrawal = point.yearlyGrossWithdrawal ?? point.withdrawal ?? 0;
        const interest = idx > 0
            ? (point.interestEarned !== undefined
                ? point.interestEarned
                : (point.balance - prevBalance - contribution + withdrawal + (point.safeRefillTax || 0)))
            : 0;

        return {
            age: point.age,
            year: point.calendarYear ?? (new Date().getFullYear() + idx),
            balance: point.balance,
            contribution: contribution,
            withdrawal: withdrawal,
            interest: interest,
            phase: point.phase
        };
    });

    return (
        <div className="bg-white/5 rounded-xl border border-white/10 overflow-hidden">
            <button
                onClick={() => setIsExpanded(!isExpanded)}
                className="w-full p-3 flex items-center justify-between hover:bg-white/5 transition-colors"
            >
                <span className="text-sm font-medium text-gray-300">
                    {t('showYearlyProgress') || 'Year-by-Year Progress'}
                </span>
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className={`h-5 w-5 text-gray-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                    viewBox="0 0 20 20"
                    fill="currentColor"
                >
                    <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
            </button>

            {isExpanded && (
                    <div className="max-h-80 overflow-y-auto custom-scrollbar scrollbar-right border-t border-white/10">
                        <table className="w-full text-sm">
                            <thead className="bg-slate-900 sticky top-0 z-10">
                                <tr>
                                    <th className="p-2 text-left text-xs font-medium text-gray-400">{t('age') || 'Age'}</th>
                                    <th className="p-2 text-left text-xs font-medium text-gray-400">{t('year') || 'Year'}</th>
                                    <th className="p-2 text-right text-xs font-medium text-gray-400">{t('balance') || 'Balance'}</th>
                                    <th className="p-2 text-right text-xs font-medium text-gray-400">{t('contributionHeader') || 'Contrib.'}</th>
                                    <th className="p-2 text-right text-xs font-medium text-gray-400">{t('withdrawalHeader') || 'Withdr.'}</th>
                                    <th className="p-2 text-right text-xs font-medium text-gray-400">{t('interestEarned') || 'Interest'}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-white/5">
                                {yearlyData.map((row, idx) => (
                                    <tr
                                        key={idx}
                                        className={`hover:bg-white/5 ${(row.phase === 'decumulation' || row.phase === 'withdrawal') ? 'bg-orange-500/5' : ''}`}
                                    >
                                        <td className="p-2 text-gray-300">{row.age.toFixed(0)}</td>
                                        <td className="p-2 text-gray-400">{row.year}</td>
                                        <td className={`p-2 text-right font-medium whitespace-nowrap ${row.balance < 0 ? 'text-red-400' : 'text-green-400'}`}>
                                            {formatCurrency(row.balance)}
                                        </td>
                                        <td className="p-2 text-right text-blue-400 whitespace-nowrap">
                                            {row.contribution > 0 ? formatCurrency(row.contribution) : '-'}
                                        </td>
                                        <td className="p-2 text-right text-orange-400 whitespace-nowrap">
                                            {row.withdrawal > 0 ? formatCurrency(row.withdrawal) : '-'}
                                        </td>
                                        <td className={`p-2 text-right whitespace-nowrap ${row.interest >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                            {formatCurrency(row.interest)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
            )}
                </div>
            );
}
