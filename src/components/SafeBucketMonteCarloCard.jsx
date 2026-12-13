import React, { useState, useEffect, useRef } from 'react';
import { Dices, Loader2, RefreshCw } from 'lucide-react';
import { runSafeBucketMonteCarlo } from '../utils/safeBucketRecommendation';
import { reportFailure } from '../utils/logger';

export default function SafeBucketMonteCarloCard({
    inputs,
    options,
    retirementStartYear,
    totalRetYears,
    drawMode,
    weakOrder,
    refill,
    refillTaxable,
    onSelectOption,
    isHe,
    isLight,
}) {
    const [results, setResults] = useState(null);
    const [isRunning, setIsRunning] = useState(false);
    const [isStale, setIsStale] = useState(false);
    const workerRef = useRef(null);

    useEffect(() => {
        return () => {
            if (workerRef.current) {
                workerRef.current.terminate();
                workerRef.current = null;
            }
        };
    }, []);

    // Mark existing results as stale whenever strategy settings change
    useEffect(() => {
        if (results) setIsStale(true);
    }, [drawMode, weakOrder, refill, refillTaxable, options]); // eslint-disable-line react-hooks/exhaustive-deps

    const fmtShort = (v) => {
        const abs = Math.abs(v || 0);
        const sign = v < 0 ? '-' : '';
        const sym = isHe ? '₪' : '$';
        if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`;
        if (abs >= 1_000) return `${sign}${sym}${Math.round(abs / 1_000)}K`;
        return `${sign}${sym}${Math.round(abs)}`;
    };

    const handleRun = () => {
        if (isRunning || !options || options.length === 0) return;
        setIsRunning(true);
        // Strip heavy non-calculation blobs before posting to worker
        const { pensionMaslekaSummary: _m, pensionAIInsight: _ai, ...slimInputs } = inputs || {};
        const payload = {
            inputs: slimInputs,
            options,
            retirementStartYear,
            totalRetYears,
            drawMode,
            weakOrder,
            refill,
            refillTaxable,
            numRuns: 200,
        };

        if (typeof Worker !== 'undefined') {
            try {
                if (!workerRef.current) {
                    workerRef.current = new Worker(
                        new URL('../workers/simulation.worker.js', import.meta.url),
                        { type: 'module' }
                    );
                }
                const worker = workerRef.current;
                const reqId = Date.now();
                worker.onmessage = (ev) => {
                    if (ev.data?.requestId !== reqId) return;
                    if (ev.data.error) reportFailure('worker', ev.data.error);
                    if (!ev.data.error && ev.data.result) {
                        setResults(ev.data.result);
                        setIsStale(false);
                    }
                    setIsRunning(false);
                };
                worker.onerror = error => {
                    reportFailure('worker', error);
                    setIsRunning(false);
                };
                worker.postMessage({ requestId: reqId, type: 'safeBucketMC', payload });
                return;
            } catch (error) {
                reportFailure('worker', error);
                // Fall back to synchronous execution below
            }
        }

        setTimeout(() => {
            try {
                const mc = runSafeBucketMonteCarlo(payload);
                setResults(mc);
                setIsStale(false);
            } finally {
                setIsRunning(false);
            }
        }, 16);
    };

    if (!options || options.length === 0) return null;

    const bestP10 = results ? Math.max(...results.map((r) => r.p10)) : 0;

    return (
        <div className={`rounded-xl p-3 border space-y-2 ${isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-black/20 border-white/10'}`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                    <Dices size={13} className={isLight ? 'text-purple-600' : 'text-purple-400'} />
                    <span className={`text-[11px] font-semibold truncate ${isLight ? 'text-slate-700' : 'text-gray-200'}`}>
                        {isHe ? 'מבחן מונטה-קרלו (200 תרחישי שוק אקראיים)' : 'Monte Carlo Test (200 Random Market Paths)'}
                    </span>
                </div>
                <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleRun}
                    disabled={isRunning}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-semibold transition-colors ${isRunning
                        ? 'opacity-60 cursor-wait bg-purple-600 text-white'
                        : isStale
                            ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-sm'
                            : 'bg-purple-600 hover:bg-purple-500 text-white shadow-sm'}`}
                >
                    {isRunning ? (
                        <Loader2 size={11} className="animate-spin" />
                    ) : results ? (
                        <RefreshCw size={11} />
                    ) : (
                        <Dices size={11} />
                    )}
                    {isRunning
                        ? (isHe ? 'מחשב...' : 'Running...')
                        : results
                            ? (isStale ? (isHe ? 'עדכן מונטה-קרלו' : 'Refresh MC') : (isHe ? 'הרץ שוב' : 'Re-run'))
                            : (isHe ? 'הרץ בדיקה' : 'Run Test')}
                </button>
            </div>

            {!results ? (
                <p className={`text-[10px] leading-snug ${isLight ? 'text-slate-500' : 'text-gray-400'}`}>
                    {isHe
                        ? 'בודק את כל החלופות מול 200 רצפי תשואה אקראיים זהים (סטיית תקן 15% בדלי העודף, כולל משברים חוזרים) — להשוואה נקייה של אחוזי הצלחה ותרחיש P10 פסימי.'
                        : 'Tests all options against 200 identical random equity return paths (15% std dev, including multi-crash paths) for a fair comparison of Success Rate and P10.'}
                </p>
            ) : (
                <div className={`overflow-x-auto transition-opacity ${isStale ? 'opacity-65' : ''}`}>
                    <table className="w-full text-[10.5px] tabular-nums border-collapse">
                        <thead>
                            <tr className={`border-b ${isLight ? 'border-slate-200 text-slate-500' : 'border-white/10 text-gray-400'}`}>
                                <th className="py-1 px-1.5 text-start font-medium">{isHe ? 'חלופה' : 'Option'}</th>
                                <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'הצלחה' : 'Success'}</th>
                                <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'P10 (פסימי)' : 'P10 (Bad)'}</th>
                                <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'חציון (P50)' : 'Median'}</th>
                                <th className="py-1 px-1.5 text-end font-medium">{isHe ? 'מכירה בהפסד' : 'Avg Loss Sale'}</th>
                            </tr>
                        </thead>
                        <tbody className={`divide-y ${isLight ? 'divide-slate-200/70' : 'divide-white/5'}`}>
                            {results.map((r) => {
                                const isBestP10 = bestP10 > 0 && Math.abs(r.p10 - bestP10) < 500;
                                return (
                                    <tr
                                        key={r.id}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => !r.isCurrent && onSelectOption?.(r)}
                                        className={`transition-colors ${r.isCurrent
                                            ? (isLight ? 'bg-amber-50/90 font-semibold' : 'bg-amber-500/15 font-semibold')
                                            : (isLight ? 'hover:bg-slate-100 cursor-pointer' : 'hover:bg-white/5 cursor-pointer')}`}
                                    >
                                        <td className="py-1.5 px-1.5 text-start whitespace-nowrap">
                                            <span className={r.isCurrent ? (isLight ? 'text-amber-700' : 'text-amber-300') : r.isRec ? (isLight ? 'text-indigo-700 font-bold' : 'text-indigo-300 font-bold') : ''}>
                                                {r.label}
                                            </span>
                                        </td>
                                        <td className={`py-1.5 px-1.5 text-end whitespace-nowrap font-semibold ${r.successRate >= 95 ? 'text-emerald-500' : r.successRate >= 80 ? 'text-amber-400' : 'text-rose-400'}`}>
                                            {r.successRate.toFixed(0)}%
                                        </td>
                                        <td className={`py-1.5 px-1.5 text-end whitespace-nowrap ${isBestP10 ? 'text-emerald-500 font-bold' : ''}`}>
                                            <span dir="ltr" className="inline-block">{fmtShort(r.p10)}</span>
                                        </td>
                                        <td className="py-1.5 px-1.5 text-end whitespace-nowrap">
                                            <span dir="ltr" className="inline-block">{fmtShort(r.p50)}</span>
                                        </td>
                                        <td className={`py-1.5 px-1.5 text-end whitespace-nowrap ${r.avgForcedLossSales < 1000 ? 'text-emerald-500' : (isLight ? 'text-slate-600' : 'text-gray-300')}`}>
                                            <span dir="ltr" className="inline-block">{fmtShort(r.avgForcedLossSales)}</span>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
