import { describe, it, expect } from 'vitest';
import { cleanHebrewDeep, cleanHebrewText } from '../hebrewText';

describe('cleaning AI Hebrew text', () => {
    it('maps the Arabic waw to the Hebrew vav', () => {
        expect(cleanHebrewText('הרבה מעבר \u0648לכלל 4% השמרני')).toBe('הרבה מעבר ולכלל 4% השמרני');
        expect(cleanHebrewText('\uFEEDגם')).toBe('וגם');
    });

    it('maps Arabic punctuation and digits, drops other Arabic letters', () => {
        expect(cleanHebrewText('שיעור \u0661\u0660\u066A\u060C נמוך')).toBe('שיעור 10%, נמוך');
        expect(cleanHebrewText('מילה \u0645 נוספת')).toBe('מילה נוספת');
    });

    it('leaves Hebrew and English untouched, and cleans every string in a response', () => {
        expect(cleanHebrewText('ציון 85 — Monte Carlo 92%')).toBe('ציון 85 — Monte Carlo 92%');
        const out = cleanHebrewDeep({ a: 'א\u0648ב', list: ['\u0648ג'], n: 5, nested: { s: 'ד\u0648' } });
        expect(out).toEqual({ a: 'אוב', list: ['וג'], n: 5, nested: { s: 'דו' } });
    });
});
