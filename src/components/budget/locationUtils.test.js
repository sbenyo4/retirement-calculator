import { describe, it, expect } from 'vitest';
import {
    airfareRegionFor,
    normalizeLocationSuggestions,
    recalcLocationTrip,
    sourceMetaForCost,
    supportsGeminiGrounding,
    tripBreakdownFor,
    regionPromptTexts,
    REGION_PROMPT,
    shouldIncludeCarRental,
    nightsAffordableFromSavings,
    MAX_SAVINGS_NIGHTS,
} from './locationUtils.jsx';

describe('locationUtils', () => {
    it('detects airfare region and minTripDays in Hebrew using countryEn', () => {
        const japanHe = { city: 'טוקיו', country: 'יפן', countryEn: 'Japan' };
        const argentinaHe = { city: 'בואנוס איירס', country: 'ארגנטינה', countryEn: 'Argentina' };
        const cyprusHe = { city: 'לרנקה', country: 'קפריסין', countryEn: 'Cyprus' };

        expect(airfareRegionFor(japanHe).minTripDays).toBe(7);
        expect(airfareRegionFor(japanHe).flightHours).toEqual([8, 12]);
        expect(airfareRegionFor(argentinaHe).minTripDays).toBe(14);
        expect(airfareRegionFor(cyprusHe).minTripDays).toBe(2);
    });

    it('matches airfare regions on whole words only', () => {
        // Limassol contains "lima", Perugia "peru", Busan "usa", Romania "oman"
        expect(airfareRegionFor({ city: 'Limassol', country: 'Cyprus', countryEn: 'Cyprus' }).minTripDays).toBe(2);
        expect(airfareRegionFor({ city: 'Perugia', country: 'Italy', countryEn: 'Italy' }).minTripDays).toBe(3);
        expect(airfareRegionFor({ city: 'Riomaggiore', country: 'Italy', countryEn: 'Italy' }).minTripDays).toBe(3);
        expect(airfareRegionFor({ city: 'Busan', country: 'South Korea', countryEn: 'South Korea' }).minTripDays).toBe(7);
        expect(airfareRegionFor({ city: 'Bucharest', country: 'Romania', countryEn: 'Romania' }).flightHours).toEqual([3, 5]);
        // Multi-word names and real matches still work
        expect(airfareRegionFor({ city: 'Rio de Janeiro', country: 'Brazil' }).minTripDays).toBe(14);
        expect(airfareRegionFor({ city: 'New York', country: 'USA' }).minTripDays).toBe(10);
        expect(airfareRegionFor({ city: 'Lima', country: 'Peru' }).minTripDays).toBe(14);
    });

    it('trip breakdown adds up to the trip total when only some nights fit and a car is included', () => {
        const normalized = normalizeLocationSuggestions({
            locations: [{
                city: 'Paphos', country: 'Cyprus', countryEn: 'Cyprus',
                tripHousingCost: 6000, tripFoodCost: 3000, tripTransportCost: 300, flightRoundTrip: 1200,
                costs: { carRental: 1500, insurance: 150, esim: 80 },
            }],
        }, 'medium', 6000, false, 10, true, 10);
        const loc = normalized.locations[0];
        expect(loc.monthFits).toBe(false);
        expect(loc.daysAffordable).toBeGreaterThan(0);
        const { nights, breakdown } = tripBreakdownFor(loc);
        expect(nights).toBe(loc.daysAffordable);
        expect(Object.values(breakdown).reduce((s, v) => s + v, 0)).toBe(loc.total);
        expect(breakdown.carRental).toBe(150 * loc.daysAffordable);

        // Full stay: the whole car cost, still adding up
        const full = recalcLocationTrip(loc, 100000, true);
        const fullView = tripBreakdownFor(full);
        expect(fullView.breakdown.carRental).toBe(1500);
        expect(Object.values(fullView.breakdown).reduce((s, v) => s + v, 0)).toBe(full.total);
    });

    it('does not report a location as over budget when it fits within the 5% tolerance', () => {
        const within = normalizeLocationSuggestions({
            locations: [{ city: 'Larnaca', country: 'Cyprus', countryEn: 'Cyprus', tripHousingCost: 1000, flightRoundTrip: 1030, costs: {} }],
        }, 'medium', 2000, false, 5, false, 0);
        expect(within.locations[0].monthFits).toBe(true);
        expect(within.budgetNote).toBe('');

        const over = normalizeLocationSuggestions({
            locations: [{ city: 'Larnaca', country: 'Cyprus', countryEn: 'Cyprus', tripHousingCost: 1500, flightRoundTrip: 1030, costs: {} }],
        }, 'medium', 2000, false, 5, false, 0);
        expect(over.locations[0].monthFits).toBe(false);
        expect(over.budgetNote).toContain('1 suggested location');
    });

    it('region prompt: a selected sub-region replaces its parent, several regions are one combined set', () => {
        expect(regionPromptTexts(new Set(['europe']), 'en')).toBe(REGION_PROMPT.europe.en);
        expect(regionPromptTexts(new Set(['europe', 'eu-west']), 'en')).toBe(REGION_PROMPT['eu-west'].en);
        const multi = regionPromptTexts(new Set(['europe', 'asia']), 'he');
        expect(multi).toContain('המשתמש בחר כמה אזורים');
        expect(multi).toContain(REGION_PROMPT.europe.he);
        expect(multi).toContain(REGION_PROMPT.asia.he);
        expect(regionPromptTexts(new Set(), 'en')).toBe('');
    });

    it('car rental: trusts the AI except in dense big cities', () => {
        expect(shouldIncludeCarRental({ city: 'Corfu', country: 'Greece' })).toBe(true);
        expect(shouldIncludeCarRental({ city: 'נקסוס', country: 'יוון', countryEn: 'Greece' })).toBe(true);
        expect(shouldIncludeCarRental({ city: 'Paphos', country: 'Cyprus' })).toBe(true);
        expect(shouldIncludeCarRental({ city: 'Paris', country: 'France' })).toBe(false);
        expect(shouldIncludeCarRental({ city: 'Athens', country: 'Greece' })).toBe(false);

        const corfu = normalizeLocationSuggestions({
            locations: [{ city: 'Corfu', country: 'Greece', countryEn: 'Greece', tripHousingCost: 2000, flightRoundTrip: 900, costs: { carRental: 700 } }],
        }, 'medium', 10000, false, 7, true, 7).locations[0];
        expect(corfu.includeCarRental).toBe(true);
        expect(corfu.costs.carRental).toBe(700);
    });

    it('nights from savings count the daily spending saved while away', () => {
        // 2 × 3,000 − 1,500 flight = 4,500; each night costs 800 and saves 300 → 500 net → 9 nights
        expect(nightsAffordableFromSavings({ months: 2, monthlySavings: 3000, dailySavings: 300, flightCost: 1500, perNightCost: 800 })).toBe(9);
        expect(nightsAffordableFromSavings({ months: 1, monthlySavings: 1000, dailySavings: 0, flightCost: 1500, perNightCost: 800 })).toBe(0);
        // Each night saves more than it costs → capped
        expect(nightsAffordableFromSavings({ months: 1, monthlySavings: 3000, dailySavings: 500, flightCost: 1500, perNightCost: 400 })).toBe(MAX_SAVINGS_NIGHTS);
    });

    it('keeps a 5-night Limassol suggestion (it used to be filtered out as South America)', () => {
        const normalized = normalizeLocationSuggestions({
            locations: [{ city: 'Limassol', country: 'Cyprus', countryEn: 'Cyprus', tripHousingCost: 2000, tripFoodCost: 800, flightRoundTrip: 900, costs: {} }],
        }, 'medium', 10000, false, 5, false, 0);
        expect(normalized.locations).toHaveLength(1);
    });

    it('preserves insurance and esim costs when toggling car rental via recalcLocationTrip', () => {
        const normalized = normalizeLocationSuggestions(
            {
                locations: [
                    {
                        city: 'פאפוס',
                        country: 'קפריסין',
                        countryEn: 'Cyprus',
                        countryCode: 'CY',
                        tripHousingCost: 2000,
                        tripFoodCost: 1000,
                        tripTransportCost: 300,
                        tripEntertainmentCost: 400,
                        tripOtherCost: 200,
                        flightRoundTrip: 1200,
                        costs: {
                            rent: 6000,
                            food: 3000,
                            transport: 900,
                            entertainment: 1200,
                            other: 600,
                            flights: 1200,
                            carRental: 800,
                            insurance: 150,
                            esim: 80,
                        },
                    },
                ],
            },
            'medium',
            10000,
            true,
            5,
            true,
            5
        );

        const withCar = normalized.locations[0];
        // 2000+1000+300+400+200 (stay 3900) + 1200 (flight) + 800 (car) + 150 (insurance) + 80 (esim) = 6130
        expect(withCar.fullTripCost).toBe(6130);

        const withoutCar = recalcLocationTrip(withCar, 10000, false);
        expect(withoutCar.fullTripCost).toBe(5330);

        const withCarAgain = recalcLocationTrip(withoutCar, 10000, true);
        expect(withCarAgain.fullTripCost).toBe(6130);
    });

    it('supports Gemini 2.x, 3.x, and exp models for grounding', () => {
        expect(supportsGeminiGrounding('gemini-2.5-flash')).toBe(true);
        expect(supportsGeminiGrounding('gemini-3-flash-preview')).toBe(true);
        expect(supportsGeminiGrounding('gemini-exp-1206')).toBe(true);
        expect(supportsGeminiGrounding('gemini-1.5-pro')).toBe(false);
        expect(supportsGeminiGrounding('gpt-4o')).toBe(false);
    });

    it('sanitizes source URLs and falls back to hostname when sourceName is omitted', () => {
        expect(sourceMetaForCost({
            flightSourceUrl: 'https://www.skyscanner.co.il/transport/flights/tlv/tgd/',
        }, 'flights')).toMatchObject({
            name: 'skyscanner.co.il',
            url: 'https://www.skyscanner.co.il/transport/flights/tlv/tgd/',
        });

        expect(sourceMetaForCost({
            flightSourceName: 'EvilSource',
            flightSourceUrl: 'javascript:alert(1)',
        }, 'flights')).toMatchObject({
            name: 'EvilSource',
            url: '',
        });
    });
});
