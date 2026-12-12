import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DEFAULT_INPUTS } from '../../constants';
import { translations } from '../../utils/translations';
import ChangePreview from '../ChangePreview';
import { ProfileDifferences } from '../results/ProfileDifferences';

let worker;
const profile = { id: 'a', name: 'Plan A', data: DEFAULT_INPUTS };
const props = { language: 'en', t: key => translations.en[key], profile, active: profile, context: {},
    onApply: vi.fn(), onClose: vi.fn(), onSave: vi.fn() };
beforeEach(() => {
    vi.stubGlobal('Worker', class {
        constructor() { worker = this; }
        postMessage(message) { this.message = message; }
        terminate = vi.fn();
        done(result) { this.onmessage({ data: { requestId: this.message.requestId, result } }); }
    });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
const calculate = () => {
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5200' } });
    fireEvent.click(screen.getByText('Calculate impact'));
};
const finish = () => {
    const a = { retirement: 10000, end: 5000, net: 4000, success: 90, iterations: 500 };
    act(() => worker.done([a, { ...a, net: 5200, success: 84 }]));
};
it('discards obsolete results and does not apply or save on cancel', () => {
    const view = render(<ChangePreview {...props} />);
    calculate();
    expect(worker.message.payload.to).toEqual({ ...worker.message.payload.from, monthlyNetIncomeDesired: 5200 });
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '-1' } });
    expect(worker.terminate).toHaveBeenCalled();
    finish();
    expect(screen.queryByText('Apply without saving')).toBeNull();
    fireEvent.click(screen.getByText('Cancel'));
    view.unmount();
    expect(props.onSave).not.toHaveBeenCalled();
    expect(props.onApply).not.toHaveBeenCalled();
});
it('applies only the field selected and never saves on apply', () => {
    render(<ChangePreview {...props} dirty />);
    calculate();
    finish();
    expect(screen.getByText('-6 pp')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Apply without saving'));
    expect(props.onApply).toHaveBeenCalledWith('monthlyNetIncomeDesired', 5200);
    expect(props.onSave).not.toHaveBeenCalled();
});
it('keeps the preview after failed save and applies only after explicit retry succeeds', async () => {
    props.onSave.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    render(<ChangePreview {...props} />);
    calculate();
    finish();
    const save = screen.getByText('Save only this change to profile');
    fireEvent.click(save);
    await screen.findByRole('alert');
    expect(props.onApply).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(save));
    expect(props.onSave).toHaveBeenCalledWith('monthlyNetIncomeDesired', 5200);
    expect(props.onApply).toHaveBeenCalledOnce();
});
it.each([true, false])('uses the standard draggable preview, scroll lock and close actions (light=%s)', async light => {
    const view = render(<ChangePreview {...props} language="he" light={light} />);
    const dialog = screen.getByRole('dialog', { name: 'בדיקת שינוי' });
    expect(dialog).toHaveClass(light ? 'bg-white' : 'bg-slate-900');
    expect(dialog).toHaveAttribute('dir', 'rtl');
    expect(document.body.style.overflowY).toBe('hidden');
    fireEvent.mouseDown(screen.getByText('בדיקת שינוי'), { clientX: 10, clientY: 10 });
    fireEvent.mouseMove(document, { clientX: 40, clientY: 60 });
    await waitFor(() => expect(dialog.style.transform).toBe('translate(30px, 50px)'));
    fireEvent.mouseUp(document);
    fireEvent.click(screen.getByRole('button', { name: 'סגור' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(dialog.parentElement);
    expect(props.onClose).toHaveBeenCalledTimes(3);
    view.unmount();
    expect(document.body.style.overflowY).not.toBe('hidden');
});
it('blocks close actions during an explicit save', async () => {
    let resolve;
    props.onSave.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    render(<ChangePreview {...props} />);
    calculate();
    finish();
    fireEvent.click(screen.getByText('Save only this change to profile'));
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('dialog').parentElement);
    expect(props.onClose).not.toHaveBeenCalled();
    await act(async () => resolve());
    expect(props.onClose).toHaveBeenCalledOnce();
});
it.each([true, false])('reverses a pair and hides the old waterfall immediately (light=%s)', light => {
    const columns = [profile, { id: 'b', name: 'Plan B', data: { ...DEFAULT_INPUTS, currentSavings: 200 } }]
        .map(p => ({ ...p, type: 'profile', profileData: p.data }));
    render(<ProfileDifferences {...props} columns={columns} light={light} />);
    const toggle = screen.getByRole('button', { name: /What differs/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByText('Explain gap'));
    const dialog = screen.getByRole('dialog', { name: 'Explain gap' });
    expect(dialog).toHaveClass(light ? 'bg-white' : 'bg-slate-900');
    expect(dialog).toHaveAttribute('data-draggable-modal');
    act(() => worker.done({ start: 0, end: 200, total: 200, steps: [{ key: 'currentSavings', before: 0, after: 200, delta: 200 }] }));
    expect(screen.getByText(/Total difference/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Baseline'), { target: { value: 'profile-b' } });
    expect(screen.queryByText(/Total difference/)).toBeNull();
    expect(worker.message.payload.from.currentSavings).toBe(200);
    expect(worker.message.payload.to.currentSavings).toBe(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByText('Current Savings')).toBeVisible();
    expect(worker.terminate).toHaveBeenCalled();
});
