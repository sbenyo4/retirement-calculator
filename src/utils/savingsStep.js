/**
 * One month of the savings after the plan's end age: growth, then either a draw of `need` (net), with the capital
 * gains tax on its profit part, or the surplus (a negative `need`) added to the savings.
 * `basis`: the part of the balance on which no tax is due.
 */
export function stepSavingsMonth({ balance, basis }, { factor, need, taxRate = 0, basisFactor = 1, minGross = 0 }) {
    const grown = Math.max(0, balance * factor);
    const grownBasis = basis * basisFactor;
    const profitShare = grown > 0 ? Math.max(0, Math.min(1, 1 - grownBasis / grown)) : 0;
    const effectiveTax = Math.min(0.99, profitShare * taxRate);
    const gross = Math.min(grown, Math.max(minGross, Math.max(0, need) / (1 - effectiveTax)));
    const net = gross * (1 - effectiveTax);
    const added = Math.max(0, -need);
    const keptShare = grown > 0 ? 1 - gross / grown : 0;
    return {
        balance: grown - gross + added,
        basis: grownBasis * keptShare + added,
        growth: grown - balance,
        gross,
        net,
        added,
        unfunded: Math.max(0, need - net),
        /** What 1 shekel that was in the savings before the month is worth after it */
        keptShare: factor * keptShare,
    };
}
