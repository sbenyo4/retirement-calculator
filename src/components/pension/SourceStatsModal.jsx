import { useState, useEffect } from 'react';
import ReactDOM from 'react-dom';
import { Bar } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip, Legend } from 'chart.js';
import ChartDataLabels from 'chartjs-plugin-datalabels';
import { useDraggable } from '../../hooks/useDraggable';
import { formatCurrency as formatCurrencyUtil } from '../../utils/formatters';
import { X } from 'lucide-react';
import { projectCurrentPensionSource, showSourceInView } from '../../utils/pensionCalculator';
import { CustomSelect } from '../common/CustomSelect';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);
export function SourceStatsModal({ source, sources = [], currentAge, defaultStartAge, defaultReturnRate, pensionView, language, isLight, onSelectSource, onClose }) {
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(true, { constrainToViewport: true, onEscape: onClose });
    const formatCurrency = (val) => formatCurrencyUtil(val, language);
    // Compute each source's own effective target age — falls back to global only when the source has no explicit startAge
    const effectiveStartAge = parseFloat(source.startAge) || defaultStartAge;
    const project = (item) => showSourceInView(projectCurrentPensionSource(item, currentAge, effectiveStartAge, defaultReturnRate), pensionView);
    const baseProjection = project({ ...source, startAge: effectiveStartAge });
    const baseRate = Number(baseProjection.appliedReturnRate ?? defaultReturnRate) || 0;
    const [rateStep, setRateStep] = useState(1);
    const [rateMin, setRateMin] = useState(() => Math.round((baseRate - 4) * 10) / 10);
    const [rateMax, setRateMax] = useState(() => Math.round((baseRate + 4) * 10) / 10);
    const [activeMetric, setActiveMetric] = useState('balance');
    const baseCoefficient = baseProjection.appliedCoefficient || baseProjection.providentAnnuityCoefficient || 240;
    const coefficients = [...new Set([180, 200, 220, baseCoefficient, 240, 260, 280]
        .map(coefficient => Math.round(Number(coefficient))))]
        .filter(coefficient => coefficient > 0)
        .sort((a, b) => a - b);
    const displayName = language === 'he' ? source.name : (source.nameEn || source.name);
    const hasManualCoefficient = parseFloat(source.currentAsset?.coefficient) > 0;
    const showCoefficientSensitivity = source.currentAsset?.kind === 'pension' && !hasManualCoefficient;
    const statsSources = sources.filter(item => item.currentAsset);
    const isBaseRate = (rate) => Math.abs(Number(rate) - Number(baseProjection.appliedReturnRate ?? baseRate)) < 0.0001;
    const isBaseCoefficient = (coefficient) => Math.abs(Number(coefficient) - Number(baseProjection.appliedCoefficient ?? baseCoefficient)) < 0.0001;

    useEffect(() => {
        setRateMin(Math.round((baseRate - 4) * 10) / 10);
        setRateMax(Math.round((baseRate + 4) * 10) / 10);
        setRateStep(1);
        setActiveMetric('balance');
    }, [source.id, baseRate, effectiveStartAge]);

    const rates = (() => {
        const step = Math.max(0.1, Number(rateStep) || 1);
        const min = Math.min(Number(rateMin), Number(rateMax));
        const max = Math.max(Number(rateMin), Number(rateMax));
        const values = [];
        for (let value = min; value <= max + 0.0001 && values.length < 17; value += step) {
            values.push(Math.round(value * 10) / 10);
        }
        values.push(Math.round(baseRate * 10) / 10);
        return [...new Set(values)].sort((a, b) => a - b);
    })();

    const projectWith = (returnRate, coefficient) => project({
        ...source,
        startAge: effectiveStartAge,
        currentAsset: {
            ...source.currentAsset,
            returnRate,
            ...(coefficient ? { coefficient } : {})
        }
    });
    const formatCompact = (value) => {
        const amount = Math.abs(Number(value) || 0);
        const prefix = language === 'he' ? '₪' : '$';
        if (amount >= 1000000) return `${prefix}${(Number(value) / 1000000).toFixed(amount >= 10000000 ? 1 : 2)}M`;
        if (amount >= 1000) return `${prefix}${Math.round(Number(value) / 1000)}K`;
        return `${prefix}${Math.round(Number(value)).toLocaleString()}`;
    };
    const rateRows = rates.map(rate => ({ rate, projected: projectWith(rate) }));
    const textColor = isLight ? '#475569' : '#cbd5e1';
    const gridColor = isLight ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.18)';
    const chartLabelColor = isLight ? '#334155' : '#cbd5e1';
    const makeBarData = (rows, label, valueGetter, highlightGetter) => ({
        labels: rows.map(row => row.label),
        datasets: [{
            label,
            data: rows.map(valueGetter),
            backgroundColor: rows.map(row => highlightGetter(row) ? 'rgba(250, 204, 21, 0.82)' : 'rgba(45, 212, 191, 0.72)'),
            borderColor: rows.map(row => highlightGetter(row) ? 'rgb(250, 204, 21)' : 'rgb(52, 211, 153)'),
            borderWidth: rows.map(row => highlightGetter(row) ? 3 : 1),
            borderRadius: 4,
            categoryPercentage: 0.68,
            barPercentage: 0.62
        }]
    });
    const makeBarOptions = (rows, currentText) => ({
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: { padding: { top: 32, left: 4, right: 4 } },
        plugins: {
            legend: { display: false },
            tooltip: {
                rtl: language === 'he',
                textDirection: language === 'he' ? 'rtl' : 'ltr',
                callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y || 0)}`,
                    title: (items) => rows[items[0].dataIndex]?.isCurrent
                        ? `${items[0].label} (${currentText})`
                        : items[0].label
                }
            },
            datalabels: {
                anchor: 'end',
                align: 'top',
                offset: 6,
                clamp: true,
                clip: false,
                textAlign: 'center',
                color: (ctx) => rows[ctx.dataIndex]?.isCurrent ? '#facc15' : chartLabelColor,
                font: { weight: '700', size: 10 },
                formatter: (value) => formatCompact(value)
            }
        },
        scales: {
            x: {
                ticks: {
                    color: (ctx) => rows[ctx.index]?.isCurrent ? '#facc15' : textColor,
                    font: (ctx) => rows[ctx.index]?.isCurrent ? { size: 12, weight: '900' } : { size: 12, weight: '700' }
                },
                grid: { display: false }
            },
            y: {
                beginAtZero: true,
                ticks: { color: textColor, callback: (value) => formatCompact(value) },
                grid: { color: gridColor }
            }
        }
    });
    const balanceRows = rateRows.map(row => ({
        ...row,
        label: `${row.rate}%`,
        isCurrent: isBaseRate(row.rate)
    }));
    const coefficientRows = showCoefficientSensitivity
        ? coefficients.map(coefficient => ({
            coefficient,
            label: String(coefficient),
            isCurrent: isBaseCoefficient(coefficient),
            projected: projectWith(baseProjection.appliedReturnRate ?? baseRate, coefficient)
        }))
        : [];
    const canShowAnnuity = !baseProjection.isLumpSum && baseProjection.amount > 0;
    const metricOptions = [
        { value: 'balance', label: language === 'he' ? 'סכום סופי ללא הפקדות' : 'Final balance, no deposits' },
        ...(canShowAnnuity ? [{ value: 'annuity', label: language === 'he' ? 'קצבה לפי ריבית' : 'Annuity by return' }] : []),
        ...(showCoefficientSensitivity ? [{ value: 'coefficient', label: language === 'he' ? 'קצבה לפי מקדם' : 'Annuity by coefficient' }] : [])
    ];
    const selectedMetric = metricOptions.some(option => option.value === activeMetric) ? activeMetric : 'balance';
    const activeRows = selectedMetric === 'coefficient' ? coefficientRows : balanceRows;
    const activeLabel = metricOptions.find(option => option.value === selectedMetric)?.label || metricOptions[0].label;
    const activeValueGetter = selectedMetric === 'balance'
        ? (row) => row.projected.projectedBalance || 0
        : (row) => row.projected.amount || 0;
    const activeChartData = makeBarData(activeRows, activeLabel, activeValueGetter, row => row.isCurrent);
    const activeChartOptions = makeBarOptions(activeRows, language === 'he' ? 'נוכחי' : 'current');
    const activeAvgChange = activeRows.slice(1).reduce((sum, row, index) => (
        sum + Math.abs(activeValueGetter(row) - activeValueGetter(activeRows[index]))
    ), 0) / Math.max(activeRows.length - 1, 1);
    const activeCurrentValue = activeRows.find(row => row.isCurrent);

    return ReactDOM.createPortal(
        <div
            className="fixed inset-0 flex items-center justify-center bg-black/85 p-4"
            style={overlayStyle}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                className={`w-full max-w-3xl max-h-[90vh] overflow-hidden rounded-2xl border shadow-2xl ${isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-gradient-to-br from-gray-900 to-blue-900 border-white/30 text-white'}`}
                style={dragStyle}
                onClick={e => e.stopPropagation()}
                dir={language === 'he' ? 'rtl' : 'ltr'}
            >
                <div
                    className={`flex items-center justify-between gap-3 p-3 border-b cursor-grab active:cursor-grabbing ${isLight ? 'bg-white border-slate-200' : 'bg-white/5 border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="min-w-0">
                        <h3 className={`text-sm font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {language === 'he' ? 'סטטיסטיקת מקור צובר' : 'Accumulating Source Statistics'}
                        </h3>
                        <p className={`text-xs truncate ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>{displayName}</p>
                    </div>
                    <button onClick={onClose} className={`p-1.5 rounded ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-gray-300'}`}>
                        <X size={16} />
                    </button>
                </div>
                {statsSources.length > 1 && (
                    <div className={`px-4 py-3 border-b overflow-x-auto custom-scrollbar ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                        <div className="flex gap-2 min-w-max">
                            {statsSources.map(item => {
                                const itemName = language === 'he' ? item.name : (item.nameEn || item.name);
                                const isActive = item.id === source.id;
                                return (
                                    <button
                                        key={item.id}
                                        onClick={() => onSelectSource?.(item)}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${isActive
                                            ? (isLight ? 'bg-sky-100 border-sky-300 text-sky-800' : 'bg-sky-500/25 border-sky-400/40 text-sky-100')
                                            : (isLight ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100' : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10')}`}
                                    >
                                        {itemName}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
                <div className={`px-4 py-3 border-b ${isLight ? 'bg-slate-100/70 border-slate-200' : 'bg-white/5 border-white/10'}`}>
                    <div className="flex flex-wrap gap-4 items-end">
                        <div className="flex-1 min-w-[190px]">
                            <label className={`block text-xs font-semibold mb-1 ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                                {language === 'he' ? 'פרמטר' : 'Parameter'}
                            </label>
                            <CustomSelect
                                value={selectedMetric}
                                onChange={(value) => setActiveMetric(value)}
                                options={metricOptions}
                                className="w-full"
                            />
                        </div>
                        <label className={`w-24 text-xs font-semibold ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            <span className="block mb-1">{language === 'he' ? 'מינימום' : 'Minimum'}</span>
                            <input
                                type="number"
                                value={rateMin}
                                step={rateStep}
                                onChange={(e) => setRateMin(parseFloat(e.target.value) || 0)}
                                disabled={selectedMetric === 'coefficient'}
                                className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold text-end ${selectedMetric === 'coefficient' ? 'opacity-50 cursor-not-allowed' : ''} ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                            />
                        </label>
                        <label className={`w-24 text-xs font-semibold ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            <span className="block mb-1">{language === 'he' ? 'מקסימום' : 'Maximum'}</span>
                            <input
                                type="number"
                                value={rateMax}
                                step={rateStep}
                                onChange={(e) => setRateMax(parseFloat(e.target.value) || 0)}
                                disabled={selectedMetric === 'coefficient'}
                                className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold text-end ${selectedMetric === 'coefficient' ? 'opacity-50 cursor-not-allowed' : ''} ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-white/10 border-white/20 text-white'}`}
                            />
                        </label>
                        <label className={`w-24 text-xs font-semibold ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                            <span className="block mb-1">{language === 'he' ? 'צעד' : 'Step'}</span>
                            <select
                                value={rateStep}
                                onChange={(e) => setRateStep(parseFloat(e.target.value))}
                                disabled={selectedMetric === 'coefficient'}
                                className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold ${selectedMetric === 'coefficient' ? 'opacity-50 cursor-not-allowed' : ''} ${isLight ? 'bg-white border-slate-300 text-slate-900' : 'bg-slate-800 border-white/20 text-white'}`}
                            >
                                <option value={0.5}>0.5%</option>
                                <option value={1}>1%</option>
                                <option value={2}>2%</option>
                            </select>
                        </label>
                        <div className={`rounded-full border px-3 py-2 text-sm font-bold text-center ${isLight ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-sky-500/15 border-sky-400/30 text-sky-100'}`}>
                            {language === 'he' ? 'ריבית בסיס' : 'Base rate'}: {baseProjection.appliedReturnRate ?? baseRate}%
                        </div>
                    </div>
                </div>
                <div className={`p-3 overflow-y-auto custom-scrollbar scrollbar-right max-h-[72vh] space-y-3 ${isLight ? 'bg-white' : 'bg-transparent'}`}>
                    <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'סכום נוכחי' : 'Current'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(source.currentAsset.balance)}</div>
                        </div>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'גיל יעד' : 'Target age'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{effectiveStartAge}</div>
                        </div>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'סכום בסיס ללא הפקדות' : 'Base final, no deposits'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{formatCurrency(baseProjection.projectedBalance || 0)}</div>
                        </div>
                        <div className={`rounded-lg p-2 ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                            <div className="opacity-70">{language === 'he' ? 'ריבית בסיס' : 'Base return'}</div>
                            <div className={`font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>{baseProjection.appliedReturnRate ?? 0}%</div>
                        </div>
                    </div>

                    <div>
                        <div className={`flex items-center justify-between text-sm ${isLight ? 'text-slate-500' : 'text-gray-400'} px-1 md:px-0`}>
                            <div className="flex items-center gap-2">
                                <div className={`flex items-center justify-center w-5 h-5 rounded-full ${isLight ? 'bg-blue-100 text-blue-600' : 'bg-blue-900/50 text-blue-400'}`}>
                                    <span className="text-xs font-bold">Σ</span>
                                </div>
                                <span className="font-medium">
                                    {language === 'he' ? 'ממוצע שינוי לצעד' : 'Average change'}: <span className="font-bold">{formatCompact(activeAvgChange)}</span>
                                </span>
                            </div>
                            {activeCurrentValue && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="w-3 h-3 bg-yellow-400 rounded-sm"></span>
                                    <span className="font-medium">
                                        {language === 'he' ? 'ערך נוכחי' : 'Current value'}: <span className="font-bold">{activeCurrentValue.label}</span>
                                    </span>
                                </div>
                            )}
                        </div>
                        <div className="h-72 mt-2" dir="ltr">
                            <Bar data={activeChartData} options={activeChartOptions} plugins={[ChartDataLabels]} />
                        </div>
                    </div>

                </div>
            </div>
        </div>,
        document.body
    );
}
