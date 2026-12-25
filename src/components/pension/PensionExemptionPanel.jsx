import { calculateIncomeAtAge, toRealRatePct } from '../../utils/pensionCalculator';
import { Form161dSimulator } from './Form161dSimulator';

export function PensionExemptionPanel({
    incomeSources, effectiveOfficialRetirementAge, pensionParameters, familyStatus, retirementEndAge, inputs, growth,
    pensionForm161d, setPensionForm161d, isLight, language,
}) {
    const annuitySources = incomeSources.filter(s => !s.isLumpSum);
    const atOfficialAge = calculateIncomeAtAge(
        annuitySources,
        effectiveOfficialRetirementAge,
        pensionParameters
    );
    const defaultPayoutYears = retirementEndAge > effectiveOfficialRetirementAge + 10
        ? Math.round(retirementEndAge - effectiveOfficialRetirementAge)
        : Math.max(15, Math.round(90 - effectiveOfficialRetirementAge));
    // Average yearly return above inflation of money invested at the official age and kept for `years`
    const realReturnPctOver = (years) => toRealRatePct(
        (Math.pow(growth.nominalFactor(effectiveOfficialRetirementAge, effectiveOfficialRetirementAge + years), 1 / years) - 1) * 100,
        inputs.inflationRate
    );
    return (
        <Form161dSimulator
            defaultMonthlyGrossPension={atOfficialAge?.qualifiedPension || 0}
            officialRetirementAge={effectiveOfficialRetirementAge}
            defaultYearsInRetirement={defaultPayoutYears}
            realReturnPctOver={realReturnPctOver}
            form161d={pensionForm161d}
            onChangeForm161d={setPensionForm161d}
            fiscalParameters={pensionParameters}
            familyStatus={familyStatus}
            isLight={isLight}
            language={language}
        />
    );
}
