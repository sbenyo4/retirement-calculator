import { describe, it, expect } from 'vitest';
import { buildActionPlan, getTimingStatus } from '../checklistPlan';

// Age 60, retiring at 65
const inputs = { currentAge: 60, retirementStartAge: 65 };
const entry = (id, priority, timing, catId = 'legal', categoryTitle = 'משפטי') => ({
    key: id, catId, categoryTitle, item: { id, title: id, priority, timing },
});

describe('getTimingStatus', () => {
    it('measures deadlines relative to retirement or age', () => {
        expect(getTimingStatus({ type: 'before', value: -5 }, inputs, false).status).toBe('urgent'); // due now
        expect(getTimingStatus({ type: 'before', value: -7 }, inputs, false).status).toBe('overdue');
        expect(getTimingStatus({ type: 'before', value: -3 }, inputs, false).status).toBe('soon');
        expect(getTimingStatus({ type: 'age', value: 70 }, inputs, false).status).toBe('ok');
        expect(getTimingStatus({ type: 'ongoing' }, inputs, false).status).toBe('ongoing');
        expect(getTimingStatus(null, inputs, false)).toBeNull();
    });
});

describe('buildActionPlan', () => {
    const entries = [
        entry('will', 'critical', { type: 'before', value: -7 }),               // overdue, critical
        entry('poa', 'critical', { type: 'before', value: -2 }),                // 3 years, critical
        entry('downsize', 'low', { type: 'age', value: 75 }, 'housing', 'דיור'), // far, low
        entry('review', 'medium', { type: 'ongoing' }, 'financial', 'פיננסי'),
        entry('ltc', 'high', { type: 'age', value: 60.5 }, 'insurance', 'ביטוחים'), // half a year, high
        entry('nodate', 'high', undefined, 'insurance', 'ביטוחים'),
    ];

    it('puts overdue critical items first and far low-priority items last', () => {
        const plan = buildActionPlan(entries, new Set(), inputs, 10);
        const order = plan.nextSteps.map(e => e.key);
        expect(order[0]).toBe('will');
        expect(order[1]).toBe('ltc');
        expect(order.at(-1)).toBe('downsize');
    });

    it('limits the next steps and skips done items', () => {
        const plan = buildActionPlan(entries, new Set(['will']), inputs, 2);
        expect(plan.nextSteps.map(e => e.key)).toEqual(['ltc', 'poa']);
        expect(plan.done).toBe(1);
        expect(plan.open).toBe(5);
        expect(plan.pctDone).toBe(17);
    });

    it('groups open items by period; items without a date count as ongoing', () => {
        const plan = buildActionPlan(entries, new Set(), inputs);
        const count = (id) => plan.buckets[id].items.length;
        expect(count('overdue')).toBe(1);
        expect(count('thisYear')).toBe(1);
        expect(count('soon')).toBe(1);
        expect(count('later')).toBe(1);
        expect(count('ongoing')).toBe(2);
        expect(plan.buckets.overdue.critical).toBe(1);
    });

    it('lists topics with open critical items first, with done/total', () => {
        const plan = buildActionPlan(entries, new Set(['ltc']), inputs);
        expect(plan.categories[0]).toMatchObject({ catId: 'legal', total: 2, done: 0, criticalOpen: 2, overdueOpen: 1 });
        expect(plan.categories.find(c => c.catId === 'insurance')).toMatchObject({ total: 2, done: 1 });
    });

    it('handles an empty checklist', () => {
        const plan = buildActionPlan([], new Set(), inputs);
        expect(plan).toMatchObject({ total: 0, done: 0, open: 0, pctDone: 0, nextSteps: [] });
    });
});
