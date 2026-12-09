
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { useDelayedFlag } from '../hooks/useDelayedFlag';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { Sparkles, AlertTriangle, CheckCircle, TrendingUp, Shield, Target, Brain, List } from 'lucide-react';
import { DraggableWindow } from './common/DraggableWindow';
import { ScoreCompareWindow } from './ScoreCompareWindow';
import { getAIInsights } from '../utils/ai-insights';
import { cleanHebrewDeep } from '../utils/hebrewText';
import { getBudgetItems } from '../utils/db';


const AGE_CHIP_W = 52;
const AGE_CHIP_GAP = 4;
const AGE_GAP_W = 12;      // "…" between the current plan and the first age at the minimum score
const AGE_BTN_W = 28;      // "all ages" button
/** Ages below this score are not worth a chip (beyond the current plan); the full list is in the window */
export const AGE_STRIP_MIN_SCORE = 80;

/** Ages: up to two digits after the point, no trailing zeros (53.83, 53.7, 55) */
const fmtAge = (age) => {
    const n = Number(age);
    if (!Number.isFinite(n)) return String(age ?? '');
    return String(Math.round(n * 100) / 100);
};

const ageTip = (r, isHebrew, isRec) => (isHebrew
    ? `גיל ${fmtAge(r.age)}${r.current ? ' (התוכנית הנוכחית)' : ''}${isRec ? ' (מומלץ)' : ''}: ציון ${r.score} · יתרה בסוף ${Math.round(r.endBalance).toLocaleString()} ₪${r.ranOutAtAge ? ` · הכסף נגמר בגיל ${fmtAge(r.ranOutAtAge)}` : ''}`
    : `Age ${fmtAge(r.age)}${r.current ? ' (current plan)' : ''}${isRec ? ' (recommended)' : ''}: score ${r.score} · end balance ₪${Math.round(r.endBalance).toLocaleString()}${r.ranOutAtAge ? ` · runs out at ${fmtAge(r.ranOutAtAge)}` : ''}`);

