import { describe, it, expect, vi } from 'vitest';
import { clampBudgetTargetPct, getBudgetTargetRatio, getDisplayPref, setDisplayPref } from '../displayPrefs';

describe('displayPrefs', () => {
    it('defaults: account amounts, budget inflation off', () => {
        expect(getDisplayPref('valueView')).toBe('account');
        expect(getDisplayPref('budgetInflation')).toBe(false);
    });

    it('saves a change and tells every screen listening', () => {
        const heard = vi.fn();
        window.addEventListener('rc:display-prefs', heard);
        setDisplayPref('budgetInflation', true);
        expect(getDisplayPref('budgetInflation')).toBe(true);
        expect(localStorage.setItem).toHaveBeenCalledWith('rc.budgetInflation', '1');
        expect(heard).toHaveBeenCalledTimes(1);
        setDisplayPref('valueView', 'today');
        expect(localStorage.setItem).toHaveBeenCalledWith('rc.valueView', 'today');
        window.removeEventListener('rc:display-prefs', heard);
        setDisplayPref('budgetInflation', false);
        setDisplayPref('valueView', 'account');
    });

    it('spending goal: 75% by default, kept between 1% and 100%', () => {
        expect(getDisplayPref('budgetTargetPct')).toBe(75);
        expect(getBudgetTargetRatio()).toBe(0.75);
        expect(clampBudgetTargetPct('72')).toBe(72);
        expect(clampBudgetTargetPct(150)).toBe(100);
        expect(clampBudgetTargetPct('abc')).toBe(75);
        setDisplayPref('budgetTargetPct', 72);
        expect(localStorage.setItem).toHaveBeenCalledWith('rc.budgetTargetPct', '72');
        expect(getBudgetTargetRatio()).toBe(0.72);
        setDisplayPref('budgetTargetPct', 75);
    });
});
