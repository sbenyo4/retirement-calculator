import React from 'react';
import { Brain, Cpu, Dice5, History, Lock, Percent, PiggyBank, Receipt, ShieldCheck, SlidersHorizontal, Sparkles, Target, TrendingUp } from 'lucide-react';
import { DraggableWindow } from './common/DraggableWindow';
import { scoreFromBreakdown } from '../utils/readinessScore';

// One colour per criterion (icon chip), so the rows are easy to tell apart
const CRITERIA_STYLE = {
    crashes: { icon: ShieldCheck, light: 'bg-violet-100 text-violet-700', dark: 'bg-violet-500/20 text-violet-300' },
    monteCarlo: { icon: Dice5, light: 'bg-sky-100 text-sky-700', dark: 'bg-sky-500/20 text-sky-300' },
    historicalBacktest: { icon: History, light: 'bg-amber-100 text-amber-700', dark: 'bg-amber-500/20 text-amber-300' },
    withdrawalRate: { icon: Percent, light: 'bg-orange-100 text-orange-700', dark: 'bg-orange-500/20 text-orange-300' },
    buffer: { icon: PiggyBank, light: 'bg-teal-100 text-teal-700', dark: 'bg-teal-500/20 text-teal-300' },
    returnMargin: { icon: TrendingUp, light: 'bg-indigo-100 text-indigo-700', dark: 'bg-indigo-500/20 text-indigo-300' },
    budget: { icon: Receipt, light: 'bg-pink-100 text-pink-700', dark: 'bg-pink-500/20 text-pink-300' },
    budgetRatio: { icon: Target, light: 'bg-lime-100 text-lime-700', dark: 'bg-lime-500/20 text-lime-300' },
};

const num = (v) => (Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 10) / 10) : '–');

/** Share of the maximum → colour: green ≥ 75%, amber ≥ 40%, red below */
function tone(ratio, isLight) {
    if (!Number.isFinite(ratio)) return { text: isLight ? 'text-slate-400' : 'text-gray-500', bar: isLight ? 'bg-slate-300' : 'bg-white/20' };
    if (ratio >= 0.75) return { text: isLight ? 'text-emerald-700' : 'text-emerald-300', bar: 'bg-emerald-500' };
    if (ratio >= 0.4) return { text: isLight ? 'text-amber-700' : 'text-amber-300', bar: 'bg-amber-500' };
    return { text: isLight ? 'text-rose-700' : 'text-rose-300', bar: 'bg-rose-500' };
}

function PointsBar({ points, max, isLight }) {
    const has = Number.isFinite(Number(points)) && max > 0;
    const ratio = has ? Math.max(0, Math.min(1, Number(points) / max)) : NaN;
    const t = tone(ratio, isLight);
    return (
        <div className="min-w-0">
            <div className={`text-xs font-bold tabular-nums ${t.text}`}>{has ? `${num(points)}/${num(max)}` : '–'}</div>
            <div className={`mt-1 h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                {has && <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${Math.max(ratio * 100, ratio > 0 ? 4 : 0)}%` }} />}
            </div>
        </div>
    );
}

function DiffChip({ diff, isLight, isHebrew }) {
    if (!Number.isFinite(diff) || Math.abs(diff) < 0.5) return null;
    const up = diff > 0;
    return (
        <span
            title={isHebrew ? (up ? 'ה-AI נתן יותר' : 'ה-AI נתן פחות') : (up ? 'The AI gave more' : 'The AI gave less')}
            className={`inline-flex items-center px-1.5 py-px rounded-full text-[10px] font-bold tabular-nums ${up
                ? (isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-500/20 text-amber-300')
                : (isLight ? 'bg-sky-100 text-sky-800' : 'bg-sky-500/20 text-sky-300')}`}
            dir="ltr"
        >
            {up ? '+' : '−'}{num(Math.abs(diff))}
        </span>
    );
}

