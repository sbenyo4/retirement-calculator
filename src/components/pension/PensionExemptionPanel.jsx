import { calculateIncomeAtAge } from '../../utils/pensionCalculator';
import { Form161dSimulator } from './Form161dSimulator';

export function PensionExemptionPanel({
    incomeSources, effectiveOfficialRetirementAge, fiscalParameters, familyStatus, retirementEndAge, inputs,
    pensionForm161d, setPensionForm161d, isLight, language,
}) {
    const annuitySources = incomeSources.filter(s => !s.isLumpSum);
    const atOfficialAge = calculateIncomeAtAge(
        annuitySources,
        effectiveOfficialRetirementAge,
        fiscalParameters
            ? { ...fiscalParameters, retirementAge: effectiveOfficialRetirementAge, officialRetirementAge: effectiveOfficialRetirementAge, familyStatus }
            : { familyStatus, retirementAge: effectiveOfficialRetirementAge, officialRetirementAge: effectiveOfficialRetirementAge }
    );
    const defaultPayoutYears = retirementEndAge > effectiveOfficialRetirementAge + 10
        ? Math.round(retirementEndAge - effectiveOfficialRetirementAge)
        : Math.max(15, Math.round(90 - effectiveOfficialRetirementAge));
    const rawRetRate = inputs.enableBuckets
        ? (parseFloat(inputs.bucketSurplusRate) || parseFloat(inputs.annualReturnRate) || 5)
        : (parseFloat(inputs.annualReturnRate) || 5);
    const inf = parseFloat(inputs.inflationRate) || 0;
    const realPortRate = inf !== 0 ? (((1 + rawRetRate / 100) / (1 + inf / 100)) - 1) * 100 : rawRetRate;
    return (
        <Form161dSimulator
            defaultMonthlyGrossPension={atOfficialAge?.qualifiedPension || 0}
            officialRetirementAge={effectiveOfficialRetirementAge}
            defaultYearsInRetirement={defaultPayoutYears}
            portfolioRealReturnPct={realPortRate}
            form161d={pensionForm161d}
            onChangeForm161d={setPensionForm161d}
            fiscalParameters={fiscalParameters}
            familyStatus={familyStatus}
            isLight={isLight}
            language={language}
        />
    );
}
