import { describe, it, expect } from 'vitest';
import {
    addMonthsStr, nextDueDate, applyToggleDone, applyToggleInProgress, applySetRepeat,
    expireRecurring, progressToArray, progressFromArray, repeatLabel,
} from '../checklistProgress';

describe('checklist progress', () => {
    it('adds months and clamps the day to the month length', () => {
        expect(addMonthsStr('2026-01-31', 1)).toBe('2026-02-28');
        expect(addMonthsStr('2026-12-09', 6)).toBe('2027-06-09');
        expect(addMonthsStr('2026-12-09', 12)).toBe('2027-12-09');
        expect(addMonthsStr('bad', 1)).toBeNull();
    });

    it('marking done records the date; un-doing removes it', () => {
        let s = applyToggleDone(new Set(), {}, 'a', '2026-12-09');
        expect(s.checked.has('a')).toBe(true);
        expect(s.progress.a).toEqual({ doneAt: '2026-12-09' });
        s = applyToggleDone(s.checked, s.progress, 'a', '2026-12-10');
        expect(s.checked.has('a')).toBe(false);
        expect(s.progress.a).toBeUndefined();
    });

    it('in progress toggles on an open item and re-opens a done one', () => {
        let s = applyToggleInProgress(new Set(), {}, 'a');
        expect(s.progress.a).toEqual({ inProgress: true });
        s = applyToggleInProgress(s.checked, s.progress, 'a');
        expect(s.progress.a).toBeUndefined();
        s = applyToggleInProgress(new Set(['b']), { b: { doneAt: '2026-01-01' } }, 'b');
        expect(s.checked.has('b')).toBe(false);
        expect(s.progress.b).toEqual({ inProgress: true });
    });

    it('a new recurring item starts in progress; done → back in progress after the interval', () => {
        let s = applySetRepeat(new Set(), {}, 'fees', 6);
        expect(s.progress.fees).toEqual({ inProgress: true, repeatMonths: 6 });
        s = applyToggleDone(s.checked, s.progress, 'fees', '2026-12-09');
        expect(s.progress.fees).toEqual({ doneAt: '2026-12-09', repeatMonths: 6 });
        expect(nextDueDate(s.progress.fees)).toBe('2027-06-09');

        const before = expireRecurring(s.checked, s.progress, '2027-06-08');
        expect(before.changed).toBe(false);
        expect(before.checked.has('fees')).toBe(true);

        const after = expireRecurring(s.checked, s.progress, '2027-06-09');
        expect(after.changed).toBe(true);
        expect(after.checked.has('fees')).toBe(false);
        expect(after.progress.fees).toMatchObject({ inProgress: true, repeatMonths: 6, doneAt: '2026-12-09' });
        // Done again: the next cycle counts from the new date
        const again = applyToggleDone(after.checked, after.progress, 'fees', '2027-06-20');
        expect(nextDueDate(again.progress.fees)).toBe('2027-12-20');
    });

    it('un-doing a recurring item puts it back in progress; clearing the repeat keeps the status', () => {
        let s = applySetRepeat(new Set(['x']), { x: { doneAt: '2026-12-01' } }, 'x', 12);
        expect(s.progress.x).toEqual({ doneAt: '2026-12-01', repeatMonths: 12 }); // done stays done
        s = applyToggleDone(s.checked, s.progress, 'x');
        expect(s.progress.x).toEqual({ inProgress: true, repeatMonths: 12 });
        s = applySetRepeat(s.checked, s.progress, 'x', null);
        expect(s.progress.x).toEqual({ inProgress: true });
    });

    it('round-trips through the saved array and drops empty entries', () => {
        const map = { a: { inProgress: true }, b: { doneAt: '2026-12-09', repeatMonths: 12 }, c: {} };
        const arr = progressToArray(map);
        expect(arr).toEqual([{ key: 'a', inProgress: true }, { key: 'b', doneAt: '2026-12-09', repeatMonths: 12 }]);
        expect(progressFromArray(arr)).toEqual({ a: { inProgress: true }, b: { doneAt: '2026-12-09', repeatMonths: 12 } });
        expect(progressFromArray(null)).toEqual({});
    });

    it('labels repeat intervals', () => {
        expect(repeatLabel(1, 'he')).toBe('כל חודש');
        expect(repeatLabel(6, 'he')).toBe('כל 6 חודשים');
        expect(repeatLabel(12, 'he')).toBe('כל שנה');
    });
});
