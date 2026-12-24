import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bar } from 'react-chartjs-2';
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    Tooltip,
    Legend,
} from 'chart.js';
import { X, Repeat, Sparkles, ShieldCheck } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { formatCurrency as formatCurrencyUtil } from '../utils/formatters';
import { runWithdrawalFrequencyAnalysis } from '../utils/withdrawalFrequency';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

export default function WithdrawalFrequencyModal({
    inputs,
    accountResults,
    onClose,
    language = 'he',
}) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(true, {
        constrainToViewport: true,
        viewportMargin: 16,
        onEscape: onClose,
    });
    useBodyScrollLock(true);

    const [waitingCashRatePct, setWaitingCashRatePct] = useState(0);
    const [feePerTrade, setFeePerTrade] = useState(25);
    const [feePct, setFeePct] = useState(0);
    const [volatilityPct, setVolatilityPct] = useState(15);

    const analysis = useMemo(
        () => runWithdrawalFrequencyAnalysis(inputs, accountResults, {
            waitingCashRatePct,
            feePerTrade,
            feePct,
            volatilityPct,
            numPaths: 300,
        }),
        [inputs, accountResults, waitingCashRatePct, feePerTrade, feePct, volatilityPct]
    );

    const fmt = (val) => formatCurrencyUtil(Math.round(val || 0), language);
    const fmtSigned = (val) => {
        const n = Math.round(val || 0);
        if (n === 0) return '0';
        return `${n > 0 ? '+' : ''}${fmt(n)}`;
    };
    const fmtShort = (val) => {
        const n = Number(val) || 0;
        const abs = Math.abs(n);
        const sign = n < 0 ? '-' : '';
        const sym = isHe ? '₪' : '$';
        if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
        if (abs >= 1_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
        return `${sign}${sym}${Math.round(abs)}`;
    };

    const chartData = useMemo(() => {
        const rows = analysis.rows.filter((r) => r.id !== 'monthly');
        return {
            labels: rows.map((r) => (isHe ? (r.isHybrid ? 'היברידית (דלי)' : r.labelHe) : (r.isHybrid ? 'Hybrid (Bucket)' : r.labelEn))),
            datasets: [
                {
                    label: isHe ? 'פער בתרחיש צפוי מול חודשית' : 'Expected Delta vs Monthly',
                    data: rows.map((r) => r.deltaVsMonthly),
                    backgroundColor: rows.map((r) => (r.deltaVsMonthly >= 0 ? 'rgba(16, 185, 129, 0.8)' : 'rgba(244, 63, 94, 0.72)')),
                    borderRadius: 6,
                },
                {
                    label: isHe ? 'פער בתרחיש חלש (P10) מול חודשית' : 'Weak-Market (P10) Delta vs Monthly',
                    data: rows.map((r) => r.p10DeltaVsMonthly),
                    backgroundColor: rows.map((r) => (r.p10DeltaVsMonthly >= 0 ? 'rgba(56, 189, 248, 0.8)' : 'rgba(251, 146, 60, 0.75)')),
                    borderRadius: 6,
                },
            ],
        };
    }, [analysis, isHe]);

    const chartOptions = useMemo(() => ({
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: {
                display: true,
                position: 'top',
                labels: { color: isLight ? '#334155' : '#cbd5e1', font: { size: 11 }, boxWidth: 12 },
            },
            tooltip: {
                backgroundColor: 'rgba(15, 23, 42, 0.95)',
                callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${fmtSigned(ctx.parsed.y)}`,
                },
            },
        },
        scales: {
            x: {
                grid: { display: false },
                ticks: { color: isLight ? '#334155' : '#cbd5e1', font: { size: 11, weight: '600' } },
            },
            y: {
                grid: { color: isLight ? 'rgba(148,163,184,0.2)' : 'rgba(255,255,255,0.08)' },
                ticks: {
                    color: isLight ? '#475569' : '#94a3b8',
                    font: { size: 10 },
                    callback: (v) => fmtShort(v),
                },
            },
        },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [isLight, isHe, language]);

    const modalCardCls = isLight
        ? 'bg-white border border-slate-200 text-slate-900'
        : 'bg-slate-900 border border-white/15 text-white';
    const subCardCls = isLight
        ? 'bg-slate-50 border border-slate-200'
        : 'bg-white/[0.04] border border-white/10';
    const textMuted = isLight ? 'text-slate-500' : 'text-gray-400';
    const pillBtn = (active) =>
        `px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${active
            ? (isLight ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-500 text-white border-indigo-400')
            : (isLight ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100' : 'bg-white/5 text-gray-300 border-white/10 hover:bg-white/10')}`;

    const bestDet = analysis.bestDeterministic;
    const bestP10 = analysis.bestRiskAdjusted;

    return createPortal(
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4"
            style={overlayStyle}
            dir={isHe ? 'rtl' : 'ltr'}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                role="dialog"
                aria-modal="true"
                className={`relative w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden ${modalCardCls}`}
                style={dragStyle}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    onMouseDown={onDragMouseDown}
                    className={`flex items-center justify-between gap-3 px-5 py-3.5 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.03] border-white/10'}`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`p-2 rounded-xl shrink-0 ${isLight ? 'bg-indigo-100 text-indigo-600' : 'bg-indigo-500/20 text-indigo-300'}`}>
                            <Repeat size={18} />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-bold truncate">
                                {isHe ? 'סימולטור תדירות משיכות (חודשית מול רבעונית ושנתית)' : 'Withdrawal Frequency Simulator'}
                            </h2>
                            <p className={`text-xs truncate ${textMuted}`}>
                                {isHe
                                    ? `תקופת גישור של ${analysis.bridgeYears} שנים · הון התחלתי ${fmt(analysis.startBalance)} · תשואת תיק ${analysis.annualReturnPct}% · 300 תרחישי מונטה קרלו`
                                    : `${analysis.bridgeYears}-year bridge · Start ${fmt(analysis.startBalance)} · Return ${analysis.annualReturnPct}% · 300 Monte Carlo paths`}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={isHe ? 'סגור' : 'Close'}
                        className={`p-1.5 rounded-lg transition-colors ${isLight ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-white/10 text-gray-300'}`}
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto overflow-x-hidden p-5 space-y-4">
                    {/* Controls Row */}
                    <div className={`rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 ${subCardCls}`}>
                        {/* Waiting cash rate */}
                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-semibold">
                                <span>{isHe ? 'ריבית על מזומן ממתין' : 'Waiting cash rate'}</span>
                                <span className="tabular-nums text-indigo-400">{waitingCashRatePct}%</span>
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                                {[
                                    { v: 0, l: isHe ? '0% עו״ש' : '0% Bank' },
                                    { v: 3, l: isHe ? '3% כספית' : '3% MMF' },
                                    { v: 4, l: '4%' },
                                ].map((p) => (
                                    <button key={p.v} type="button" onClick={() => setWaitingCashRatePct(p.v)} className={pillBtn(waitingCashRatePct === p.v)}>
                                        {p.l}
                                    </button>
                                ))}
                                <input
                                    type="number"
                                    min="0"
                                    max="10"
                                    step="0.5"
                                    value={waitingCashRatePct}
                                    onChange={(e) => setWaitingCashRatePct(Math.max(0, parseFloat(e.target.value) || 0))}
                                    className={`w-14 px-1.5 py-0.5 rounded text-xs text-center border tabular-nums ${isLight ? 'bg-white border-slate-300' : 'bg-slate-900 border-white/15 text-white'}`}
                                />
                            </div>
                        </div>

                        {/* Fixed fee per trade */}
                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-semibold">
                                <span>{isHe ? 'עמלה קבועה למכירה' : 'Fixed fee / sell'}</span>
                                <span className="tabular-nums text-indigo-400">{fmt(feePerTrade)}</span>
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                                {[0, 25, 50, 100].map((v) => (
                                    <button key={v} type="button" onClick={() => setFeePerTrade(v)} className={pillBtn(feePerTrade === v)}>
                                        {v}₪
                                    </button>
                                ))}
                                <input
                                    type="number"
                                    min="0"
                                    step="5"
                                    value={feePerTrade}
                                    onChange={(e) => setFeePerTrade(Math.max(0, parseFloat(e.target.value) || 0))}
                                    className={`w-16 px-1.5 py-0.5 rounded text-xs text-center border tabular-nums ${isLight ? 'bg-white border-slate-300' : 'bg-slate-900 border-white/15 text-white'}`}
                                />
                            </div>
                        </div>

                        {/* % fee / FX spread */}
                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-semibold">
                                <span>{isHe ? 'עמלה / המרת מט״ח (%)' : 'Fee / FX spread (%)'}</span>
                                <span className="tabular-nums text-indigo-400">{feePct}%</span>
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                                {[0, 0.1, 0.25].map((v) => (
                                    <button key={v} type="button" onClick={() => setFeePct(v)} className={pillBtn(feePct === v)}>
                                        {v}%
                                    </button>
                                ))}
                                <input
                                    type="number"
                                    min="0"
                                    max="3"
                                    step="0.05"
                                    value={feePct}
                                    onChange={(e) => setFeePct(Math.max(0, parseFloat(e.target.value) || 0))}
                                    className={`w-14 px-1.5 py-0.5 rounded text-xs text-center border tabular-nums ${isLight ? 'bg-white border-slate-300' : 'bg-slate-900 border-white/15 text-white'}`}
                                />
                            </div>
                        </div>

                        {/* Market volatility for MC */}
                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs font-semibold">
                                <span>{isHe ? 'תנודתיות שוק (מונטה קרלו)' : 'Market volatility (MC)'}</span>
                                <span className="tabular-nums text-indigo-400">{volatilityPct}%</span>
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                                {[10, 15, 20].map((v) => (
                                    <button key={v} type="button" onClick={() => setVolatilityPct(v)} className={pillBtn(volatilityPct === v)}>
                                        {v}%
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Executive Insight Banner */}
                    <div className={`rounded-xl border px-4 py-3 flex flex-col gap-1.5 text-xs leading-relaxed ${isLight ? 'bg-indigo-50/80 border-indigo-200 text-slate-800' : 'bg-indigo-500/10 border-indigo-400/25 text-indigo-100'}`}>
                        <div className="flex items-start gap-2">
                            <Sparkles size={15} className="text-indigo-400 shrink-0 mt-0.5" />
                            <span>
                                {isHe ? (
                                    <>
                                        <strong>בתוחלת צפויה</strong> (ללא תנודות): התדירות המשתלמת ביותר היא{' '}
                                        <strong className="text-emerald-400">{bestDet.labelHe}</strong> ({fmt(bestDet.detEndBalance)} בסוף הגישור
                                        {bestDet.id !== 'monthly' ? `, עדיפה על חודשית ב־${fmtSigned(bestDet.deltaVsMonthly)}` : ''}).
                                        משיכה <strong>שנתית</strong> עולה במצטבר{' '}
                                        <strong className="text-rose-400">{fmtSigned(analysis.rows.find((r) => r.id === 'annual')?.deltaVsMonthly)}</strong>{' '}
                                        מול חודשית בגלל כסף שממתין מחוץ לשוק והקדמת מס.
                                    </>
                                ) : (
                                    <>
                                        <strong>Expected return:</strong> <strong className="text-emerald-400">{bestDet.labelEn}</strong> leads ({fmt(bestDet.detEndBalance)} at bridge end).
                                    </>
                                )}
                            </span>
                        </div>
                        <div className="flex items-start gap-2">
                            <ShieldCheck size={15} className="text-sky-400 shrink-0 mt-0.5" />
                            <span>
                                {isHe ? (
                                    <>
                                        <strong>במבחן תרחיש חלש (P10, מונטה קרלו)</strong>: האסטרטגיה המגנה ביותר היא{' '}
                                        <strong className="text-sky-300">{bestP10.labelHe}</strong> ({fmt(bestP10.mcP10)} בתרחיש חלש, פער{' '}
                                        <strong className={bestP10.p10DeltaVsMonthly >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{fmtSigned(bestP10.p10DeltaVsMonthly)}</strong> מול חודשית).
                                    </>
                                ) : (
                                    <>
                                        <strong>Weak-market stress (P10):</strong> <strong className="text-sky-300">{bestP10.labelEn}</strong> leads ({fmt(bestP10.mcP10)}).
                                    </>
                                )}
                            </span>
                        </div>
                    </div>

                    {/* Visual Delta Bar Chart */}
                    <div className={`rounded-xl p-3.5 ${subCardCls}`}>
                        <div className="h-44">
                            <Bar data={chartData} options={chartOptions} />
                        </div>
                    </div>

                    {/* Comparison Table */}
                    <div className={`rounded-xl overflow-hidden border ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                        <table className="w-full text-sm">
                            <thead>
                                <tr className={isLight ? 'bg-slate-100 text-slate-600 text-xs' : 'bg-white/[0.05] text-gray-300 text-xs'}>
                                    <th className="text-start py-2.5 px-3 font-semibold">{isHe ? 'תדירות / אסטרטגיה' : 'Strategy'}</th>
                                    <th className="text-start py-2.5 px-2.5 font-semibold">{isHe ? 'מכירות' : 'Sells'}</th>
                                    <th className="text-start py-2.5 px-2.5 font-semibold">{isHe ? 'יתרה בסוף גישור' : 'End Balance'}</th>
                                    <th className="text-start py-2.5 px-2.5 font-semibold">{isHe ? 'פער מול חודשית' : 'vs Monthly'}</th>
                                    <th className="text-start py-2.5 px-2.5 font-semibold">{isHe ? 'סך עמלות' : 'Total Fees'}</th>
                                    <th className="text-start py-2.5 px-2.5 font-semibold">{isHe ? 'תרחיש חלש (P10)' : 'Weak (P10)'}</th>
                                    <th className="text-start py-2.5 px-2.5 font-semibold">{isHe ? 'חציון (P50)' : 'Median (P50)'}</th>
                                </tr>
                            </thead>
                            <tbody className={`divide-y ${isLight ? 'divide-slate-200' : 'divide-white/10'}`}>
                                {analysis.rows.map((row) => {
                                    const isBestDet = row.id === bestDet.id;
                                    const isBestP10 = row.id === bestP10.id;
                                    return (
                                        <tr
                                            key={row.id}
                                            className={row.isHybrid
                                                ? (isLight ? 'bg-sky-50/70' : 'bg-sky-500/[0.08]')
                                                : (isBestDet ? (isLight ? 'bg-emerald-50/60' : 'bg-emerald-500/[0.07]') : (isLight ? 'hover:bg-slate-50' : 'hover:bg-white/[0.02]'))}
                                        >
                                            <td className="py-2.5 px-3 font-semibold text-[13px]">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span>{isHe ? row.labelHe : row.labelEn}</span>
                                                    {isBestDet && (
                                                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`}>
                                                            {isHe ? 'מיטבי' : 'Best'}
                                                        </span>
                                                    )}
                                                    {isBestP10 && (
                                                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${isLight ? 'bg-sky-100 text-sky-700' : 'bg-sky-500/20 text-sky-300'}`}>
                                                            {isHe ? 'הכי מוגן (P10)' : 'Safest (P10)'}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className={`py-2.5 px-2.5 tabular-nums text-xs ${textMuted}`}>
                                                {row.tradeCount}
                                            </td>
                                            <td className="py-2.5 px-2.5 font-bold tabular-nums">
                                                {fmt(row.detEndBalance)}
                                            </td>
                                            <td className={`py-2.5 px-2.5 font-semibold tabular-nums ${
                                                row.id === 'monthly'
                                                    ? textMuted
                                                    : (row.deltaVsMonthly >= 0
                                                        ? (isLight ? 'text-emerald-700' : 'text-emerald-400')
                                                        : (isLight ? 'text-rose-600' : 'text-rose-400'))
                                            }`} dir="ltr">
                                                {row.id === 'monthly' ? (isHe ? 'בסיס' : 'Base') : fmtSigned(row.deltaVsMonthly)}
                                            </td>
                                            <td className={`py-2.5 px-2.5 tabular-nums text-xs ${textMuted}`}>
                                                {fmt(row.totalFees)}
                                            </td>
                                            <td className="py-2.5 px-2.5 tabular-nums">
                                                <div className="font-semibold">{fmtShort(row.mcP10)}</div>
                                                {row.id !== 'monthly' && (
                                                    <div className={`text-[10px] font-medium ${row.p10DeltaVsMonthly >= 0 ? (isLight ? 'text-emerald-700' : 'text-emerald-400') : (isLight ? 'text-rose-600' : 'text-rose-400')}`} dir="ltr">
                                                        {fmtSigned(row.p10DeltaVsMonthly)}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-2.5 tabular-nums font-medium">
                                                {fmtShort(row.mcP50)}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    <p className={`text-[11px] leading-relaxed ${textMuted}`}>
                        {isHe
                            ? 'הסימולציה בודקת את שנות הגישור עם מס רווחי הון על חלק הרווח בלבד, ריבית על מזומן ממתין ועמלות מכירה. במסלול ההיברידי ההוצאה החודשית נמשכת מהדלי הבטוח ללא עמלה, והמילוי מהעודף נעשה רבעונית (ומדלג על מילוי בזמן ירידת שוק של מעל 10% כל עוד יש יתרה בדלי הבטוח).'
                            : 'Simulates the bridge period with capital gains tax on profit share, waiting-cash interest, and trading fees. Hybrid draws monthly from the safe bucket (0 fee) and refills quarterly from surplus (pausing refills during >10% market drawdowns while funded).'}
                    </p>
                </div>
            </div>
        </div>,
        document.body
    );
}
