import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Table2 } from 'lucide-react';
import { DraggableWindow } from '../common/DraggableWindow';
import { createSimulationWorker, createWorkerChannel } from '../../hooks/workerChannel';
import { capeToWithdrawalRate } from '../../utils/calculators/helpers';

function strategyExplanation(key, inputs, he) {
    const gross = inputs.fourPercentMode === 'gross';
    const rate = inputs.withdrawalPercentage ?? 4;
    const cape = parseFloat(inputs.capeRatio) || 33.5;
    const capeRate = Number((100 * capeToWithdrawalRate(cape)).toFixed(2));
    switch (key) {
        case 'fixed': return he
            ? 'התיק משלים את יעד ההכנסה של כל שנה אחרי קיזוז הכנסות נוספות. גם כשהשוק יורד, היעד נשאר בעינו.'
            : 'The portfolio covers each year’s income target after other income. Market losses do not lower the target.';
        case 'fourPercent': return he
            ? `המשיכה החודשית היא 4% מההון במועד הפרישה חלקי 12, ${gross ? 'לפני מס' : 'אחרי מס'}. שינוי ביתרת התיק בהמשך אינו משנה את סכום הבסיס.`
            : `The monthly draw is 4% of the initial retirement balance divided by 12, ${gross ? 'before' : 'after'} tax. Later market changes do not change the base amount.`;
        case 'percentage': return he
            ? `בכל חודש מושכים מהיתרה הנוכחית לפי שיעור שנתי של ${rate}% לפני מס. כשהתיק קטן, גם המשיכה קטנה ועלולה לרדת מתחת ליעד.`
            : `Each month’s gross draw uses an annual rate of ${rate}% of the current balance. If the balance falls, income may fall below target.`;
        case 'dynamic': return he
            ? 'אחת לשנה משווים את התשואה בפועל לצפי. פער של יותר משתי נקודות אחוז מעלה או מוריד את יעד המשיכה ב־10%, בכפוף למגבלות הסכום.'
            : 'Once a year, returns more than two percentage points above or below expectations raise or lower the withdrawal target by 10%, within limits.';
        case 'guardrails': return he
            ? 'אחת לשנה בודקים את שיעור המשיכה ביחס לתיק. אם הוא גבוה ביותר מ־20% מהשיעור ההתחלתי, מקטינים את המשיכה ב־10%. אם הוא נמוך ביותר מ־20%, מגדילים אותה ב־10%, בכפוף לגבולות.'
            : 'At each annual review, a withdrawal rate more than 20% above its initial level triggers a 10% cut. More than 20% below it triggers a 10% increase, within limits.';
        case 'interestOnly': return he
            ? 'מושכים את הרווח החיובי של החודש, בניכוי מס. בחודש של הפסד אין משיכה שוטפת, וההפסד מקטין את יתרת התיק.'
            : 'Withdraws positive monthly gains after tax. A losing month pays no regular withdrawal and reduces the portfolio balance.';
        case 'vpw': return he
            ? 'בכל חודש מחשבים מחדש כמה אפשר למשוך מהיתרה לפי התשואה הצפויה ומספר החודשים שנותרו. השיטה מכוונת לניצול היתרה עד סוף התקופה.'
            : 'Each month the remaining balance is spread over the months left using expected returns. The aim is to spend down the portfolio by the end.';
        case 'cape': return he
            ? `לפי מכפיל הרווח המתואם לשוק (CAPE) של ${cape}, שיעור המשיכה השנתי הוא ${capeRate}% לפני מס מהיתרה הנוכחית. ככל שהמכפיל גבוה יותר, שיעור המשיכה יורד עד לרצפה של 2.5%.`
            : `A CAPE ratio of ${cape} gives an annual gross draw of ${capeRate}% of the current balance. Higher valuations lower the rate down to a 2.5% floor.`;
        default: return '';
    }
}

