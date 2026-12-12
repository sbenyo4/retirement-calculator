import { reviewPlan } from '../utils/dataQuality';
import { useId, useMemo, useState } from 'react';
import { ArrowLeft, CircleCheck, CircleAlert, TriangleAlert, ClipboardCheck } from 'lucide-react';
import { DraggableWindow } from './common/DraggableWindow';

export function DataQuality({ inputs, language, t, light, monthlyBudget, fiscalUpdatedAt, goalSeekWithdrawal, onField }) {
    const [open, setOpen] = useState(false);
    const id = useId();
    const he = language === 'he';
    const [show, setShow] = useState(false);
    const [accepted, setAccepted] = useState([]);
    const { errors, notes: allNotes, missing } = useMemo(() => reviewPlan(inputs,
        { he, t, monthlyBudget, fiscalUpdatedAt, goalSeekWithdrawal }),
    [inputs, he, t, monthlyBudget, fiscalUpdatedAt, goalSeekWithdrawal]);
    const token = item => item.id + item.text;
    const notes = allNotes.filter(item => !accepted.includes(token(item)));
    function navigate(target) {
        setShow(false);
        if (target.includes(':')) window.dispatchEvent(new CustomEvent('app:command', { detail: target }));
        else onField?.(target);
    }
    const count = errors.length + notes.length;
    const Icon = errors.length ? CircleAlert : count ? TriangleAlert : CircleCheck;
    const tone = errors.length ? (light ? 'text-red-700' : 'text-rose-400')
        : count ? (light ? 'text-amber-700' : 'text-amber-400') : (light ? 'text-emerald-700' : 'text-emerald-400');
    const title = he ? 'בדיקת איכות הנתונים' : 'Data quality';
    const status = count ? (he ? `${count} לבדיקה` : `${count} to review`) : (he ? 'תקין' : 'Passed');
    const muted = light ? 'text-slate-600' : 'text-slate-300';
    const badge = errors.length ? 'bg-rose-500/10' : count ? 'bg-amber-500/10' : 'bg-emerald-500/10';
    const divider = light ? 'border-slate-200' : 'border-white/10';
    const showDetails = () => { setOpen(false); setShow(true); };
    const missingText = missing.length ? (he ? 'אין נתונים או תאריך לבדיקה של ' : 'Missing data or dates for ') + missing.join(', ') : '';
    return (
        <div className="ms-auto h-5 w-6 shrink-0 text-xs"
            onMouseEnter={() => setOpen(true)} onMouseLeave={event => {
                if (!event.currentTarget.contains(document.activeElement)) setOpen(false);
            }}
            onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
            }} onKeyDown={event => {
                if (open && event.key === 'Escape') {
                    event.currentTarget.querySelector('button')?.focus();
                    setOpen(false);
                }
            }}>
            <button type="button" className={`flex h-5 w-6 items-center justify-center rounded hover:bg-slate-400/15 focus-visible:ring-2 focus-visible:ring-sky-500 ${tone}`}
                aria-label={title + ' · ' + status} aria-describedby={open && !show ? id : undefined}
                aria-haspopup="dialog" onClick={showDetails} onFocus={() => setOpen(true)}>
                <Icon size={18} strokeWidth={2.5} aria-hidden="true" />
            </button>
            {/* Compare and AI settings follow this header at z-50. */}
            {open && !show && <div
                className={`absolute end-0 top-full z-[60] w-80 max-w-full overflow-hidden rounded-xl border text-pretty leading-relaxed shadow-xl ${light ? 'border-slate-200 bg-white text-slate-800' : 'border-slate-600 bg-slate-900 text-slate-100'}`}>
                <div className={`flex items-center justify-between gap-2 border-b px-3 py-2 ${divider} ${light ? 'bg-slate-50' : 'bg-white/5'}`}>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                        <ClipboardCheck size={16} className={light ? 'text-sky-700' : 'text-sky-300'} />{title}
                    </h3>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${tone} ${badge}`}>{status}</span>
                </div>
                <div role="tooltip" id={id} className="max-h-44 space-y-2 overflow-y-auto overscroll-contain px-3 py-2 custom-scrollbar">
                {!count && (he ? 'אין הערות פתוחות בבדיקות שבוצעו.' : 'No outstanding issues in the checks performed.')}
                {[errors, notes].map((items, index) => items.length > 0 && (
                    <div key={index} className="mt-1">
                        <p className={`mb-1 font-medium ${index ? (light ? 'text-amber-800' : 'text-amber-300') : tone}`}>{index ? (he ? 'כדאי לבדוק' : 'Worth checking') : (he ? 'נדרש תיקון לחישוב' : 'Required for calculation')}</p>
                        <ul className="list-disc space-y-1 ps-4 marker:text-slate-400">{items.slice(0, 3).map(item => <li key={item.id}>{item.text}</li>)}</ul>
                    </div>
                ))}
                {missingText && <p className={`text-[11px] ${muted}`}>{missingText}</p>}
                </div>
                <div className={`border-t px-3 py-2 ${divider}`}>
                    <button type="button" aria-haspopup="dialog" onClick={showDetails}
                        className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-1.5 font-medium text-white shadow-sm transition-colors hover:bg-blue-700 active:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500">
                        {he ? 'לפתיחת פירוט הבדיקה' : 'View check details'}
                        <ArrowLeft size={14} className={he ? '' : 'rotate-180'} />
                    </button>
                </div>
            </div>}
            {show && <DraggableWindow title={title} subtitle={status} icon={ClipboardCheck}
                isLight={light} dir={he ? 'rtl' : 'ltr'} maxWidthClass="max-w-xl"
                closeLabel={he ? 'סגור' : 'Close'} onClose={() => { setShow(false); setOpen(false); }}>
                <div className="space-y-3 text-sm">
                    {[errors, allNotes].map((items, group) => items.length > 0 && <section key={group}>
                        <h3 className={`text-xs font-medium ${muted}`}>{group ? (he ? 'כדאי לבדוק' : 'Worth checking') : (he ? 'נדרש תיקון לחישוב' : 'Required for calculation')}</h3>
                        <ul className="divide-y divide-slate-400/20">{items.map(item => {
                            const seen = accepted.includes(token(item));
                            const Mark = group ? (seen ? CircleCheck : TriangleAlert) : CircleAlert;
                            return <li key={item.id} className="flex gap-2 py-2">
                                <Mark size={16} className={`mt-0.5 shrink-0 ${seen ? muted : group ? (light ? 'text-amber-700' : 'text-amber-400') : tone}`} />
                                <div className="min-w-0">
                                    <p className={seen ? muted : ''}>{item.text}</p>
                                    <div className="mt-1 flex flex-wrap gap-4 text-xs">
                                        {item.target && <button type="button" className={light ? 'text-sky-800' : 'text-sky-300'} onClick={() => navigate(item.target)}>
                                            {he ? 'מעבר לבדיקה' : 'Review setting'}</button>}
                                        {!!group && <button type="button" className={muted} aria-pressed={seen}
                                            onClick={() => setAccepted(prev => seen ? prev.filter(v => v !== token(item)) : [...prev, token(item)])}>
                                            {seen ? (he ? 'סומן כמכוון · ביטול' : 'Intentional · Undo') : (he ? 'סמן כמכוון' : 'Mark intentional')}</button>}
                                    </div>
                                </div>
                            </li>;
                        })}</ul>
                    </section>)}
                    {!errors.length && !allNotes.length && <p>{he ? 'לא נמצאו בעיות בבדיקות שבוצעו.' : 'No issues found in the checks performed.'}</p>}
                    <div className={`border-t border-slate-400/20 pt-2 text-xs leading-relaxed ${muted}`}>
                        <p>{he ? 'נבדקים נתוני הקלט, הפנסיה, חפיפות בין הכנסות ואירועים, התשואה מול האינפלציה ותקציב הבסיס. תאריכים נבדקים מול סף של שנה.' :
                            'Checks cover inputs, pensions, overlapping income and events, returns versus inflation and the base budget. Dates use a one-year threshold.'}</p>
                        {missingText && <p>{missingText}</p>}
                        {!!allNotes.length && <p>{he ? 'סימון כמכוון תקף עד להחלפת פרופיל או רענון.' : 'Acknowledgments reset on profile switch or reload.'}</p>}
                    </div>
                </div>
            </DraggableWindow>}
        </div>
    );
}
