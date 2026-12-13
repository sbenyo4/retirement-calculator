import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useProfileHistory } from './useProfileHistory';
import { getProfileHistory } from '../utils/db';
import ProfileHistoryModal from '../components/ProfileHistoryModal';

vi.mock('../utils/db', () => ({ getProfileHistory: vi.fn() }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'light' }) }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('ignores late replies and clears the previous timeline immediately on switch or failure', async () => {
    let resolveSlow;
    getProfileHistory.mockResolvedValueOnce([{ id: 'old' }])
        .mockImplementationOnce(() => new Promise(resolve => { resolveSlow = resolve; }))
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce([{ id: 'fresh' }]);
    const { result, rerender } = renderHook(id => useProfileHistory('u', id), { initialProps: 'a' });
    await waitFor(() => expect(result.current.entries).toEqual([{ id: 'old' }]));
    rerender('b');
    expect(result.current).toMatchObject({ loading: true, entries: [] });
    rerender('c');
    await waitFor(() => expect(result.current).toMatchObject({ failed: true, entries: [] }));
    await act(async () => resolveSlow([{ id: 'wrong' }]));
    expect(result.current.entries).toEqual([]);
    const refresh = detail => window.dispatchEvent(new CustomEvent('rc-profile-history-updated', { detail }));
    act(() => { refresh('a'); });
    expect(getProfileHistory).toHaveBeenCalledTimes(3);
    act(() => { refresh('c'); });
    await waitFor(() => expect(result.current.entries).toEqual([{ id: 'fresh' }]));
});

it('distinguishes a failed read from an empty timeline and supports retry', async () => {
    getProfileHistory.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([
        { id: 'point', createdAt: Date.now(), data: { currentSavings: 1000 }, source: 'manual' },
    ]);
    render(<ProfileHistoryModal isOpen language="he" profileId="test" getHistory={getProfileHistory}
        getHistoryLimit={async () => 100} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('טעינת ההיסטוריה נכשלה');
    expect(screen.queryByText(/אין עדיין היסטוריה/)).toBeNull();
    fireEvent.click(screen.getByText('ניסיון חוזר'));
    expect(await screen.findByText('ידני')).toBeVisible();
});
