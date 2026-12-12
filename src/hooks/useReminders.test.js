import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
    forceReminderPopup, markInitialSyncDone, markLoginReminderHandled,
    resetReminderSession, useReminders,
} from './useReminders';

afterEach(() => {
    vi.useRealTimers();
    resetReminderSession();
});

it('refreshes after sync, dismissal and expiry of a forced popup without changing the stored list', () => {
    vi.useFakeTimers();
    resetReminderSession();
    const reminder = { id: 'r1', source: 'general', date: '2000-01-01', label: 'Review' };
    sessionStorage.setItem('rc-reminders', JSON.stringify([reminder]));
    const { result, unmount } = renderHook(() => useReminders());
    expect(result.current.pendingAlert).toBeNull();
    act(() => markInitialSyncDone());
    expect(result.current.pendingAlert).toEqual(reminder);
    act(() => markLoginReminderHandled('r1', 'general'));
    expect(result.current.pendingAlert).toBeNull();
    act(() => forceReminderPopup('r1', 'general'));
    expect(result.current.pendingAlert).toEqual(reminder);
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.pendingAlert).toBeNull();
    unmount();
});
