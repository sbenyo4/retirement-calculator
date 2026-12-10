import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Map as MapIcon, Check, AlertTriangle, Hourglass } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { useDraggable } from '../hooks/useDraggable';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { buildActionPlan, PLAN_BUCKETS } from '../utils/checklistPlan';

const PRIORITY_DOT = { critical: 'bg-red-500', high: 'bg-orange-500', medium: 'bg-yellow-500', low: 'bg-blue-500' };
const PRIORITY_LABEL = {
    critical: { he: 'קריטי', en: 'Critical' },
    high: { he: 'גבוה', en: 'High' },
    medium: { he: 'בינוני', en: 'Medium' },
    low: { he: 'נמוך', en: 'Low' },
};

/**
 * Action plan for the checklist: what to do next, how the open work spreads over time,
 * and how far each topic has come. Computed from the checklist itself (no AI).
 */
export default function ChecklistActionPlanModal({ isOpen, onClose, entries, checkedKeys, itemProgress, inputs, language, onJumpToItem, onToggleDone }) {
    const { theme } = useTheme();
    const isLight = theme === 'light';
    const isHe = language === 'he';
    const { dragStyle, overlayStyle, onDragMouseDown, bringToFront } = useDraggable(isOpen, {
        constrainToViewport: true,
        viewportMargin: 16,
        onEscape: onClose,
    });
    useBodyScrollLock(isOpen);

    // 'next' = top next steps; otherwise one of PLAN_BUCKETS
    const [view, setView] = useState('next');

    const plan = useMemo(
        () => (isOpen ? buildActionPlan(entries, checkedKeys, inputs, 5, itemProgress) : null),
        [isOpen, entries, checkedKeys, inputs, itemProgress]
    );

    if (!isOpen || !plan) return null;

    const muted = isLight ? 'text-slate-500' : 'text-gray-400';
    const cardCls = isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/15';
    const fmtYears = (y) => {
        const v = Math.abs(y);
        const n = v < 1 ? Math.round(v * 12) : Math.round(v * 10) / 10;
        if (v < 1) return isHe ? `${n} ח׳` : `${n} mo`;
        return isHe ? `${n} ש׳` : `${n} yr`;
    };
    const timingText = (e) => {
        if (e.status === 'overdue') return isHe ? `באיחור של ${fmtYears(e.years)}` : `${fmtYears(e.years)} overdue`;
        if (e.status === 'urgent') return e.years <= 0 ? (isHe ? 'עכשיו' : 'Now') : (isHe ? `בעוד ${fmtYears(e.years)}` : `In ${fmtYears(e.years)}`);
        if (e.status === 'soon' || e.status === 'ok') return isHe ? `בעוד ${fmtYears(e.years)}` : `In ${fmtYears(e.years)}`;
        if (e.status === 'ongoing') return isHe ? 'שוטף' : 'Ongoing';
        return isHe ? 'ללא מועד' : 'No date';
    };
    const timingCls = (e) => e.status === 'overdue'
        ? (isLight ? 'text-rose-600' : 'text-rose-400')
        : e.status === 'urgent'
            ? (isLight ? 'text-orange-600' : 'text-orange-400')
            : muted;

    const bucketLabels = {
        overdue: isHe ? 'באיחור' : 'Overdue',
        thisYear: isHe ? 'השנה' : 'This year',
        soon: isHe ? '1–3 שנים' : '1–3 years',
        later: isHe ? '3+ שנים' : '3+ years',
        ongoing: isHe ? 'שוטף' : 'Ongoing',
    };

    const listItems = view === 'next' ? plan.nextSteps : plan.buckets[view].items;
    const listTitle = view === 'next'
        ? (isHe ? 'הצעדים הבאים' : 'Next steps')
        : `${bucketLabels[view]} · ${listItems.length}`;

    const tileCls = (active) => `rounded-lg border px-1.5 py-1.5 text-center transition-colors ${active
        ? (isLight ? 'bg-indigo-50 border-indigo-400' : 'bg-indigo-500/20 border-indigo-400/70')
        : (isLight ? 'bg-white border-slate-200 hover:bg-slate-50' : 'bg-white/5 border-white/15 hover:bg-white/10')}`;

    return createPortal(
        <div
            className="fixed inset-0 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
            style={overlayStyle}
            onMouseDown={bringToFront}
            onClick={onClose}
        >
            <div
                data-draggable-modal
                className={`relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden ${isLight ? 'bg-white ring-1 ring-slate-200 text-slate-900' : 'bg-slate-900 ring-1 ring-white/15 text-white'}`}
                style={dragStyle}
                dir={isHe ? 'rtl' : 'ltr'}
                role="dialog"
                aria-modal="true"
                aria-label={isHe ? 'תוכנית פעולה' : 'Action plan'}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    className={`flex items-center justify-between px-5 py-3 border-b cursor-grab active:cursor-grabbing select-none ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/5 border-white/10'}`}
                    onMouseDown={onDragMouseDown}
                >
                    <div className="flex items-center gap-2 min-w-0">
                        <div className={`p-1.5 rounded-lg shrink-0 ${isLight ? 'bg-emerald-50 text-emerald-600' : 'bg-emerald-500/20 text-emerald-300'}`}>
                            <MapIcon size={16} />
                        </div>
                        <div className="min-w-0">
                            <h3 className="font-bold text-sm truncate">{isHe ? 'תוכנית פעולה' : 'Action plan'}</h3>
                            <p className={`text-[11px] truncate ${muted}`}>
                                {isHe
                                    ? `${plan.done} מתוך ${plan.total} בוצעו${plan.inProgress > 0 ? ` · ${plan.inProgress} בטיפול` : ''} · ${plan.open} פתוחים`
                                    : `${plan.done} of ${plan.total} done${plan.inProgress > 0 ? ` · ${plan.inProgress} in progress` : ''} · ${plan.open} open`}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        onMouseDown={(e) => e.stopPropagation()}
                        aria-label={isHe ? 'סגור' : 'Close'}
                        className={`p-1 rounded-lg transition-colors shrink-0 ${isLight ? 'hover:bg-slate-100 text-slate-400' : 'hover:bg-white/10 text-gray-400'}`}
                    >
                        <X size={16} />
                    </button>
                </div>

                <div className="relative z-10 flex-1 overflow-y-auto custom-scrollbar p-4 space-y-3">
                    {/* Overall progress */}
                    <div className={`h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                        <div className="h-full bg-emerald-500 transition-all" style={{ width: `${plan.pctDone}%` }} />
                    </div>

                    {/* Timeline: open items per period. Clicking a tile lists its items below. */}
                    <div className="grid grid-cols-5 gap-1.5">
                        {PLAN_BUCKETS.map((id) => {
                            const b = plan.buckets[id];
                            const active = view === id;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    data-testid={`plan-bucket-${id}`}
                                    aria-pressed={active}
                                    onClick={() => setView(active ? 'next' : id)}
                                    className={tileCls(active)}
                                >
                                    <div className={`text-[11px] ${id === 'overdue' && b.items.length > 0 ? (isLight ? 'text-rose-600 font-semibold' : 'text-rose-400 font-semibold') : muted}`}>
                                        {bucketLabels[id]}
                                    </div>
                                    <div className="text-lg font-bold tabular-nums leading-6">{b.items.length}</div>
                                    <div className={`text-[10px] h-3.5 leading-3.5 ${isLight ? 'text-red-600' : 'text-red-400'}`}>
                                        {b.critical > 0 ? (isHe ? `${b.critical} קריטי` : `${b.critical} critical`) : ''}
                                    </div>
                                </button>
                            );
                        })}
                    </div>

                    {/* Item list (fixed height so switching periods doesn't move the layout) */}
                    <div className={`rounded-xl border ${cardCls}`}>
                        <div className="flex items-center justify-between px-3 pt-2 pb-1">
                            <span className="text-xs font-bold">{listTitle}</span>
                            {view !== 'next' && (
                                <button type="button" onClick={() => setView('next')} className={`text-[11px] underline-offset-2 hover:underline ${muted}`}>
                                    {isHe ? 'חזרה לצעדים הבאים' : 'Back to next steps'}
                                </button>
                            )}
                        </div>
                        <div className="h-[232px] overflow-y-auto custom-scrollbar px-1.5 pb-1.5" data-testid="plan-list">
                            {listItems.length === 0 ? (
                                <div className={`h-full flex items-center justify-center text-xs ${muted}`}>
                                    {plan.open === 0
                                        ? (isHe ? 'הכל בוצע 🎉' : 'All done 🎉')
                                        : (isHe ? 'אין משימות בתקופה הזו' : 'Nothing in this period')}
                                </div>
                            ) : listItems.map((e) => (
                                <div key={e.key} className={`flex items-center gap-2 px-1.5 py-1.5 rounded-lg ${isLight ? 'hover:bg-white' : 'hover:bg-white/5'}`}>
                                    <button
                                        type="button"
                                        onClick={() => onToggleDone?.(e.key)}
                                        title={isHe ? 'סמן כבוצע' : 'Mark done'}
                                        aria-label={isHe ? `סמן כבוצע: ${e.item.title}` : `Mark done: ${e.item.title}`}
                                        className={`group w-4 h-4 shrink-0 rounded border flex items-center justify-center transition-colors ${isLight ? 'border-slate-300 hover:border-emerald-500 hover:bg-emerald-50' : 'border-white/30 hover:border-emerald-400 hover:bg-emerald-500/15'}`}
                                    >
                                        <Check size={10} className="opacity-0 group-hover:opacity-60" />
                                    </button>
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${PRIORITY_DOT[e.priority]}`} title={PRIORITY_LABEL[e.priority][isHe ? 'he' : 'en']} />
                                    <button
                                        type="button"
                                        onClick={() => onJumpToItem?.(e)}
                                        title={isHe ? 'פתח בצ׳קליסט' : 'Open in the checklist'}
                                        className="flex-1 min-w-0 text-start"
                                    >
                                        <div className="text-xs font-medium truncate flex items-center gap-1">
                                            {e.inProgress && <Hourglass size={10} className={`shrink-0 ${isLight ? 'text-yellow-600' : 'text-yellow-400'}`} aria-label={isHe ? 'בטיפול' : 'In progress'} />}
                                            <span className="truncate">{e.item.title}</span>
                                        </div>
                                        <div className={`text-[10px] truncate ${muted}`}>{e.categoryTitle}</div>
                                    </button>
                                    <span className={`text-[10px] shrink-0 tabular-nums ${timingCls(e)}`}>{timingText(e)}</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Progress per topic: where the gaps are */}
                    <div className={`rounded-xl border p-3 ${cardCls}`}>
                        <div className="text-xs font-bold mb-2">{isHe ? 'התקדמות לפי נושא' : 'Progress by topic'}</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
                            {plan.categories.map((c) => {
                                const pct = c.total > 0 ? (c.done / c.total) * 100 : 0;
                                return (
                                    <div key={c.catId} data-testid={`plan-cat-${c.catId}`} className="space-y-0.5">
                                        <div className="flex items-center justify-between gap-2 text-[11px]">
                                            <span className="truncate">{c.title}</span>
                                            <span className="flex items-center gap-1 shrink-0 tabular-nums">
                                                {c.criticalOpen > 0 && (
                                                    <span className={`inline-flex items-center gap-0.5 ${isLight ? 'text-red-600' : 'text-red-400'}`} title={isHe ? 'משימות קריטיות פתוחות' : 'Open critical items'}>
                                                        <AlertTriangle size={10} />{c.criticalOpen}
                                                    </span>
                                                )}
                                                <span className={muted}>{c.done}/{c.total}</span>
                                            </span>
                                        </div>
                                        <div className={`h-1 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                                            <div
                                                className={`h-full rounded-full ${c.done === c.total ? 'bg-emerald-500' : c.criticalOpen > 0 ? 'bg-red-500/80' : 'bg-indigo-500/80'}`}
                                                style={{ width: `${pct}%` }}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <p className={`text-[10px] ${muted}`}>
                        {isHe
                            ? 'הסדר נקבע לפי העדיפות והמועד של כל משימה ביחס לגיל הפרישה. לחיצה על משימה פותחת אותה ברשימה.'
                            : 'Order follows each item\'s priority and its deadline relative to retirement. Click an item to open it in the list.'}
                    </p>
                </div>
            </div>
        </div>,
        document.body
    );
}
