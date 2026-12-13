import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search } from 'lucide-react';
import { HeatmapFrame } from './HeatmapFrame';
import { retirementGrid, moveOddsGrid, revealOddsCell } from '../utils/retirementOdds';
import { ageToWholeMonths } from '../utils/dateUtils';
import { reportFailure } from '../utils/logger';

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
    const [mode, setMode] = useState('annual');
    const monthly = mode === 'monthly';
    const maximize = mode === 'max';
    const base = useMemo(() => retirementGrid(inputs, monthly), [inputs, monthly]);
    const [grid, setGrid] = useState(base);
    const { ages, visible, amounts, income, start, first, step } = grid;
    const shifted = first !== base.first || amounts[0] !== base.amounts[0];
    const [cells, setCells] = useState(new Map());
    const [selected, setSelected] = useState(null);
    const [amount, setAmount] = useState(String(income));
    const [threshold, setThreshold] = useState('90');
    const [reserve, setReserve] = useState('0');
    const target = Math.max(0, Number(reserve) || 0);
    const [searchAge, setSearchAge] = useState(start);
    const [tip, setTip] = useState(null);
    const showTip = (element, cell) => {
        if (!cell) return;
        const rect = element.getBoundingClientRect();
        const left = Math.max(8, Math.min(window.innerWidth - 296, rect.left + rect.width / 2 - 144));
        setTip({ cell, left, top: rect.top > 182 ? rect.top - 8 : rect.bottom + 8, above: rect.top > 182 });
    };
    const [search, setSearch] = useState(null);
    const [failed, setFailed] = useState(false);
    const worker = useRef(null);
    const request = useRef(0);
    const remember = cell => setCells(prev => new Map(prev).set(cell.age + '/' + cell.amount, cell));

    useEffect(() => {
        let active = true;
        const fail = error => {
            if (!active) return;
            reportFailure('worker', error);
            setFailed(true);
        };
        try {
            const instance = new Worker(new URL('../workers/retirementOdds.worker.js', import.meta.url), { type: 'module' });
            worker.current = instance;
            instance.onerror = fail;
            instance.onmessage = ({ data }) => {
                if (!active) return;
                if (data.type === 'error') fail();
                if (data.type === 'cell') remember(data.value);
                if (data.type === 'limit' && data.id === request.current) {
                    setSearch(current => ({ ...current, limit: data.value }));
                }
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
            instance.postMessage({ inputs });
        } catch (error) {
            fail(error);
        }
        return () => { active = false; worker.current?.terminate(); };
    }, [inputs]);

    useEffect(() => {
        worker.current?.postMessage({ grid, target });
    }, [grid, target, inputs]);

    const cancel = () => {
        request.current++;
        if (search) worker.current?.postMessage({ id: request.current });
        setSearch(null);
    };
    const run = event => {
        event.preventDefault();
        if (search && !search.done) return cancel();
        const id = ++request.current;
        setSearch({ done: false, value: null });
        worker.current.postMessage({ id, ages, amount: maximize ? income : Number(amount), threshold: Number(threshold), age: searchAge, maximize });
    };
    const muted = light ? 'text-slate-600' : 'text-slate-300';
    const field = `rounded-lg px-2 py-1.5 border tabular-nums focus:ring-2 focus:ring-blue-400 ${light ? 'bg-white border-slate-300' : 'bg-slate-900/50 border-white/20'}`;
    const accent = light ? 'text-blue-700' : 'text-blue-200';
    const currency = he ? '₪' : '$';
    const count = visible.length * amounts.length;
    const getCell = (age, value) => {
        const cell = cells.get(age + '/' + value);
        return cell?.target === target ? cell : null;
    };
    const ready = visible.reduce((sum, age) => sum + amounts.filter(value => getCell(age, value)).length, 0);
    const detail = selected ?? getCell(start, income) ?? visible.map(age => getCell(age, amounts[3])).find(Boolean);
    const reset = () => {
        cancel();
        setSelected(null);
        setGrid(base);
        setAmount(String(income));
        setSearchAge(start);
    };
    const busy = search && !search.done;
    const spending = [...amounts].reverse();
    const match = search?.done ? search.value : null;
    const ageText = value => {
        if (!monthly) return fmt(value);
        const months = ageToWholeMonths(value);
        const years = Math.floor(months / 12);
        const remainder = months % 12;
        if (!he) return `${years}y ${remainder}m`;
        const suffix = ['', ' וחודש', ' וחודשיים'][remainder] ?? ` ו-${remainder} חודשים`;
        return `${years} שנים${suffix}`;
    };
    const ageBadge = `font-bold tabular-nums ${light ? 'text-orange-700' : 'text-orange-300'}`;
    if (failed || !count) return <p role="alert" className="relative p-4 text-sm">
        {!count ? (he ? 'נדרש לפחות חודש פרישה אחד.' : 'At least one retirement month is required.') :
            (he ? 'לא ניתן לחשב את התרחישים. בדקו את נתוני התוכנית ופתחו מחדש את המפה.' : 'Unable to calculate scenarios. Check the plan and reopen the map.')}
    </p>;
    return (
        <div className="relative z-10 overflow-auto custom-scrollbar p-4 space-y-3 text-sm" onScroll={() => setTip(null)}>
            <form onSubmit={run} className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <select value={mode} aria-label={he ? 'סוג חיפוש' : 'Search mode'} className={`${field} ${light ? '' : '[color-scheme:dark]'}`}
                    onChange={e => {
                        cancel();
                        setMode(e.target.value);
                        setSelected(null);
                        setGrid(retirementGrid(inputs, e.target.value === 'monthly'));
                        setSearchAge(start);
                    }}>
                    <option value="annual">{he ? 'גיל מוקדם · לפי שנה' : 'Earliest age · annual'}</option>
                    <option value="monthly">{he ? 'גיל מוקדם · לפי חודש' : 'Earliest age · monthly'}</option>
                    <option value="max">{he ? 'הוצאה חודשית מרבית' : 'Maximum spending'}</option>
                </select>
                {maximize ? <label className="flex gap-1 items-center">{he ? 'גיל פרישה' : 'Retire at'}
                    <select className={`${field} ${light ? '' : '[color-scheme:dark]'}`} value={searchAge} onChange={e => { cancel(); setSearchAge(Number(e.target.value)); }}>
                        {ages.map(age => <option key={age} value={age}>{fmt(age)}</option>)}
                    </select>
                </label> : <label className="flex gap-1 items-center">{he ? 'הוצאה חודשית ₪' : 'Spending $'}
                    <input className={`${field} w-24`} dir="ltr" type="number" required min="0" step="0.01" value={amount}
                        onChange={e => { cancel(); setAmount(e.target.value); }} />
                </label>}
                <label className="flex gap-1 items-center">{he ? 'יתרת יעד בסיום ₪' : 'End target $'}
                    <input className={`${field} w-24`} dir="ltr" type="number" min="0" step="any" value={reserve}
                        onChange={e => { cancel(); setSelected(null); setTip(null); setReserve(e.target.value); }} />
                </label>
                <label className="flex gap-1 items-center">{he ? 'סף הצלחה %' : 'Target %'}
                    <input className={`${field} w-16`} dir="ltr" type="number" required min="1" max="100" step="0.1" value={threshold}
                        onChange={e => { cancel(); setThreshold(e.target.value); }} />
                </label>
                <button type="submit" className="flex gap-1.5 items-center text-xs rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3 py-2">
                    <Search size={14} />{busy ? (he ? 'עצירה' : 'Stop') : maximize ? (he ? 'חיפוש סכום' : 'Find amount') : (he ? 'חיפוש גיל' : 'Find age')}
                </button>
            </form>
            <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${search ? accent : muted}`} role="status">
                <span className="flex items-center gap-1"><i className="h-3 w-3 border-2 border-blue-500" />{he ? 'תכנון בפרופיל' : 'Profile plan'}</span>
                {!search ? (maximize ? (he ? 'בחרו גיל למציאת ההוצאה החודשית המרבית שעומדת בסף.' : 'Choose an age to estimate the maximum monthly spending.') :
                    (he ? 'החיפוש מתחיל בגיל הנוכחי. בחרו תא לפירוט או לשינוי הסכום.' : 'Search starts at your current age. Select a cell for details.')) :
                    busy ? (maximize ? (he ? 'בודק הוצאה · ' : 'Testing spending · ') + fmt(search.value ?? 0) :
                        (he ? 'בודק גיל · ' : 'Testing age · ') + ageText(search.value ?? ages[0])) :
                    match ? <span className="flex flex-wrap items-center gap-1.5">
                        <i className={`h-3 w-3 border-2 ${light ? 'border-orange-700' : 'border-orange-300'}`} />
                        {maximize ? (he ? 'הוצאה חודשית מרבית משוערת' : 'Estimated maximum per month') : (he ? 'הגיל הראשון שעומד בסף' : 'First qualifying age')}
                        <strong className={`${ageBadge} text-base leading-4`}>{maximize ? <bdi>{fmt(match.amount)} {currency}</bdi> : ageText(match.age)}</strong>
                        <bdi>{match.pct}%</bdi>
                        {!maximize && <span className={`flex items-center gap-1 border-s ps-2 ms-1 ${light ? 'border-slate-300' : 'border-white/20'}`}>
                            {he ? 'הוצאה חודשית מרבית משוערת' : 'Estimated maximum per month'}
                            {search.limit ? <>
                                <bdi className={`font-medium text-sm ${light ? 'text-teal-700' : 'text-teal-300'}`}>{fmt(search.limit.amount)} {currency}</bdi>
                                <bdi className={muted}>({search.limit.pct}%)</bdi>
                            </> : (he ? 'מחשב…' : 'Calculating…')}
                        </span>}
                    </span> : (maximize ? (he ? 'גם בהוצאה אפסית אין עמידה בסף.' : 'Even zero spending misses this target.') :
                        (he ? 'אף גיל שנבדק לא עמד בסף שנבחר.' : 'No tested age reached this target.'))}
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
                    format: value => <bdi className={maximize && value === match?.amount ? ageBadge : ''}>{fmt(value)} {currency}</bdi>,
                    lowerLabel: he ? 'הוצאה נמוכה יותר' : 'Lower spending',
                    higherLabel: he ? 'הוצאה גבוהה יותר' : 'Higher spending',
                    lowerDisabled: busy || amounts[0] < step, higherDisabled: busy,
                }}
                status={<span className={`text-xs ${muted}`}>{ready < count ? (he ? 'מחשב ' : 'Calculating ') : '✓ '}<bdi>{ready}/{count}</bdi></span>}>
                {spending.map(value => visible.map(age => {
                    const cell = getCell(age, value);
                    const original = age === start && value === income;
                    const recommended = match?.age === age && match.amount === value;
                    const chosen = detail?.age === age && detail.amount === value;
                    const frame = recommended
                        ? (light ? 'ring-2 ring-orange-700' : 'ring-2 ring-orange-300')
                        : original ? 'ring-2 ring-blue-500' : 'border border-white/5 hover:border-white/20';
                    return (
                        <button key={age + '/' + value} type="button" disabled={!cell} aria-pressed={chosen}
                            aria-label={`${ageText(age)} · ${fmt(value)} ${currency} · ${cell ? cell.pct + '%' : '…'}`}
                            onMouseEnter={e => showTip(e.currentTarget, cell)} onMouseLeave={() => setTip(null)}
                            onFocus={e => showTip(e.currentTarget, cell)} onBlur={() => setTip(null)}
                            onClick={() => {
                                setSelected(cell);
                                setTip(null);
                                if (busy || (maximize ? age !== searchAge : value !== Number(amount))) cancel();
                                if (maximize) setSearchAge(age);
                                else setAmount(String(value));
                            }}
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
            {tip && createPortal(
                <div role="tooltip" dir={he ? 'rtl' : 'ltr'} className={`fixed pointer-events-none w-72 max-w-[95vw] rounded-xl border p-3 shadow-xl text-xs space-y-1.5 ${light
                    ? 'bg-white text-slate-800 border-slate-200' : 'bg-slate-900 text-slate-100 border-slate-600'}`}
                    style={{ zIndex: 1000000, left: tip.left, top: tip.top, transform: tip.above ? 'translateY(-100%)' : undefined }}>
                    <div className={`flex justify-between text-sm font-semibold ${accent}`}>
                        <span>{he ? 'גיל' : 'Age'} {ageText(tip.cell.age)}</span><bdi>{fmt(tip.cell.amount)} {currency}</bdi>
                    </div>
                    <div className="flex justify-between"><span>{he ? 'מימון משיכות' : 'Fully funded'}</span><bdi>{tip.cell.funded}/{tip.cell.total}</bdi></div>
                    <div className="flex justify-between"><span>{he ? 'מימון ועמידה ביתרת היעד' : 'Funded and reserve met'}</span><bdi>{tip.cell.successful}/{tip.cell.total} ({tip.cell.pct}%)</bdi></div>
                    <div className="flex justify-between"><span>{he ? 'יתרה חציונית' : 'Median balance'}</span><bdi>{fmt(Math.round(tip.cell.median))} {currency}</bdi></div>
                    <div className="flex justify-between"><span>{he ? 'אחוזון 10' : '10th percentile'}</span><bdi>{fmt(Math.round(tip.cell.low))} {currency}</bdi></div>
                </div>, document.body)}
            {detail && <div className={`flex flex-wrap gap-x-5 gap-y-1 items-center rounded-xl border p-3 text-xs ${light ? 'bg-slate-50 border-slate-200' : 'bg-black/15 border-white/10'}`}>
                <span className={`font-medium ${accent}`}>{he ? 'גיל' : 'Age'} {fmt(detail.age)} · <bdi>{fmt(detail.amount)} {currency}</bdi></span>
                <span>{he ? 'עמידה בתנאים' : 'Successful'} <bdi>{detail.successful}/{detail.total} ({detail.pct}%)</bdi></span>
                <span>{he ? 'יתרה חציונית בסיום' : 'Median end balance'} <bdi>{fmt(Math.round(detail.median))} {currency}</bdi></span>
                <span>{he ? 'אחוזון 10 בסיום' : 'End P10'} <bdi>{fmt(Math.round(detail.low))} {currency}</bdi></span>
            </div>}
            <p className={`text-xs leading-relaxed ${muted}`}>
                {he ? `הצלחה מתוך 500 תרחישים מחייבת מימון המשיכות עד גיל ${inputs.retirementEndAge} ויתרה של לפחות ${fmt(target)} ₪ בסיום. בשיטת משיכה קבועה, יעדי ההכנסה השנתיים זזים בהפרש מהבסיס. הכנסות נוספות פעילות נכללות. הפרופיל נשאר ללא שינוי.`
                    : `Success requires funding withdrawals through age ${inputs.retirementEndAge} and retaining at least $${fmt(target)} in the final balance. Each cell uses 500 fixed-spending runs, adjusted annual targets and enabled income sources. The profile stays unchanged.`}
            </p>
        </div>
    );
}