export default function StrategyComparison({ inputs, strategies, language, light, formatCurrency, onClose }) {
    const he = language === 'he';
    const [attempt, setAttempt] = useState(0);
    const [job, setJob] = useState(null);
    const [sort, setSort] = useState({ key: 'coverage', descending: true });
    const [inspected, setInspected] = useState(null);
    const activeKey = inputs.withdrawalStrategy || 'fixed';
    const explained = strategies.find(item => item.key === (inspected ?? activeKey)) ?? strategies[0];
    const descriptionId = React.useId();
    const state = job?.inputs === inputs && job.attempt === attempt ? job : null;
    const result = state?.result;
    useEffect(() => {
        const channel = createWorkerChannel(createSimulationWorker);
        const { pensionMaslekaSummary: _summary, pensionAIInsight: _insight, ...plan } = inputs;
        const fail = () => setJob({ inputs, attempt, failed: true });
        const started = channel.run({ type: 'strategies', inputs: plan },
            result => setJob({ inputs, attempt, result }), fail,
            progress => setJob({ inputs, attempt, progress }));
        if (!started) fail();
        return () => channel.dispose();
    }, [inputs, attempt]);

    const muted = light ? 'text-slate-600' : 'text-slate-300';
    const border = light ? 'border-slate-200' : 'border-white/10';
    const percent = n => <bdi>{n}%</bdi>;
    const columns = [
        ['funding', he ? 'מימון משיכות' : 'Withdrawals funded', percent],
        ['coverage', he ? 'עמידה ביעד' : 'Target met', percent],
        ['shortfallMonths', he ? 'חודשי חוסר' : 'Months short', n => n.toFixed(1)],
        ['averageNet', he ? 'משיכה נטו לחודש' : 'Net / month', formatCurrency],
        ['median', he ? 'יתרה חציונית' : 'Median balance', formatCurrency],
        ['p10', he ? 'יתרה באחוזון 10' : 'P10 balance', formatCurrency],
    ];
    const rows = result?.rows.map(row => ({ ...strategies.find(item => item.key === row.key), ...row }))
        .sort((a, b) => {
            const x = a[sort.key], y = b[sort.key];
            if (x == null || y == null) return Number(x == null) - Number(y == null);
            return (sort.descending ? y - x : x - y) || a.shortfallMonths - b.shortfallMonths;
        });
    const ages = <bdi dir="ltr">{inputs.retirementStartAge}–{inputs.retirementEndAge}</bdi>;
    return (
        <DraggableWindow title={he ? 'השוואת אסטרטגיות משיכה' : 'Withdrawal strategy comparison'}
            subtitle={<span className="text-[13px]">{he ? 'גילי פרישה' : 'Retirement ages'} {ages} · {he ? 'יעד חודשי בסיסי' : 'Base monthly target'} <bdi>{formatCurrency(Number(inputs.monthlyNetIncomeDesired))}</bdi></span>}
            isLight={light} dir={he ? 'rtl' : 'ltr'} icon={Table2} onClose={onClose}
            closeLabel={he ? 'סגור' : 'Close'} maxWidthClass="max-w-5xl">
            {state?.failed ? (
                <div role="alert" className="flex items-center gap-3 text-sm">
                    {he ? 'חישוב ההשוואה נכשל.' : 'Comparison failed.'}
                    <button type="button" className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5" onClick={() => setAttempt(n => n + 1)}>
                        {he ? 'ניסיון חוזר' : 'Retry'}
                    </button>
                </div>
            ) : !result ? (
                <div role="status" className={`py-4 text-sm ${muted}`}>
                    {he ? 'מריץ תרחישי שוק זהים לכל האסטרטגיות' : 'Running the same markets for each strategy'} · <bdi>{state?.progress ?? 0}%</bdi>
                    <progress max={100} value={state?.progress ?? 0} className="mt-2 block w-full h-1.5 accent-blue-500" />
                </div>
            ) : (
                <div className="space-y-3 text-sm">
                    <p className={muted}>{he
                        ? `${result.iterations} תרחישי שוק זהים לכל אסטרטגיה · לחצו על כותרת למיון. השורה הכחולה מסמנת את האסטרטגיה בחישוב הנוכחי.`
                        : `${result.iterations} identical market scenarios per strategy · Select a column to sort. Blue marks the current strategy.`}</p>
                    <div className={`overflow-x-auto custom-scrollbar rounded-xl border ${border}`}>
                        <table className="w-full text-xs text-center tabular-nums whitespace-nowrap">
                            <thead className={`${muted} ${light ? 'bg-slate-50' : 'bg-black/15'}`}>
                                <tr>
                                    <th className="text-start px-3 font-medium">{he ? 'אסטרטגיה' : 'Strategy'}</th>
                                    {columns.map(([key, label]) => {
                                        const active = sort.key === key;
                                        const Icon = !active ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp;
                                        return <th key={key} aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
                                            <button type="button" className="flex items-center gap-1 mx-auto font-medium px-2 py-2.5 hover:underline"
                                                onClick={() => setSort({ key, descending: active ? !sort.descending : key !== 'shortfallMonths' })}>
                                                {label}<Icon size={12} className={active ? '' : 'opacity-50'} />
                                            </button>
                                        </th>;
                                    })}
                                </tr>
                            </thead>
                            <tbody>{rows.map(row => {
                                const current = row.key === activeKey;
                                const inspect = () => setInspected(row.key);
                                return <tr key={row.key} onMouseEnter={inspect} onClick={inspect}
                                    className={`cursor-pointer border-t ${border} ${current
                                    ? (light ? 'bg-blue-50 text-blue-800' : 'bg-blue-500/15 text-blue-200')
                                    : inspected === row.key ? (light ? 'bg-slate-100' : 'bg-white/10') : ''}`}>
                                    <th scope="row" className="px-3 py-2.5 text-start font-medium">
                                        <button type="button" onFocus={inspect} aria-describedby={explained.key === row.key ? descriptionId : undefined}
                                            className={`rounded focus-visible:outline-blue-400 ${inspected === row.key ? 'underline underline-offset-4' : ''}`}>
                                            <span className="inline-block rounded-full w-2 h-2 me-2" style={{ backgroundColor: row.color }} />
                                            {row.key === 'percentage' ? <bdi>{inputs.withdrawalPercentage ?? 4}% {he ? 'מהתיק' : 'of portfolio'}</bdi> : row.label}
                                        </button>
                                    </th>
                                    {row.failed ? <td colSpan={columns.length}>{he ? 'לא ניתן לחשב אסטרטגיה זו' : 'Unavailable for this plan'}</td> :
                                        columns.map(([key, , format]) => <td key={key} className={`px-2 ${key === 'coverage' ? (light ? 'text-teal-800 font-semibold' : 'text-teal-200 font-semibold') : ''}`}>
                                            <bdi>{row[key] == null ? '—' : format(row[key])}</bdi>
                                        </td>)}
                                </tr>;
                            })}</tbody>
                        </table>
                    </div>
                    <div className={`leading-5 space-y-2 ${muted}`}>
                        <p id={descriptionId} aria-live="polite" className="min-h-10 border-s-2 ps-3" style={{ borderColor: explained.color }}>
                            <strong className={`me-2 font-semibold ${light ? 'text-slate-900' : 'text-white'}`}><bdi>{explained.label}</bdi></strong>
                            {strategyExplanation(explained.key, inputs, he)}
                        </p>
                        <p>{he ? 'מימון בודק אם התיק כיסה את המשיכות. עמידה ביעד בודקת את ההכנסה בכל חודש, כולל הכנסות נוספות. חודשי החוסר והמשיכה נטו הם ממוצעים בסימולציות. היתרות הן לסוף התקופה.' :
                            'Funding checks scheduled withdrawals. Target coverage checks monthly income including other sources. Months short and net withdrawals are simulation averages. Balances are end-of-period estimates.'}</p>
                    </div>
                </div>
            )}
        </DraggableWindow>
    );
}
