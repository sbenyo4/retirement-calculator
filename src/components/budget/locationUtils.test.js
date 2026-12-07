import { describe, it, expect } from 'vitest';
import {
    airfareRegionFor,
    normalizeLocationSuggestions,
    recalcLocationTrip,
    sourceMetaForCost,
    supportsGeminiGrounding,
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
