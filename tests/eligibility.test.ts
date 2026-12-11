import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateEligibility,
  MANDATORY_ELIGIBILITY_FIELDS,
  MAX_LAP_LOAN_AMOUNT_INR,
  MAX_LAP_TENURE_YEARS,
  MIN_LAP_TENURE_YEARS,
} from '../src/qualification/eligibility';
import {
  AGRICULTURAL_PROPERTY_ANSWERS,
  CASH_INCOME_ANSWERS,
  EMPTY_ANSWERS,
  LENDER_HELD_DOCS_ANSWERS,
  makeLoanAmount,
  makeLoanTenure,
  makeMarketValue,
  MISSING_ORIGINAL_DOCS_ANSWERS,
  PARTIAL_ANSWERS,
  QUALIFIED_COMMERCIAL_SELF_EMPLOYED_ANSWERS,
  QUALIFIED_INDUSTRIAL_ANSWERS,
  QUALIFIED_RESIDENTIAL_ANSWERS,
  SAMPLE_LOAN_TRANSFER_CONTEXT,
} from './fixtures';

describe('Eligibility Engine (evaluateEligibility)', () => {
  it('marks all-null or partially answered records as pending without disqualifying', () => {
    const emptyResult = evaluateEligibility({ answers: EMPTY_ANSWERS });
    assert.equal(emptyResult.status, 'pending');
    assert.equal(emptyResult.qualificationStatus, 'in_progress');
    assert.equal(emptyResult.outcomeCode, null);
    assert.equal(emptyResult.isEligible, false);
    assert.deepEqual(emptyResult.missingFields, [...MANDATORY_ELIGIBILITY_FIELDS]);
    assert.deepEqual(emptyResult.disqualificationCodes, []);

    const partialResult = evaluateEligibility({ answers: PARTIAL_ANSWERS });
    assert.equal(partialResult.status, 'pending');
    assert.equal(partialResult.qualificationStatus, 'in_progress');
    assert.equal(partialResult.outcomeCode, null);
    assert.deepEqual(partialResult.missingFields, [
      'incomeMode',
      'propertyMarketValue',
      'loanTenure',
    ]);
  });

  it('qualifies valid residential, commercial, and industrial applications', () => {
    for (const answers of [
      QUALIFIED_RESIDENTIAL_ANSWERS,
      QUALIFIED_COMMERCIAL_SELF_EMPLOYED_ANSWERS,
      QUALIFIED_INDUSTRIAL_ANSWERS,
    ]) {
      const result = evaluateEligibility({ answers });
      assert.equal(result.status, 'qualified');
      assert.equal(result.qualificationStatus, 'qualified');
      assert.equal(result.outcomeCode, 'QUALIFIED_CALLBACK');
      assert.equal(result.isEligible, true);
      assert.deepEqual(result.missingFields, []);
      assert.deepEqual(result.disqualificationCodes, []);
    }
  });

  it('rejects agricultural and non-eligible other property types', () => {
    const agriResult = evaluateEligibility({
      answers: AGRICULTURAL_PROPERTY_ANSWERS,
    });
    assert.equal(agriResult.status, 'disqualified');
    assert.equal(agriResult.qualificationStatus, 'disqualified');
    assert.equal(agriResult.outcomeCode, 'DISQUALIFIED_PROPERTY_TYPE');
    assert.equal(agriResult.isEligible, false);

    const otherResult = evaluateEligibility({
      answers: { ...QUALIFIED_RESIDENTIAL_ANSWERS, propertyType: 'other' },
    });
    assert.equal(otherResult.status, 'disqualified');
    assert.equal(otherResult.outcomeCode, 'DISQUALIFIED_PROPERTY_TYPE');
  });

  it('rejects cash and non-bank income as well as ineligible occupation', () => {
    const cashResult = evaluateEligibility({ answers: CASH_INCOME_ANSWERS });
    assert.equal(cashResult.status, 'disqualified');
    assert.equal(cashResult.qualificationStatus, 'disqualified');
    assert.equal(cashResult.outcomeCode, 'DISQUALIFIED_EMPLOYMENT_OR_INCOME');

    const otherIncomeResult = evaluateEligibility({
      answers: { ...QUALIFIED_RESIDENTIAL_ANSWERS, incomeMode: 'other' },
    });
    assert.equal(otherIncomeResult.outcomeCode, 'DISQUALIFIED_EMPLOYMENT_OR_INCOME');

    const otherOccupationResult = evaluateEligibility({
      answers: { ...QUALIFIED_RESIDENTIAL_ANSWERS, occupation: 'other' },
    });
    assert.equal(
      otherOccupationResult.outcomeCode,
      'DISQUALIFIED_EMPLOYMENT_OR_INCOME',
    );
  });

  it('rejects missing original documents and routes lender-held documents to loan transfer', () => {
    const unavailableResult = evaluateEligibility({
      answers: MISSING_ORIGINAL_DOCS_ANSWERS,
    });
    assert.equal(unavailableResult.status, 'disqualified');
    assert.equal(unavailableResult.outcomeCode, 'DISQUALIFIED_NO_ORIGINAL_DOCS');

    const lenderHeldResult = evaluateEligibility({
      answers: LENDER_HELD_DOCS_ANSWERS,
    });
    assert.equal(lenderHeldResult.status, 'loan_transfer');
    assert.equal(lenderHeldResult.qualificationStatus, 'loan_transfer_routing');
    assert.equal(lenderHeldResult.outcomeCode, 'ROUTE_LOAN_TRANSFER');
    assert.equal(lenderHeldResult.requiresLoanTransferRouting, true);
  });

  it('enforces the ₹75 lakh loan limit with negotiation before disqualification', () => {
    // Exactly ₹75 lakh passes
    const atCap = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanAmount: makeLoanAmount(MAX_LAP_LOAN_AMOUNT_INR),
      },
    });
    assert.equal(atCap.status, 'qualified');
    assert.equal(atCap.outcomeCode, 'QUALIFIED_CALLBACK');

    // Above ₹75 lakh requests negotiation first
    const aboveCap = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanAmount: makeLoanAmount(12_500_000, {
          negotiationStatus: 'pending_customer_confirmation',
        }),
      },
    });
    assert.equal(aboveCap.status, 'negotiation_required');
    assert.equal(aboveCap.qualificationStatus, 'in_progress');
    assert.equal(aboveCap.outcomeCode, null);
    assert.equal(aboveCap.requiresNegotiation, true);
    assert.equal(aboveCap.negotiations[0]?.field, 'loanAmount');
    assert.equal(
      aboveCap.negotiations[0]?.reasonCode,
      'LOAN_AMOUNT_EXCEEDS_CAP_NEGOTIABLE',
    );
    assert.equal(aboveCap.negotiations[0]?.suggestedValue, MAX_LAP_LOAN_AMOUNT_INR);

    // Negotiated down to ₹75 lakh passes
    const negotiatedCap = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanAmount: makeLoanAmount(12_500_000, {
          agreedInr: 7_500_000,
          negotiationStatus: 'adjusted_by_customer',
        }),
      },
    });
    assert.equal(negotiatedCap.status, 'qualified');
    assert.equal(negotiatedCap.outcomeCode, 'QUALIFIED_CALLBACK');

    // Declining adjustment disqualifies
    const declinedCap = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanAmount: makeLoanAmount(10_000_000, {
          negotiationStatus: 'declined_adjustment',
        }),
      },
    });
    assert.equal(declinedCap.status, 'disqualified');
    assert.equal(declinedCap.outcomeCode, 'DISQUALIFIED_LOAN_AMOUNT');

    // Ambiguous range triggers negotiation
    const ambiguousRange = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanAmount: makeLoanAmount(5_000_000, {
          isRangeAmbiguous: true,
          negotiationStatus: 'pending_customer_confirmation',
        }),
      },
    });
    assert.equal(ambiguousRange.status, 'negotiation_required');
    assert.equal(
      ambiguousRange.negotiations[0]?.reasonCode,
      'LOAN_AMOUNT_RANGE_AMBIGUOUS',
    );
  });

  it('validates tenure boundaries: 3, 15, below 3, and above 15 years', () => {
    // Lower boundary: 3 years passes
    const minTenure = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanTenure: makeLoanTenure(MIN_LAP_TENURE_YEARS),
      },
    });
    assert.equal(minTenure.status, 'qualified');

    // Upper boundary: 15 years passes
    const maxTenure = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanTenure: makeLoanTenure(MAX_LAP_TENURE_YEARS),
      },
    });
    assert.equal(maxTenure.status, 'qualified');

    // Below 3 (e.g., 2 years) triggers negotiation with suggested 3 years
    const belowMin = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanTenure: makeLoanTenure(2, {
          negotiationStatus: 'pending_customer_confirmation',
        }),
      },
    });
    assert.equal(belowMin.status, 'negotiation_required');
    assert.equal(belowMin.negotiations[0]?.field, 'loanTenure');
    assert.equal(belowMin.negotiations[0]?.suggestedValue, MIN_LAP_TENURE_YEARS);

    // Above 15 (e.g., 20 years) triggers negotiation with suggested 15 years
    const aboveMax = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanTenure: makeLoanTenure(20, {
          negotiationStatus: 'pending_customer_confirmation',
        }),
      },
    });
    assert.equal(aboveMax.status, 'negotiation_required');
    assert.equal(aboveMax.negotiations[0]?.suggestedValue, MAX_LAP_TENURE_YEARS);

    // Declined adjustment disqualifies
    const declinedTenure = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanTenure: makeLoanTenure(20, {
          negotiationStatus: 'declined_adjustment',
        }),
      },
    });
    assert.equal(declinedTenure.status, 'disqualified');
    assert.equal(declinedTenure.outcomeCode, 'DISQUALIFIED_TENURE');

    // Non-positive tenure is invalid and disqualifies
    const zeroTenure = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        loanTenure: makeLoanTenure(0),
      },
    });
    assert.equal(zeroTenure.status, 'disqualified');
    assert.equal(zeroTenure.outcomeCode, 'DISQUALIFIED_TENURE');
  });

  it('keeps non-positive property market value pending rather than disqualifying', () => {
    const invalidMarketValue = evaluateEligibility({
      answers: {
        ...QUALIFIED_RESIDENTIAL_ANSWERS,
        propertyMarketValue: makeMarketValue(0),
      },
    });
    assert.equal(invalidMarketValue.status, 'pending');
    assert.equal(invalidMarketValue.outcomeCode, null);
    assert.deepEqual(invalidMarketValue.missingFields, ['propertyMarketValue']);
  });

  it('prioritizes loan transfer routing over fresh-LAP disqualifications', () => {
    // Agricultural property + cash income + missing docs, but existing loan transfer context
    const transferPriority = evaluateEligibility({
      answers: {
        ...AGRICULTURAL_PROPERTY_ANSWERS,
        incomeMode: 'cash',
        documentAvailability: 'unavailable',
      },
      loanCategory: 'loan_transfer',
      loanTransferContext: SAMPLE_LOAN_TRANSFER_CONTEXT,
    });

    assert.equal(transferPriority.status, 'loan_transfer');
    assert.equal(transferPriority.qualificationStatus, 'loan_transfer_routing');
    assert.equal(transferPriority.outcomeCode, 'ROUTE_LOAN_TRANSFER');
    assert.equal(transferPriority.requiresLoanTransferRouting, true);

    // Lender-held documents + agricultural property still routes to loan transfer
    const lenderDocsPriority = evaluateEligibility({
      answers: {
        ...AGRICULTURAL_PROPERTY_ANSWERS,
        documentAvailability: 'held_by_existing_lender',
      },
    });
    assert.equal(lenderDocsPriority.status, 'loan_transfer');
    assert.equal(lenderDocsPriority.outcomeCode, 'ROUTE_LOAN_TRANSFER');
  });
});
