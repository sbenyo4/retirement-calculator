import { describe, it, expect, vi } from 'vitest';
import { getDisplayPref, setDisplayPref } from '../displayPrefs';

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
});