const scoreClass = (score, threshold, isLight) => (score >= threshold
    ? (isLight ? 'text-emerald-700' : 'text-emerald-300')
    : score >= 60 ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-rose-700' : 'text-rose-300'));

/**
 * Which ages the strip shows: the current plan, then from the first later age at AGE_STRIP_MIN_SCORE up to the
 * full score, as many as fit. If the current plan is already at the minimum, the run of ages at the minimum
 * around it (earlier ones included) up to the full score.
 * @returns {{ lead: object|null, run: object[] }} lead = the current plan shown apart (followed by "…")
 */
export function pickStripAges(rows, fit, minScore = AGE_STRIP_MIN_SCORE) {
    const currentIdx = rows.findIndex(r => r.current);
    // The run of ages at the minimum that ends at the last age (the full score, or the last one checked)
    let runStart = rows.length;
    while (runStart > 0 && rows[runStart - 1].score >= minScore) runStart--;
    const inRun = currentIdx >= runStart;
    if (inRun || currentIdx < 0) return { lead: null, run: rows.slice(runStart, runStart + Math.max(0, fit)) };
    const lead = rows[currentIdx];
    // The current plan, then the run (if any) as far as it fits
    const run = rows.slice(Math.max(runStart, currentIdx + 1));
    return { lead, run: run.slice(0, Math.max(0, fit - 1)) };
}

/**
 * Age → computed score in one row, in the free space beside the title (never a cut chip, never a second row),
 * plus a button that opens every age in a window.
 */
function AgeScoreStrip({ rows, threshold, recommendedAge, isHebrew, isLight, textPrimary, textSecondary, fmtEnd, onOpenAll }) {
    const ref = useRef(null);
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const measure = () => setWidth(el.clientWidth);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    // No layout (e.g. tests) → room for every age
    const room = width > 0 ? width - AGE_BTN_W - AGE_CHIP_GAP : Infinity;
    const chipsFor = (w) => (w === Infinity ? rows.length : Math.max(0, Math.floor((w + AGE_CHIP_GAP) / (AGE_CHIP_W + AGE_CHIP_GAP))));
    let { lead, run } = pickStripAges(rows, chipsFor(room));
    if (lead && run.length > 0) ({ lead, run } = pickStripAges(rows, chipsFor(room - AGE_GAP_W - AGE_CHIP_GAP)));
    const shown = lead ? [lead, ...run] : run;
    const gapAfterLead = lead && run.length > 0 && run[0].age - lead.age > 1;
    const chip = (r) => {
        const isRec = recommendedAge != null && r.age === recommendedAge;
        const border = isRec
            ? 'border-blue-500 ring-1 ring-blue-500'
            : r.current ? (isLight ? 'border-slate-500' : 'border-slate-300') : (isLight ? 'border-slate-200' : 'border-white/10');
        return (
            <div key={r.age} title={ageTip(r, isHebrew, isRec)} style={{ width: AGE_CHIP_W }} className={`shrink-0 rounded-md border px-0.5 py-1 text-center leading-tight ${border} ${isLight ? 'bg-slate-50' : 'bg-white/5'}`}>
                <div className={`text-[11px] font-semibold tabular-nums ${textPrimary}`}>{fmtAge(r.age)}</div>
                <div className={`text-sm font-bold tabular-nums ${scoreClass(r.score, threshold, isLight)}`}>{r.score}</div>
                <div className={`text-[10px] tabular-nums whitespace-nowrap ${textSecondary}`}>{fmtEnd(r.endBalance)}</div>
            </div>
        );
    };
    return (
        <div ref={ref} className="flex-1 min-w-0 flex justify-end" data-testid="code-age-table">
            <div className="flex items-center" dir="ltr" style={{ gap: AGE_CHIP_GAP }}>
                {shown.map((r, i) => (
                    <React.Fragment key={r.age}>
                        {chip(r)}
                        {i === 0 && gapAfterLead && (
                            <span style={{ width: AGE_GAP_W }} className={`shrink-0 text-center ${textSecondary}`} aria-hidden="true">…</span>
                        )}
                    </React.Fragment>
                ))}
                <button
                    type="button"
                    onClick={onOpenAll}
                    data-testid="code-age-all"
                    style={{ width: AGE_BTN_W, height: AGE_BTN_W }}
                    className={`shrink-0 inline-flex items-center justify-center rounded-md border transition-colors ${isLight ? 'border-slate-200 text-slate-600 hover:bg-slate-100' : 'border-white/10 text-gray-300 hover:bg-white/10'}`}
                    title={isHebrew ? 'כל הגילאים והציונים' : 'All ages and scores'}
                    aria-label={isHebrew ? 'כל הגילאים והציונים' : 'All ages and scores'}
                >
                    <List size={14} />
                </button>
            </div>
        </div>
    );
}

/** Every checked age (up to the first full score) in a window */
function AgeScoresWindow({ rows, threshold, recommendedAge, isHebrew, isLight, onClose }) {
    const cell = 'px-3 py-1.5 tabular-nums';
    return (
        <DraggableWindow
            testId="code-age-window"
            title={isHebrew ? 'ציון מחושב לפי גיל פרישה' : 'Computed score by retirement age'}
            subtitle={isHebrew
                ? `אותה משיכה חודשית בכל גיל · חזק: ${threshold}+ · עד הציון 100`
                : `Same monthly withdrawal at every age · strong: ${threshold}+ · up to a score of 100`}
            icon={TrendingUp}
            isLight={isLight}
            dir={isHebrew ? 'rtl' : 'ltr'}
            closeLabel={isHebrew ? 'סגור' : 'Close'}
            onClose={onClose}
        >
            <table className="w-full text-sm">
                <thead>
                    <tr className={isLight ? 'text-slate-500' : 'text-gray-400'}>
                        <th className="px-3 py-1 text-start font-medium">{isHebrew ? 'גיל' : 'Age'}</th>
                        <th className="px-3 py-1 text-start font-medium">{isHebrew ? 'ציון' : 'Score'}</th>
                        <th className="px-3 py-1 text-start font-medium">{isHebrew ? 'יתרה בסוף' : 'End balance'}</th>
                        <th className="px-3 py-1 text-start font-medium" />
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r) => {
                        const isRec = recommendedAge != null && r.age === recommendedAge;
                        const notes = [
                            r.current ? (isHebrew ? 'התוכנית הנוכחית' : 'Current plan') : null,
                            isRec ? (isHebrew ? 'מומלץ' : 'Recommended') : null,
                            r.ranOutAtAge ? (isHebrew ? `נגמר בגיל ${fmtAge(r.ranOutAtAge)}` : `Runs out at ${fmtAge(r.ranOutAtAge)}`) : null,
                        ].filter(Boolean).join(' · ');
                        return (
                            <tr key={r.age} className={`border-t ${isLight ? 'border-slate-100' : 'border-white/5'} ${r.current ? (isLight ? 'bg-slate-50' : 'bg-white/5') : ''}`}>
                                <td className={`${cell} font-semibold`}>{fmtAge(r.age)}</td>
                                <td className={`${cell} font-bold ${scoreClass(r.score, threshold, isLight)}`}>{r.score}</td>
                                <td className={cell} dir="ltr" style={{ textAlign: isHebrew ? 'right' : 'left' }}>₪{Math.round(r.endBalance).toLocaleString()}</td>
                                <td className={`px-3 py-1.5 text-xs ${isRec ? 'text-blue-500 font-semibold' : (isLight ? 'text-slate-500' : 'text-gray-400')}`}>{notes}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </DraggableWindow>
    );
}


function AIInsightsView({ inputs, results, aiProvider, aiModel, apiKeyOverride, language = 'he', t, insightsData, onInsightsChange }) {
    const { theme } = useTheme();
    const { currentUser } = useAuth();
    const isLight = theme === 'light';
    const isHebrew = language === 'he';

    const [loading, setLoading] = useState(false);
    const showLoadingSpinner = useDelayedFlag(loading);
    // Local state removed in favor of lifted state
    const [error, setError] = useState(null);
    const abortRef = useRef(null);
    const timeoutRef = useRef(null);

    useEffect(() => () => {
        abortRef.current?.abort();
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
        }
    }, []);

    const handleGenerate = async () => {
        abortRef.current?.abort();
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
        }
        const controller = new AbortController();
        abortRef.current = controller;
        let didTimeout = false;
        // 65s: leaves room for the internal retry budget (30s x 2 attempts + backoff
        // in getAIInsights) to complete before this hard cutoff fires. Aborting now
        // truly cancels the in-flight request since the signal is passed to the SDK.
        const timeoutId = setTimeout(() => {
            timeoutRef.current = null;
            didTimeout = true;
            controller.abort();
            setLoading(false);
            setError(isHebrew
                ? 'בקשת ה-AI נמשכה יותר מדי זמן. נסה שוב או בחר מודל מהיר יותר.'
                : 'The AI request took too long. Try again or choose a faster model.');
        }, 65000);
        timeoutRef.current = timeoutId;

        setLoading(true);
        setError(null);
        try {
            let budgetData = null;
            if (currentUser?.uid) {
                try {
                    budgetData = await getBudgetItems(currentUser.uid);
                } catch {
                    // Budget data is optional for AI insights
                }
            }
            const data = await getAIInsights(inputs, results, aiProvider, aiModel, apiKeyOverride, language, { signal: controller.signal, budgetData });
            if (didTimeout || controller.signal.aborted) return;
            if (onInsightsChange) {
                onInsightsChange(data);
            }
        } catch (err) {
            // An intentional abort (timeout cutoff or a newer request) surfaces as a
            // provider-specific error whose name isn't always 'AbortError'. Bail out so
            // we don't clobber the friendly timeout message with a raw SDK abort error.
            if (didTimeout || controller.signal.aborted || err.name === 'AbortError') return;
            setError(err.message);
        } finally {
            clearTimeout(timeoutId);
            if (timeoutRef.current === timeoutId) timeoutRef.current = null;
            if (!controller.signal.aborted) {
                setLoading(false);
            }
        }
    };

    // Use insightsData from props
    // Also cleans results saved before the cleaning existed (stray Arabic letters in Hebrew text)
    const insights = useMemo(() => (isHebrew ? cleanHebrewDeep(insightsData) : insightsData), [insightsData, isHebrew]);
    // Deterministic score / recommended age (same criteria the AI got), shown next to the AI's
    const code = insights?.codeReadiness || null;
    const codeAgeTitle = code ? [
        isHebrew
            ? `הגיל המוקדם ביותר עם ציון ${code.threshold}+ באותה משיכה חודשית${code.recommendedAge != null ? ` (ציון ${code.recommendedAgeScore})` : ' — לא נמצא בטווח שנבדק'}`
            : `Earliest age scoring ${code.threshold}+ with the same monthly withdrawal${code.recommendedAge != null ? ` (score ${code.recommendedAgeScore})` : ' — none in the checked range'}`,
        isHebrew ? 'גיל מומלץ = הגיל המוקדם ביותר שממנו כל הגילאים בטבלה חזקים' : 'Recommended = the earliest age from which every later age in the table is strong',
    ].join('\n') : undefined;
    const [showAllAges, setShowAllAges] = useState(false);
    const [showScoreCompare, setShowScoreCompare] = useState(false);
    // First age whose computed score is 100 (the table stops there)
    const fullScoreAge = code?.checked?.find(r => r.score >= 100)?.age ?? null;
    // Compact end balance for the age table (full amount in each cell's tooltip)
    const fmtEnd = (v) => {
        const n = Number(v) || 0;
        const abs = Math.abs(n);
        const sign = n < 0 ? '−' : '';
        if (abs >= 1e6) return `${sign}₪${(abs / 1e6).toFixed(2)}M`;
        if (abs >= 1e3) return `${sign}₪${Math.round(abs / 1e3)}K`;
        return `${sign}₪${Math.round(abs)}`;
    };

    // Styling
    const cardClass = isLight ? "bg-white border border-slate-300 shadow-md" : "bg-white/5 border border-white/10";
    const textPrimary = isLight ? "text-slate-900" : "text-white";
    const textSecondary = isLight ? "text-slate-600" : "text-gray-400";

    const safeT = (key, fallback) => {
        if (!t) return fallback;
        const res = t(key);
        return (!res || res === key) ? fallback : res;
    };

    // Error Parsing
    const getFriendlyError = (err) => {
        if (!err) return null;
        if (err.includes('429')) return {
            title: safeT('errorHighTraffic', 'High Traffic'),
            desc: safeT('errorHighTrafficDesc', 'Rate limit exceeded.')
        };
        if (err.includes('403') || err.includes('API key')) return {
            title: safeT('errorApiKey', 'API Key Issue'),
            desc: safeT('errorApiKeyDesc', 'Check settings.')
        };
        return {
            title: safeT('aiError', 'AI Error'),
            desc: null
        };
    };

    if (!insights && !loading && !error) {
        return (
            <div className={`flex flex-col items-center justify-center h-full p-8 text-center space-y-4 ${textSecondary}`}>
                <div className={`p-4 rounded-full ${isLight ? 'bg-purple-100' : 'bg-purple-900/30'}`}>
                    <Brain size={48} className="text-purple-500" />
                </div>
                <div>
                    <h3 className={`text-lg font-semibold ${textPrimary}`}>
                        {safeT('getAiInsights', 'Get AI Insights')}
                    </h3>
                    <p className="text-sm max-w-xs mx-auto mt-2">
                        {safeT('getAiInsightsDesc', 'Use AI to analyze your financial situation and get personalized recommendations.')}
                    </p>
                </div>
                <button
                    onClick={handleGenerate}
                    className="flex items-center gap-2 px-6 py-2 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white rounded-full font-medium shadow-lg transition-all"
                >
                    <Sparkles size={18} />
                    {safeT('analyzeNow', 'Analyze Now')}
                </button>
            </div>
        );
    }

    if (showLoadingSpinner) {
        return (
            <div className="flex flex-col items-center justify-center h-full space-y-4">
                <div className="relative">
                    <div className="w-16 h-16 border-4 border-purple-200 border-t-purple-600 rounded-full animate-spin"></div>
                    <div className="absolute inset-0 flex items-center justify-center">
                        <Brain size={24} className="text-purple-600 animate-pulse" />
                    </div>
                </div>
                <p className={`${textSecondary} animate-pulse`}>
                    {safeT('processingInsights', 'Processing data and generating insights...')}
                </p>
            </div>
        );
    }

    const errorObj = error ? getFriendlyError(error) : null;

    return (
        // Force LTR for scrollbar position, then set direction back for content
        // Mobile: max-h-[600px] keeps the page from growing indefinitely.
        // Desktop: the dashboard gives this view the column height (down to the parameters panel bottom).
        <div className="max-h-[600px] lg:max-h-none h-full overflow-y-auto px-1 custom-scrollbar" dir="ltr">
            <div className={`p-4 space-y-6 ${isHebrew ? 'rtl' : 'ltr'}`} dir={isHebrew ? 'rtl' : 'ltr'}>
                {error && (
                    <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl relative overflow-hidden">
                        <div className="flex flex-col gap-3 relative z-10">
                            <div className="flex items-start gap-3">
                                <div className="p-2 bg-red-500/20 rounded-full shrink-0">
                                    <AlertTriangle size={24} className="text-red-500" />
                                </div>
                                <div className="flex-1">
                                    <h3 className={`font-bold text-lg ${isLight ? 'text-red-800' : 'text-red-200'}`}>
                                        {errorObj.title}
                                    </h3>
                                    {errorObj.desc && (
                                        <p className={`text-sm ${isLight ? 'text-red-700' : 'text-red-300'} mb-2`}>
                                            {errorObj.desc}
                                        </p>
                                    )}
                                    <details className="text-xs opacity-70 cursor-pointer mt-2">
                                        <summary className="hover:opacity-100 transition-opacity mb-1">
                                            {safeT('errorDetails', 'Show Error Details')}
                                        </summary>
                                        <pre className="p-2 bg-black/20 rounded overflow-x-auto whitespace-pre-wrap">
                                            {error}
                                        </pre>
                                    </details>
                                </div>
                            </div>
                            <div className="flex justify-end mt-2">
                                <button
                                    onClick={handleGenerate}
                                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-medium transition-colors shadow-sm"
                                >
                                    {safeT('tryAgain', 'Try Again')}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {insights && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                        {/* Header Score Section */}
                        {(() => {
                            const radius = 40;
                            const circumference = 2 * Math.PI * radius; // ~251.327
                            const offset = circumference - (insights.readinessScore / 100) * circumference;

                            return (
                                <div className={`${cardClass} rounded-xl p-6 relative overflow-hidden`}>
                                    <div className="absolute top-0 right-0 w-32 h-32 bg-purple-500/10 rounded-full blur-2xl -mr-10 -mt-10"></div>

                                    <div className="flex items-center gap-6">
                                        <div className="relative flex-shrink-0">
                                            <svg className="w-24 h-24 transform -rotate-90" viewBox="0 0 96 96">
                                                {/* Background Circle */}
                                                <circle cx="48" cy="48" r={radius} stroke="currentColor" strokeWidth="8" fill="transparent" className={isLight ? "text-gray-200" : "text-white/10"} />
                                                {/* Progress Circle */}
                                                <circle cx="48" cy="48" r={radius} stroke="currentColor" strokeWidth="8" fill="transparent"
                                                    strokeDasharray={circumference}
                                                    strokeDashoffset={offset}
                                                    strokeLinecap="round"
                                                    className={`${insights.readinessScore > 75 ? 'text-green-500' : insights.readinessScore > 50 ? 'text-yellow-500' : 'text-red-500'} transition-all duration-1000 ease-out`}
                                                />
                                            </svg>
                                            <div className="absolute inset-0 flex items-center justify-center flex-col">
                                                <span className={`text-2xl font-bold ${textPrimary}`}>{insights.readinessScore}</span>
                                            </div>
                                        </div>
                                        <div>
                                            <div className="flex flex-wrap items-center gap-2 mb-2">
                                                <h2 className={`text-xl font-bold ${textPrimary}`}>
                                                    {safeT('readinessScore', 'Readiness Score')}
                                                </h2>
                                                {code && Number.isFinite(code.score) && (
                                                    <button
                                                        type="button"
                                                        data-testid="code-readiness-score"
                                                        onClick={() => setShowScoreCompare(true)}
                                                        title={isHebrew ? 'לחץ להשוואת הקריטריונים: מחושב מול AI' : 'Click to compare the criteria: computed vs AI'}
                                                        className={`inline-flex items-baseline gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border cursor-pointer hover:brightness-110 ${code.score >= 85
                                                            ? (isLight ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30')
                                                            : code.score >= 50
                                                                ? (isLight ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-amber-500/15 text-amber-300 border-amber-500/30')
                                                                : (isLight ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-rose-500/15 text-rose-300 border-rose-500/30')}`}
                                                    >
                                                        {isHebrew ? 'ציון מחושב' : 'Computed score'}
                                                        <bdi className="tabular-nums">{code.score}</bdi>
                                                        <span className="font-normal opacity-75">{isHebrew ? `· AI ${insights.readinessScore}` : `· AI ${insights.readinessScore}`}</span>
                                                    </button>
                                                )}
                                                {showScoreCompare && code && (
                                                    <ScoreCompareWindow
                                                        code={code}
                                                        aiScore={insights.readinessScore}
                                                        aiStatedScore={insights.aiStatedScore}
                                                        aiBreakdown={insights.scoreBreakdown}
                                                        aiAdjustment={insights.scoreAdjustment}
                                                        isHebrew={isHebrew}
                                                        isLight={isLight}
                                                        onClose={() => setShowScoreCompare(false)}
                                                    />
                                                )}
                                            </div>
                                            <p className={`text-sm ${textSecondary} leading-relaxed`}>
                                                {insights.executiveSummary}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Retirement Age Recommendation */}
                        {insights.retirementAgeRecommendation && (
                            <div className={`${cardClass} rounded-xl p-5 border-s-4 border-s-blue-500`}>
                                <div className="flex items-start gap-4">
                                    <div className="p-3 bg-blue-500/10 rounded-lg text-blue-500 shrink-0">
                                        <TrendingUp size={24} />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        {/* Title and ages on the start side; the age table fills the free space at the end side */}
                                        <div className="flex items-start gap-3">
                                        <div className="shrink-0 max-w-full">
                                        <h3 className={`font-bold ${textPrimary} text-lg mb-1`}>
                                            {safeT('aiRecommendedAge', 'AI Recommended Retirement Age')}
                                        </h3>
                                        <div className="flex flex-wrap items-baseline gap-x-2 mb-1">
                                            <span className="text-3xl font-bold text-blue-500">
                                                {insights.retirementAgeRecommendation.recommendedAge}
                                            </span>
                                            <span className={`text-sm ${textSecondary}`}>
                                                ({safeT('current', 'Current Plan')}: {inputs.retirementStartAge})
                                            </span>
                                        </div>
                                        </div>
                                        {code?.checked?.length > 0 && code.checked[0].endBalance !== undefined && (
                                            <AgeScoreStrip
                                                rows={code.checked}
                                                threshold={code.threshold}
                                                recommendedAge={code.recommendedAge}
                                                isHebrew={isHebrew}
                                                isLight={isLight}
                                                textPrimary={textPrimary}
                                                textSecondary={textSecondary}
                                                fmtEnd={fmtEnd}
                                                onOpenAll={() => setShowAllAges(true)}
                                            />
                                        )}
                                        {showAllAges && code?.checked?.length > 0 && (
                                            <AgeScoresWindow
                                                rows={code.checked}
                                                threshold={code.threshold}
                                                recommendedAge={code.recommendedAge}
                                                isHebrew={isHebrew}
                                                isLight={isLight}
                                                onClose={() => setShowAllAges(false)}
                                            />
                                        )}
                                        </div>
                                        {/* Checks of the age, on their own line so the row beside the title leaves room for the age table */}
                                        {code && (
                                        <div className="flex flex-wrap items-baseline gap-x-2 mb-2" data-testid="age-checks-line">
                                            {code?.aiAgeOutOfPlan && (
                                                <span
                                                    data-testid="ai-age-out-of-plan"
                                                    title={isHebrew
                                                        ? `הגיל שה-AI המליץ הוא בגיל סוף התכנית (${inputs.retirementEndAge}) או אחריו: לא נשארות שנות פרישה בתכנית. ה-AI קיבל על כך הודעה${code.aiAgeRounds ? ` ${code.aiAgeRounds === 1 ? 'פעם אחת' : `${code.aiAgeRounds} פעמים`}` : ''} ולא תיקן.`
                                                        : `The AI's age is at or after the plan's end age (${inputs.retirementEndAge}): no retirement years are left in the plan. The AI was told${code.aiAgeRounds ? ` ${code.aiAgeRounds === 1 ? 'once' : `${code.aiAgeRounds} times`}` : ''} and did not revise.`}
                                                    className={`text-sm font-semibold ${isLight ? 'text-rose-600' : 'text-rose-300'}`}
                                                >
                                                    {isHebrew ? 'מחוץ לטווח התכנית' : 'Outside the plan'}
                                                    {code.aiAgeRounds > 0 && (
                                                        <span className="font-normal opacity-80"> ({isHebrew ? `נבדק ${code.aiAgeRounds === 1 ? 'פעם אחת' : `${code.aiAgeRounds} פעמים`}` : `checked ${code.aiAgeRounds}×`})</span>
                                                    )}
                                                </span>
                                            )}
                                            {code?.aiAgeCheck && (
                                                <span
                                                    data-testid="ai-age-check"
                                                    title={isHebrew
                                                        ? `הציון המחושב בגיל שה-AI המליץ (אותה משיכה חודשית)${Number.isFinite(insights.retirementAgeRecommendation.expectedScore) ? `, מול הציון שה-AI ציפה לו: ${insights.retirementAgeRecommendation.expectedScore}` : ''}. חזק: ${code.threshold}+`
                                                        : `Computed score at the AI's age (same monthly withdrawal)${Number.isFinite(insights.retirementAgeRecommendation.expectedScore) ? `, vs the score the AI expected: ${insights.retirementAgeRecommendation.expectedScore}` : ''}. Strong: ${code.threshold}+`}
                                                    className={`text-sm font-semibold ${code.aiAgeCheck.score >= code.threshold
                                                        ? (isLight ? 'text-emerald-700' : 'text-emerald-300')
                                                        : (isLight ? 'text-rose-600' : 'text-rose-300')}`}
                                                >
                                                    {isHebrew ? 'ציון בגיל זה' : 'Score at this age'}: <bdi className="tabular-nums">{code.aiAgeCheck.score}</bdi>
                                                    {Number.isFinite(insights.retirementAgeRecommendation.expectedScore) && (
                                                        <span className="font-normal opacity-80"> ({isHebrew ? 'AI ציפה' : 'AI expected'} <bdi className="tabular-nums">{insights.retirementAgeRecommendation.expectedScore}</bdi>)</span>
                                                    )}
                                                </span>
                                            )}
                                            {code?.aiFirstAgeCheck && insights.retirementAgeRecommendation.firstAge != null && (
                                                <span
                                                    data-testid="ai-age-revised"
                                                    title={isHebrew
                                                        ? `ה-AI המליץ קודם על גיל ${insights.retirementAgeRecommendation.firstAge} (${code.aiFirstAgeCheck.outOfPlan ? 'מחוץ לטווח התכנית' : `ציון מחושב ${code.aiFirstAgeCheck.score}`}${Number.isFinite(insights.retirementAgeRecommendation.firstExpectedScore) ? `, הוא ציפה ל-${insights.retirementAgeRecommendation.firstExpectedScore}` : ''}). קיבל את הקריטריונים בגיל שבחר ותיקן.`
                                                        : `The AI first recommended ${insights.retirementAgeRecommendation.firstAge} (${code.aiFirstAgeCheck.outOfPlan ? 'outside the plan' : `computed score ${code.aiFirstAgeCheck.score}`}${Number.isFinite(insights.retirementAgeRecommendation.firstExpectedScore) ? `, it expected ${insights.retirementAgeRecommendation.firstExpectedScore}` : ''}). It got the criteria at its age and revised.`}
                                                    className={`text-sm ${textSecondary}`}
                                                >
                                                    · {isHebrew ? 'תוקן מ-' : 'revised from '}<bdi className="tabular-nums">{fmtAge(insights.retirementAgeRecommendation.firstAge)}</bdi> ({code.aiFirstAgeCheck.outOfPlan
                                                        ? (isHebrew ? 'מחוץ לתכנית' : 'outside the plan')
                                                        : <>{isHebrew ? 'ציון' : 'score'} <bdi className="tabular-nums">{code.aiFirstAgeCheck.score}</bdi></>})
                                                </span>
                                            )}
                                            {code && (
                                                <span
                                                    data-testid="code-recommended-age"
                                                    title={codeAgeTitle}
                                                    className={`text-sm font-semibold ${isLight ? 'text-slate-700' : 'text-gray-200'}`}
                                                >
                                                    {code?.aiAgeCheck || code?.aiAgeOutOfPlan ? '· ' : ''}{isHebrew ? 'מחושב' : 'Computed'}: <bdi className="tabular-nums">{code.recommendedAge != null ? fmtAge(code.recommendedAge) : (isHebrew ? 'לא נמצא' : 'none')}</bdi>
                                                </span>
                                            )}
                                            {code?.checked?.length > 0 && (
                                                <span data-testid="code-full-age" className={`text-sm ${textSecondary}`}>
                                                    · {fullScoreAge != null
                                                        ? (isHebrew ? <>100 בגיל <bdi className="tabular-nums">{fmtAge(fullScoreAge)}</bdi></> : <>100 at <bdi className="tabular-nums">{fmtAge(fullScoreAge)}</bdi></>)
                                                        : (isHebrew ? `100 לא מושג עד גיל ${Math.ceil(parseFloat(inputs.retirementEndAge)) - 1}` : `100 not reached by ${Math.ceil(parseFloat(inputs.retirementEndAge)) - 1}`)}
                                                </span>
                                            )}
                                        </div>
                                        )}
                                        <p className={`text-sm ${textSecondary} leading-relaxed`}>
                                            {insights.retirementAgeRecommendation.reasoning}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Analysis Grid */}
                        {insights.analysis && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Strengths */}
                            <div className={`${cardClass} rounded-xl p-4 border-s-4 border-s-green-500`}>
                                <h3 className={`flex items-center gap-2 font-semibold ${textPrimary} mb-3`}>
                                    <CheckCircle size={18} className="text-green-500" />
                                    {safeT('strengths', 'Strengths')}
                                </h3>
                                <ul className="space-y-2">
                                    {(insights.analysis.strengths || []).map((str, i) => (
                                        <li key={i} className={`text-sm ${textSecondary} flex items-start gap-2`}>
                                            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-green-500 flex-shrink-0" />
                                            {str}
                                        </li>
                                    ))}
                                </ul>
                            </div>

                            {/* Weaknesses */}
                            <div className={`${cardClass} rounded-xl p-4 border-s-4 border-s-red-500`}>
                                <h3 className={`flex items-center gap-2 font-semibold ${textPrimary} mb-3`}>
                                    <AlertTriangle size={18} className="text-red-500" />
                                    {safeT('attentionNeeded', 'Attention Needed')}
                                </h3>
                                <ul className="space-y-2">
                                    {(insights.analysis.weaknesses || []).map((weak, i) => (
                                        <li key={i} className={`text-sm ${textSecondary} flex items-start gap-2`}>
                                            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-red-500 flex-shrink-0" />
                                            {weak}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                        )}

                        {/* Sensitivity Analysis (New) */}
                        {insights.analysis?.sensitivityAnalysis && (
                            <div className={`${cardClass} rounded-xl p-4 border-s-4 border-s-purple-500`}>
                                <div className="flex items-center gap-2 mb-2">
                                    <Sparkles size={18} className="text-purple-500" />
                                    <h3 className={`font-semibold ${textPrimary}`}>
                                        {safeT('sensitivityInsight', isHebrew ? 'תובנת מפתח: מה באמת משפיע?' : 'Key Insight: What Moves the Needle?')}
                                    </h3>
                                </div>
                                <p className={`text-sm ${textSecondary}`}>
                                    {insights.analysis.sensitivityAnalysis}
                                </p>
                            </div>
                        )}

                        {/* Market Dependency */}
                        {insights.analysis?.marketDependency && (
                        <div className={`${cardClass} rounded-xl p-4`}>
                            <div className="flex items-center gap-2 mb-2">
                                <TrendingUp size={18} className="text-blue-500" />
                                <h3 className={`font-semibold ${textPrimary}`}>
                                    {safeT('marketDependency', 'Market Dependency')}
                                </h3>
                            </div>
                            <p className={`text-sm ${textSecondary}`}>
                                {insights.analysis.marketDependency}
                            </p>
                        </div>
                        )}

                        {/* Recommendations */}
                        {(insights.recommendations?.length > 0) && (
                        <div>
                            <h3 className={`text-lg font-bold ${textPrimary} mb-4 flex items-center gap-2`}>
                                <Target size={20} className="text-purple-500" />
                                {safeT('recommendations', 'Recommendations')}
                            </h3>
                            <div className="grid gap-4">
                                {insights.recommendations.map((rec, i) => (
                                    <div key={i} className={`${cardClass} rounded-xl p-4 hover:border-purple-500/30 transition-colors`}>
                                        <div className="flex justify-between items-start mb-2">
                                            <h4 className={`font-semibold ${textPrimary}`}>{rec.title}</h4>
                                            <span className="text-[10px] uppercase font-bold tracking-wider text-purple-500 bg-purple-500/10 px-2 py-0.5 rounded">
                                                {safeT('impact', 'Impact')}
                                            </span>
                                        </div>
                                        <p className={`text-sm ${textSecondary} mb-2`}>{rec.description}</p>
                                        <div className="flex items-center gap-1 text-xs font-medium text-purple-600/80">
                                            <Shield size={12} />
                                            <span>{rec.impact}</span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                        )}

                        {/* Conclusion */}
                        {insights.conclusion && (
                        <div className={`p-4 rounded-xl bg-gradient-to-r from-blue-600/10 to-purple-600/10 border border-blue-200/20`}>
                            <p className={`text-sm font-medium ${isLight ? 'text-blue-900' : 'text-blue-100'} text-center italic`}>
                                "{insights.conclusion}"
                            </p>
                        </div>
                        )}

                        <div className="text-center pt-4">
                            <button
                                onClick={handleGenerate}
                                className={`text-xs ${textSecondary} hover:text-purple-500 underline transition-colors`}
                            >
                                {safeT('regenerateInsights', 'Regenerate Insights')}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div >
    );
}

export default React.memo(AIInsightsView);
