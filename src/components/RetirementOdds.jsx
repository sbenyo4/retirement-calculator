import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { HeatmapFrame } from './HeatmapFrame';
import { retirementGrid, moveOddsGrid, revealOddsCell } from '../utils/retirementOdds';

const fmt = value => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
const tone = (pct, light) => {
    if (pct >= 95) return light ? 'bg-teal-400 text-slate-900' : 'bg-teal-500 text-slate-950';
    if (pct >= 90) return light ? 'bg-emerald-300 text-slate-900' : 'bg-emerald-700 text-white';
    if (pct >= 80) return light ? 'bg-emerald-100 text-slate-900' : 'bg-emerald-900 text-emerald-50';
    if (pct >= 65) return light ? 'bg-red-300 text-slate-900' : 'bg-red-800/60 text-red-50';
    if (pct >= 40) return light ? 'bg-red-400 text-slate-950' : 'bg-red-900/80 text-red-100';
    return light ? 'bg-red-500 text-slate-950' : 'bg-red-950/90 text-red-100';
};

export function RetirementOdds({ inputs, light, he }) {
    const base = useMemo(() => retirementGrid(inputs), [inputs]);
    const [grid, setGrid] = useState(base);
    const { ages, visible, amounts, income, start, first, step } = grid;
    const shifted = first !== base.first || amounts[0] !== base.amounts[0];
    const [cells, setCells] = useState(new Map());
    const [selected, setSelected] = useState(null);
    const [amount, setAmount] = useState(String(income));
    const [threshold, setThreshold] = useState('90');
    const [search, setSearch] = useState(null);
    const [failed, setFailed] = useState(false);
    const worker = useRef(null);
    const request = useRef(0);
    const remember = cell => setCells(prev => new Map(prev).set(cell.age + '/' + cell.amount, cell));

    useEffect(() => {
        if (!ages.length) return;
        let active = true;
        try {
            const instance = new Worker(new URL('../workers/retirementOdds.worker.js', import.meta.url), { type: 'module' });
            worker.current = instance;
            instance.onerror = () => { if (active) setFailed(true); };
            instance.onmessage = ({ data }) => {
                if (!active) return;
                if (data.type === 'error') setFailed(true);
                if (data.type === 'cell') remember(data.value);
                if (data.type === 'search' && data.id === request.current) {
                    setSearch(data);
                    if (data.done && data.value) {
                        const match = data.value;
                        remember(match);
                        setSelected(match);
                        setGrid(current => revealOddsCell(current, match));
                    }
                }
            };
            instance.postMessage({ inputs, grid: base });
        } catch {
            setFailed(true);
        }
        return () => { active = false; worker.current?.terminate(); };
    }, [inputs, base, ages.length]);

    useEffect(() => {
        if (grid !== base) worker.current?.postMessage({ grid });
    }, [grid, base]);

    const cancel = () => {
        request.current++;
        if (search && !search.done) worker.current?.postMessage({ id: request.current });
        setSearch(null);
    };
    const run = event => {
        event.preventDefault();
        if (search && !search.done) return cancel();
        const id = ++request.current;
        setSearch({ done: false, value: null });
        worker.current.postMessage({ id, ages, amount: Number(amount), threshold: Number(threshold) });
    };
    const muted = light ? 'text-slate-600' : 'text-slate-300';
    const field = `rounded-lg px-2 py-1.5 border tabular-nums focus:ring-2 focus:ring-blue-400 ${light ? 'bg-white border-slate-300' : 'bg-slate-900/50 border-white/20'}`;
    const accent = light ? 'text-blue-700' : 'text-blue-200';
    const currency = he ? '₪' : '$';
    const count = visible.length * amounts.length;
    const ready = visible.reduce((sum, age) => sum + amounts.filter(value => cells.has(age + '/' + value)).length, 0);
    const detail = selected ?? cells.get(start + '/' + income) ?? cells.values().next().value;
    const reset = () => {
        cancel();
        setSelected(null);
        setGrid(base);
        setAmount(String(income));
        worker.current.postMessage({ grid: base });
    };
    const busy = search && !search.done;
    const spending = [...amounts].reverse();
    const match = search?.done ? search.value : null;
    const ageBadge = `font-bold tabular-nums ${light ? 'text-orange-700' : 'text-orange-300'}`;
    if (failed || !count) return <p role="alert" className="relative p-4 text-sm">
        {!count ? (he ? 'נדרש לפחות חודש פרישה אחד.' : 'At least one retirement month is required.') :
            (he ? 'לא ניתן לחשב את התרחישים. בדקו את נתוני התוכנית ופתחו מחדש את המפה.' : 'Unable to calculate scenarios. Check the plan and reopen the map.')}
    </p>;
    return (
        <div className="relative z-10 overflow-auto custom-scrollbar p-4 space-y-3 text-sm">
            <form onSubmit={run} className="flex items-center gap-3 flex-wrap">
                <h3 className="font-semibold">{he ? 'גיל הפרישה המוקדם ביותר' : 'Earliest retirement age'}</h3>
                <label className="flex gap-2 items-center text-xs">{he ? 'הוצאה חודשית ₪' : 'Monthly spending $'}
                    <input className={`${field} w-28`} dir="ltr" type="number" required min="0" step="0.01" value={amount}
                        onChange={e => { cancel(); setAmount(e.target.value); }} />
                </label>
                <label className="flex gap-2 items-center text-xs">{he ? 'סף הצלחה %' : 'Target %'}
                    <input className={`${field} w-20`} dir="ltr" type="number" required min="1" max="100" step="0.1" value={threshold}
                        onChange={e => { cancel(); setThreshold(e.target.value); }} />
                </label>
                <button type="submit" className="flex gap-1.5 items-center text-xs rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3 py-2">
                    <Search size={14} />{busy ? (he ? 'עצירה' : 'Stop') : (he ? 'חיפוש גיל' : 'Find age')}
                </button>
            </form>
            <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${search ? accent : muted}`} role="status">
                <span className="flex items-center gap-1"><i className="h-3 w-3 border-2 border-blue-500" />{he ? 'תכנון בפרופיל' : 'Profile plan'}</span>
                {!search ? (he ? 'החיפוש מתחיל בגיל הנוכחי וממשיך בגילים שנתיים לפי מועד הפרישה המתוכנן.' : 'Tests your current age, then annual steps aligned with your planned retirement age.') :
                    busy ? (he ? 'חיפוש לפי גיל · ' : 'Searching by age · ') + fmt(search.value ?? ages[0]) :
                    match ? <span className="flex items-center gap-1.5">
                        <i className={`h-3 w-3 border-2 ${light ? 'border-orange-700' : 'border-orange-300'}`} />
                        {he ? 'הגיל הראשון שעומד בסף בבדיקה שנתית' : 'First qualifying age in annual search'}
                        <strong className={`${ageBadge} text-base leading-4`}>{he ? 'גיל' : 'Age'} <bdi>{fmt(match.age)}</bdi></strong>
                        <bdi>{match.pct}%</bdi>
                    </span> : (he ? 'אף גיל שנבדק לא עמד בסף שנבחר.' : 'No tested age reached this target.')}
            </div>
            <HeatmapFrame isLight={light} isRTL={he}
                currentXVal={start} currentYVal={income} gridData={{ xValues: visible, yValues: spending }}
                isModified={shifted} onReset={reset} resetTitle={he ? 'חזרה למפה המקורית' : 'Restore original map'}
                onMoveX={delta => setGrid(current => moveOddsGrid(current, delta, 0))}
                onMoveY={delta => setGrid(current => moveOddsGrid(current, 0, delta))}
                xAxis={{
                    label: he ? 'גיל פרישה' : 'Retirement age', tolerance: 0,
                    format: age => age === match?.age
                        ? <strong className={`${ageBadge} md:text-sm`}>{he ? 'גיל ' : ''}{fmt(age)}</strong>
                        : he ? `גיל ${fmt(age)}` : fmt(age),
                    lowerLabel: he ? 'פרישה מוקדמת יותר' : 'Earlier retirement',
                    higherLabel: he ? 'פרישה מאוחרת יותר' : 'Later retirement',
                    lowerDisabled: busy || first === 0, higherDisabled: busy || first + visible.length >= ages.length,
                }}
                yAxis={{
                    label: he ? 'הוצאה חודשית' : 'Monthly spending', tolerance: 0,
                    format: value => <bdi>{fmt(value)} {currency}</bdi>,
                    lowerLabel: he ? 'הוצאה נמוכה יותר' : 'Lower spending',
                    higherLabel: he ? 'הוצאה גבוהה יותר' : 'Higher spending',
                    lowerDisabled: busy || amounts[0] < step, higherDisabled: busy,
                }}
                status={<span className={`text-xs ${muted}`}>{ready < count ? (he ? 'מחשב ' : 'Calculating ') : '✓ '}<bdi>{ready}/{count}</bdi></span>}>
                {spending.map(value => visible.map(age => {
                    const cell = cells.get(age + '/' + value);
                    const original = age === start && value === income;
                    const recommended = match?.age === age && match.amount === value;
                    const chosen = detail?.age === age && detail.amount === value;
                    const frame = recommended
                        ? (light ? 'ring-2 ring-orange-700' : 'ring-2 ring-orange-300')
                        : original ? 'ring-2 ring-blue-500' : 'border border-white/5 hover:border-white/20';
                    return (
                        <button key={age + '/' + value} type="button" disabled={!cell} aria-pressed={chosen}
                            onClick={() => { setSelected(cell); if (value !== Number(amount) || busy) cancel(); setAmount(String(value)); }}
                            className={`relative h-9 md:h-12 flex items-center justify-center p-0.5 tabular-nums transition-all enabled:hover:brightness-110 ring-inset
                                ${cell ? tone(cell.pct, light) : (light ? 'bg-slate-100 text-slate-400' : 'bg-slate-900/60 text-slate-500')}
                                ${frame} ${original || recommended ? 'text-[10px] md:text-sm font-bold' : 'text-[9px] md:text-[11px] font-semibold'}
                                ${chosen && !recommended ? 'underline underline-offset-4' : ''}`}>
                            {original && recommended && <span className="absolute inset-[3px] ring-inset ring-2 ring-blue-500 pointer-events-none" />}
                            <bdi>{cell ? cell.pct + '%' : '…'}</bdi>
                        </button>
                    );
                }))}
            </HeatmapFrame>
            {detail && <div className={`flex flex-wrap gap-x-5 gap-y-1 items-center rounded-xl border p-3 text-xs ${light ? 'bg-slate-50 border-slate-200' : 'bg-black/15 border-white/10'}`}>
                <span className={`font-medium ${accent}`}>{he ? 'גיל' : 'Age'} {fmt(detail.age)} · <bdi>{fmt(detail.amount)} {currency}</bdi></span>
                <span>{he ? 'מימון מלא' : 'Funded'} <bdi>{detail.funded}/{detail.total} ({detail.pct}%)</bdi></span>
                <span>{he ? 'יתרה חציונית בסיום' : 'Median end balance'} <bdi>{fmt(Math.round(detail.median))} {currency}</bdi></span>
                <span>{he ? 'אחוזון 10 בסיום' : 'End P10'} <bdi>{fmt(Math.round(detail.low))} {currency}</bdi></span>
            </div>}
            <p className={`text-xs leading-relaxed ${muted}`}>
                {he ? `כל תא מציג את שיעור התרחישים מתוך 500 שבהם המשיכות מומנו עד גיל ${inputs.retirementEndAge}. החישוב משתמש באסטרטגיית משיכה קבועה ומתחשב בהכנסות נוספות פעילות. שינוי סכום הבסיס מזיז את יעדי ההכנסה לפי שנה באותו הפרש, בלי לשנות את הפרופיל.`
                    : `Each cell shows the share of 500 runs funding withdrawals through age ${inputs.retirementEndAge}. The fixed withdrawal strategy accounts for enabled extra income. Annual income targets shift by the change in base spending without modifying the profile.`}
            </p>
        </div>
    );
}