function ScoreTile({ label, icon: Icon, score, accent, isLight, testId }) {
    const has = Number.isFinite(score);
    const t = tone(has ? score / 100 : NaN, isLight);
    return (
        <div className={`flex-1 min-w-0 rounded-xl border px-3 py-2 ${accent}`}>
            <div className={`flex items-center gap-1.5 text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-gray-300'}`}>
                <Icon size={14} />
                {label}
            </div>
            <div className="flex items-baseline gap-1 mt-1">
                <span className={`text-2xl font-bold tabular-nums ${t.text}`} data-testid={testId}>{has ? score : '–'}</span>
                <span className={`text-[11px] ${isLight ? 'text-slate-400' : 'text-gray-500'}`}>/100</span>
            </div>
            <div className={`mt-2 h-2 rounded-full overflow-hidden ${isLight ? 'bg-slate-100' : 'bg-white/10'}`}>
                {has && <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />}
            </div>
        </div>
    );
}

/** Computed score vs the AI's, criterion by criterion */
export function ScoreCompareWindow({ code, aiScore, aiStatedScore, aiBreakdown, aiAdjustment, isHebrew, isLight, onClose }) {
    const ai = new Map((Array.isArray(aiBreakdown) ? aiBreakdown : []).filter((b) => b && b.key).map((b) => [b.key, b]));
    const hasAi = ai.size > 0;
    const muted = isLight ? 'text-slate-500' : 'text-gray-400';
    const components = code?.components || [];
    const extraAi = [...ai.values()].filter((b) => !components.some((c) => c.key === b.key));
    const adj = Number(aiAdjustment?.points);
    const sumMax = components.reduce((s, c) => s + c.max, 0);
    const sumCode = components.reduce((s, c) => s + c.points, 0);
    const aiScored = [...ai.values()].filter((b) => Number.isFinite(Number(b.points)) && Number(b.max) > 0);
    const sumAi = aiScored.reduce((s, b) => s + Math.max(0, Math.min(Number(b.max), Number(b.points))), 0);
    const sumAiMax = aiScored.reduce((s, b) => s + Number(b.max), 0);
    const rowCls = (i) => `grid grid-cols-[minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,2.4fr)] gap-3 items-center px-3 py-1 rounded-lg ${i % 2
        ? (isLight ? 'bg-slate-50' : 'bg-white/[0.03]')
        : ''}`;
    const gap = Number.isFinite(aiScore) && Number.isFinite(code?.score) ? aiScore - code.score : null;
    // The score the AI's own points lead to (same clamped formula as scoreFromBreakdown in readinessScore.js)
    const capLimit = Number.isFinite(code?.cap) ? code.cap : 100;
    const aiImplied = scoreFromBreakdown(aiBreakdown, Number.isFinite(adj) ? adj : 0, capLimit);
    // Gap = (the AI's points vs the computed ones) + (the AI's score vs its own points)
    const gapFromCriteria = aiImplied != null && Number.isFinite(code?.score) ? aiImplied - code.score : null;
    const gapUnexplained = aiImplied != null && Number.isFinite(aiScore) ? aiScore - aiImplied : null;
    // The AI wrote a different number than its own points lead to: the score was recomputed from its points
    const statedDiffers = Number.isFinite(aiStatedScore) && Number.isFinite(aiScore) && aiStatedScore !== aiScore;
    const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`;
    const missingAi = hasAi ? components.filter((c) => !ai.has(c.key)) : [];

    return (
        <DraggableWindow
            testId="score-compare-window"
            title={isHebrew ? 'ציון מחושב מול ציון AI' : 'Computed score vs AI score'}
            subtitle={isHebrew
                ? 'אותם קריטריונים: הנקודות שכל אחד נתן. ציון = נקודות / מקסימום × 100, אחרי תקרות'
                : 'Same criteria: the points each one gave. Score = points / maximum × 100, after caps'}
            icon={Brain}
            iconClass={isLight ? 'bg-purple-100 text-purple-700' : 'bg-purple-500/20 text-purple-300'}
            isLight={isLight}
            dir={isHebrew ? 'rtl' : 'ltr'}
            maxWidthClass="max-w-5xl"
            closeLabel={isHebrew ? 'סגור' : 'Close'}
            onClose={onClose}
        >
            {/* The two scores */}
            <div className="flex items-stretch gap-3 mb-3">
                <ScoreTile
                    label={isHebrew ? 'ציון מחושב' : 'Computed score'}
                    icon={Cpu}
                    score={code?.score}
                    accent={isLight ? 'border-blue-200 bg-blue-50/60' : 'border-blue-400/25 bg-blue-500/10'}
                    isLight={isLight}
                    testId="score-compare-code"
                />
                <div className="flex flex-col items-center justify-center shrink-0 px-1">
                    <span className={`text-[11px] ${muted}`}>{isHebrew ? 'פער' : 'Gap'}</span>
                    <span className={`text-base font-bold tabular-nums ${gap == null || Math.abs(gap) < 1 ? muted : gap > 0 ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-sky-700' : 'text-sky-300')}`} dir="ltr">
                        {gap == null ? '–' : `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${Math.abs(gap)}`}
                    </span>
                </div>
                <ScoreTile
                    label="AI"
                    icon={Sparkles}
                    score={Number.isFinite(aiScore) ? aiScore : NaN}
                    accent={isLight ? 'border-purple-200 bg-purple-50/60' : 'border-purple-400/25 bg-purple-500/10'}
                    isLight={isLight}
                    testId="score-compare-ai"
                />
            </div>
            {/* Where the gap comes from */}
            {gap != null && gapFromCriteria != null && (
                <div className={`mb-3 rounded-lg border px-3 py-2 text-[11px] space-y-1 ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-white/[0.03]'}`} data-testid="score-gap-explain">
                    <div className="font-semibold">{isHebrew ? `מאיפה הפער (${signed(gap)})` : `Where the gap comes from (${signed(gap)})`}</div>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className={muted}>{isHebrew ? 'מהקריטריונים (הנקודות של ה-AI מול המחושבות):' : 'From the criteria (AI points vs computed):'}</span>
                        <span className="font-bold tabular-nums" dir="ltr">{signed(gapFromCriteria)}</span>
                        <span className={muted}>{isHebrew ? `(לפי הנקודות שלו ה-AI היה צריך לתת ${aiImplied})` : `(its own points lead to ${aiImplied})`}</span>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className={muted}>{isHebrew ? 'לא מוסבר בנקודות (הציון שה-AI נתן מול הנקודות שלו):' : 'Not explained by points (the AI score vs its own points):'}</span>
                        <span className={`font-bold tabular-nums ${Math.abs(gapUnexplained) >= 3 ? (isLight ? 'text-rose-700' : 'text-rose-300') : ''}`} dir="ltr">{signed(gapUnexplained)}</span>
                        {statedDiffers && (
                            <span className={muted} data-testid="score-ai-stated">
                                {isHebrew
                                    ? `(ה-AI כתב ${aiStatedScore}, לא לפי הנקודות שלו — הציון חושב מהנקודות)`
                                    : `(the AI wrote ${aiStatedScore}, not matching its points — the score is computed from its points)`}
                            </span>
                        )}
                        {Math.abs(gapUnexplained) >= 3 && (
                            <span className={isLight ? 'text-rose-700' : 'text-rose-300'}>
                                {isHebrew ? '— ה-AI לא עקבי עם הניקוד של עצמו' : '— the AI is not consistent with its own points'}
                                {Number.isFinite(code?.cap) && code.cap < 100 && aiScore === code.cap ? (isHebrew ? ` (נתן בדיוק את התקרה ${code.cap})` : ` (it gave exactly the cap ${code.cap})`) : ''}
                            </span>
                        )}
                    </div>
                    {missingAi.length > 0 && (
                        <div className={muted}>
                            {isHebrew ? 'ה-AI לא ניקד: ' : 'Not scored by the AI: '}{missingAi.map((c) => (isHebrew ? c.he : c.en)).join(', ')}
                            {isHebrew ? ' — הם לא נכנסים לחישוב הנקודות שלו' : ' — left out of its points'}
                        </div>
                    )}
                </div>
            )}
            {Number.isFinite(code?.cap) && code.cap < 100 && (
                <div className={`flex items-center gap-1.5 mb-3 px-3 py-1.5 rounded-lg text-[11px] font-medium ${isLight ? 'bg-rose-50 text-rose-700' : 'bg-rose-500/10 text-rose-300'}`}>
                    <Lock size={13} />
                    {isHebrew ? `תקרה לשני הציונים: ${code.cap}` : `Cap on both scores: ${code.cap}`}
                </div>
            )}

            {/* Criteria */}
            <div className={`${rowCls(1)} !bg-transparent text-[11px] font-semibold ${muted}`}>
                <span>{isHebrew ? 'קריטריון' : 'Criterion'}</span>
                <span>{isHebrew ? 'מחושב' : 'Computed'}</span>
                <span>AI</span>
                <span>{isHebrew ? 'הערת AI' : 'AI note'}</span>
            </div>
            <div className="space-y-0.5">
                {components.map((c, i) => {
                    const a = ai.get(c.key);
                    const st = CRITERIA_STYLE[c.key] || { icon: SlidersHorizontal, light: 'bg-slate-100 text-slate-600', dark: 'bg-white/10 text-gray-300' };
                    const Icon = st.icon;
                    return (
                        <div key={c.key} className={rowCls(i)} data-testid={`score-row-${c.key}`}>
                            <div className="flex items-center gap-2 min-w-0">
                                <span className={`shrink-0 p-1 rounded-lg ${isLight ? st.light : st.dark}`}><Icon size={13} /></span>
                                <div className="min-w-0">
                                    <div className="text-xs font-semibold">{isHebrew ? c.he : c.en}</div>
                                    <div className={`text-[11px] tabular-nums ${muted}`}><bdi>{isHebrew ? c.detailHe : c.detailEn}</bdi></div>
                                </div>
                            </div>
                            <PointsBar points={c.points} max={c.max} isLight={isLight} />
                            <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                    <div className="flex-1 min-w-0"><PointsBar points={a?.points} max={a ? Number(a.max ?? c.max) : c.max} isLight={isLight} /></div>
                                    <DiffChip diff={a ? Number(a.points) - Number(c.points) : NaN} isLight={isLight} isHebrew={isHebrew} />
                                </div>
                            </div>
                            <div className={`text-[11px] ${muted}`}>{a?.note || (hasAi ? (isHebrew ? 'ה-AI לא ניקד' : 'Not scored by the AI') : '')}</div>
                        </div>
                    );
                })}
                {extraAi.map((a, i) => (
                    <div key={a.key} className={rowCls(components.length + i)}>
                        <div className="text-xs font-semibold">{a.key}</div>
                        <div className={`text-[11px] ${muted}`}>{isHebrew ? 'אין נתון בחישוב' : 'No data in the computation'}</div>
                        <PointsBar points={a.points} max={Number(a.max)} isLight={isLight} />
                        <div className={`text-[11px] ${muted}`}>{a.note || ''}</div>
                    </div>
                ))}
            </div>

            {/* Totals */}
            <div className={`mt-2 pt-2 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                <div className={rowCls(1)}>
                    <div className="text-xs font-bold">{isHebrew ? 'סה״כ נקודות' : 'Total points'}</div>
                    <PointsBar points={sumCode} max={sumMax} isLight={isLight} />
                    <PointsBar points={hasAi ? sumAi : NaN} max={sumAiMax || sumMax} isLight={isLight} />
                    <div />
                </div>
                {Number.isFinite(adj) && adj !== 0 && (
                    <div className={rowCls(0)} data-testid="score-row-adjustment">
                        <div className="text-xs font-semibold">{isHebrew ? 'התאמת שיקול דעת (AI)' : 'Judgement adjustment (AI)'}</div>
                        <div className={muted}>–</div>
                        <div className={`text-xs font-bold tabular-nums ${adj > 0 ? (isLight ? 'text-amber-700' : 'text-amber-300') : (isLight ? 'text-sky-700' : 'text-sky-300')}`} dir="ltr">{adj > 0 ? '+' : ''}{num(adj)}</div>
                        <div className={`text-[11px] ${muted}`}>{aiAdjustment?.reason || ''}</div>
                    </div>
                )}
            </div>

            {!hasAi && (
                <p className={`px-3 pt-2 text-[11px] ${muted}`}>
                    {isHebrew ? 'פירוט הנקודות של ה-AI יופיע אחרי הרצה חדשה של ה-AI.' : "The AI's points appear after a new AI run."}
                </p>
            )}
            <p className={`px-3 pt-2 text-[11px] ${muted}`}>
                {isHebrew
                    ? 'צבע הנקודות: ירוק ≥ 75% מהמקסימום, כתום ≥ 40%, אדום מתחת. תג ליד ה-AI: כתום — נתן יותר, תכלת — פחות.'
                    : 'Points colour: green ≥ 75% of the maximum, amber ≥ 40%, red below. Tag next to the AI: amber — gave more, blue — less.'}
            </p>
        </DraggableWindow>
    );
}
