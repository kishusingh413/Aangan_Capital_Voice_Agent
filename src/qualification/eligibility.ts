/**
 * Pure deterministic eligibility validation engine for the Aangan Capital
 * Loan Against Property (LAP) Voice Agent.
 *
 * Design notes:
 * - Zero external dependencies and zero Retell AI coupling.
 * - Evaluates strictly the 9 documented business rules without inventing
 *   additional underwriting criteria (no CIBIL, LTV, age, or minimum income
 *   thresholds).
 * - Missing (`null`) fields never trigger disqualification; incomplete records
 *   resolve to `'pending'` until mandatory information is supplied.
 * - Existing property loan / EMI reduction signals and lender-held documents
 *   always route to `'loan_transfer'` (`ROUTE_LOAN_TRANSFER`), taking precedence
 *   over fresh-LAP disqualifications per the documented priority hierarchy.
 * - Loan amounts exceeding ₹75 lakh (and tenures outside 3–15 years) surface a
 *   structured negotiation opportunity rather than automatic rejection, only
 *   disqualifying when the customer explicitly declines adjustment.
 */

import type {
  CollectedEligibilityAnswers,
  ConversationOutcomeCode,
  DisqualificationCode,
  DocumentAvailability,
  EligibilityFieldKey,
  IncomeMode,
  LoanAmount,
  LoanCategory,
  LoanTenure,
  LoanTransferContext,
  Occupation,
  OwnershipStatus,
  PropertyMarketValue,
  PropertyType,
  QualificationStatus,
} from '../types/customer';

// ---------------------------------------------------------------------------
// Business Rule Thresholds & Allowed Categories
// ---------------------------------------------------------------------------

export const MAX_LAP_LOAN_AMOUNT_INR = 7_500_000;
export const MIN_LAP_TENURE_YEARS = 3;
export const MAX_LAP_TENURE_YEARS = 15;

export const ELIGIBLE_PROPERTY_TYPES: ReadonlySet<PropertyType> = new Set([
  'residential',
  'commercial',
  'industrial',
]);

export const ELIGIBLE_OWNERSHIP_STATUSES: ReadonlySet<OwnershipStatus> =
  new Set(['sole', 'joint']);

export const ELIGIBLE_OCCUPATIONS: ReadonlySet<Occupation> = new Set([
  'salaried',
  'self_employed',
]);

export const ELIGIBLE_INCOME_MODES: ReadonlySet<IncomeMode> = new Set([
  'bank_account',
]);

export const MANDATORY_ELIGIBILITY_FIELDS: readonly EligibilityFieldKey[] = [
  'propertyType',
  'ownershipStatus',
  'documentAvailability',
  'loanAmount',
  'occupation',
  'incomeMode',
  'propertyMarketValue',
  'loanTenure',
];

// ---------------------------------------------------------------------------
// Input & Structured Validation Result Types
// ---------------------------------------------------------------------------

export interface EligibilityEvaluationInput {
  answers: CollectedEligibilityAnswers;
  loanCategory?: LoanCategory | null;
  loanTransferContext?: LoanTransferContext | null;
}

export type EligibilityStatus =
  | 'qualified'
  | 'pending'
  | 'negotiation_required'
  | 'disqualified'
  | 'loan_transfer';

export type RuleCheckStatus =
  | 'pass'
  | 'fail'
  | 'pending'
  | 'negotiation_required'
  | 'loan_transfer';

export type EligibilityRuleId =
  | 'LOAN_TRANSFER_ROUTING'
  | 'PROPERTY_TYPE'
  | 'OWNERSHIP_STATUS'
  | 'DOCUMENT_AVAILABILITY'
  | 'LOAN_AMOUNT'
  | 'OCCUPATION'
  | 'INCOME_MODE'
  | 'PROPERTY_MARKET_VALUE'
  | 'LOAN_TENURE';

export type ValidationReasonCode =
  | 'LOAN_TRANSFER_INTENT_DETECTED'
  | 'DOCUMENTS_HELD_BY_EXISTING_LENDER'
  | 'PROPERTY_TYPE_ELIGIBLE'
  | 'PROPERTY_TYPE_AGRICULTURAL_INELIGIBLE'
  | 'PROPERTY_TYPE_OTHER_INELIGIBLE'
  | 'PROPERTY_TYPE_MISSING'
  | 'OWNERSHIP_ELIGIBLE'
  | 'OWNERSHIP_INELIGIBLE'
  | 'OWNERSHIP_MISSING'
  | 'DOCUMENTS_AVAILABLE'
  | 'DOCUMENTS_UNAVAILABLE'
  | 'DOCUMENTS_MISSING'
  | 'LOAN_AMOUNT_WITHIN_CAP'
  | 'LOAN_AMOUNT_EXCEEDS_CAP_NEGOTIABLE'
  | 'LOAN_AMOUNT_RANGE_AMBIGUOUS'
  | 'LOAN_AMOUNT_CAP_DECLINED'
  | 'LOAN_AMOUNT_INVALID'
  | 'LOAN_AMOUNT_MISSING'
  | 'OCCUPATION_ELIGIBLE'
  | 'OCCUPATION_INELIGIBLE'
  | 'OCCUPATION_MISSING'
  | 'INCOME_VIA_BANK_ELIGIBLE'
  | 'INCOME_NON_BANK_INELIGIBLE'
  | 'INCOME_MODE_MISSING'
  | 'MARKET_VALUE_CAPTURED'
  | 'MARKET_VALUE_INVALID'
  | 'MARKET_VALUE_MISSING'
  | 'TENURE_WITHIN_RANGE'
  | 'TENURE_OUT_OF_RANGE_NEGOTIABLE'
  | 'TENURE_ADJUSTMENT_DECLINED'
  | 'TENURE_INVALID'
  | 'TENURE_MISSING';

export interface ValidationReason {
  ruleId: EligibilityRuleId;
  field: EligibilityFieldKey | 'loanCategory';
  status: RuleCheckStatus;
  code: ValidationReasonCode;
  message: string;
}

export type NegotiationField = 'loanAmount' | 'loanTenure';

export interface NegotiationOpportunity {
  field: NegotiationField;
  reasonCode:
    | 'LOAN_AMOUNT_EXCEEDS_CAP_NEGOTIABLE'
    | 'LOAN_AMOUNT_RANGE_AMBIGUOUS'
    | 'TENURE_OUT_OF_RANGE_NEGOTIABLE';
  requestedValue: number;
  minAllowed: number | null;
  maxAllowed: number | null;
  unit: 'INR' | 'years';
  suggestedValue: number;
  message: string;
}

export interface EligibilityValidationResult {
  status: EligibilityStatus;
  /** Mapped status compatible with `ConversationState.qualificationStatus`. */
  qualificationStatus: QualificationStatus;
  loanCategory: LoanCategory;
  outcomeCode: ConversationOutcomeCode | null;
  isEligible: boolean;
  requiresLoanTransferRouting: boolean;
  requiresNegotiation: boolean;
  missingFields: EligibilityFieldKey[];
  disqualificationCodes: DisqualificationCode[];
  negotiations: NegotiationOpportunity[];
  reasons: ValidationReason[];
  ruleBreakdown: Record<EligibilityFieldKey, RuleCheckStatus>;
}

// ---------------------------------------------------------------------------
// Internal Per-Rule Evaluation Helpers
// ---------------------------------------------------------------------------

interface SingleRuleEvaluation {
  field: EligibilityFieldKey;
  reason: ValidationReason;
  disqualificationCode?: DisqualificationCode;
  negotiation?: NegotiationOpportunity;
}

function evaluatePropertyType(value: PropertyType | null): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'propertyType',
      reason: {
        ruleId: 'PROPERTY_TYPE',
        field: 'propertyType',
        status: 'pending',
        code: 'PROPERTY_TYPE_MISSING',
        message: 'Property type has not been collected yet.',
      },
    };
  }

  if (ELIGIBLE_PROPERTY_TYPES.has(value)) {
    return {
      field: 'propertyType',
      reason: {
        ruleId: 'PROPERTY_TYPE',
        field: 'propertyType',
        status: 'pass',
        code: 'PROPERTY_TYPE_ELIGIBLE',
        message: `Property type "${value}" is eligible for LAP.`,
      },
    };
  }

  const isAgricultural = value === 'agricultural';
  return {
    field: 'propertyType',
    disqualificationCode: 'DISQUALIFIED_PROPERTY_TYPE',
    reason: {
      ruleId: 'PROPERTY_TYPE',
      field: 'propertyType',
      status: 'fail',
      code: isAgricultural
        ? 'PROPERTY_TYPE_AGRICULTURAL_INELIGIBLE'
        : 'PROPERTY_TYPE_OTHER_INELIGIBLE',
      message: isAgricultural
        ? 'Agricultural property is not eligible for Loan Against Property.'
        : 'Only residential, commercial, and industrial properties are eligible.',
    },
  };
}

function evaluateOwnershipStatus(
  value: OwnershipStatus | null,
): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'ownershipStatus',
      reason: {
        ruleId: 'OWNERSHIP_STATUS',
        field: 'ownershipStatus',
        status: 'pending',
        code: 'OWNERSHIP_MISSING',
        message: 'Property ownership status has not been collected yet.',
      },
    };
  }

  if (ELIGIBLE_OWNERSHIP_STATUSES.has(value)) {
    return {
      field: 'ownershipStatus',
      reason: {
        ruleId: 'OWNERSHIP_STATUS',
        field: 'ownershipStatus',
        status: 'pass',
        code: 'OWNERSHIP_ELIGIBLE',
        message: `Ownership status "${value}" is eligible.`,
      },
    };
  }

  return {
    field: 'ownershipStatus',
    disqualificationCode: 'DISQUALIFIED_OWNERSHIP',
    reason: {
      ruleId: 'OWNERSHIP_STATUS',
      field: 'ownershipStatus',
      status: 'fail',
      code: 'OWNERSHIP_INELIGIBLE',
      message: 'Property must be under sole or joint ownership.',
    },
  };
}

function evaluateDocumentAvailability(
  value: DocumentAvailability | null,
): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'documentAvailability',
      reason: {
        ruleId: 'DOCUMENT_AVAILABILITY',
        field: 'documentAvailability',
        status: 'pending',
        code: 'DOCUMENTS_MISSING',
        message: 'Original property document availability has not been collected yet.',
      },
    };
  }

  if (value === 'available') {
    return {
      field: 'documentAvailability',
      reason: {
        ruleId: 'DOCUMENT_AVAILABILITY',
        field: 'documentAvailability',
        status: 'pass',
        code: 'DOCUMENTS_AVAILABLE',
        message: 'Original property documents are available.',
      },
    };
  }

  if (value === 'held_by_existing_lender') {
    return {
      field: 'documentAvailability',
      reason: {
        ruleId: 'DOCUMENT_AVAILABILITY',
        field: 'documentAvailability',
        status: 'loan_transfer',
        code: 'DOCUMENTS_HELD_BY_EXISTING_LENDER',
        message:
          'Original documents are held by an existing lender; route to a Loan Transfer Specialist.',
      },
    };
  }

  return {
    field: 'documentAvailability',
    disqualificationCode: 'DISQUALIFIED_NO_ORIGINAL_DOCS',
    reason: {
      ruleId: 'DOCUMENT_AVAILABILITY',
      field: 'documentAvailability',
      status: 'fail',
      code: 'DOCUMENTS_UNAVAILABLE',
      message: 'Original property documents are unavailable.',
    },
  };
}

function evaluateLoanAmount(value: LoanAmount | null): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'loanAmount',
      reason: {
        ruleId: 'LOAN_AMOUNT',
        field: 'loanAmount',
        status: 'pending',
        code: 'LOAN_AMOUNT_MISSING',
        message: 'Required loan amount has not been collected yet.',
      },
    };
  }

  const effectiveInr = value.agreedInr ?? value.requestedInr;

  if (!Number.isFinite(effectiveInr) || effectiveInr <= 0) {
    return {
      field: 'loanAmount',
      disqualificationCode: 'DISQUALIFIED_LOAN_AMOUNT',
      reason: {
        ruleId: 'LOAN_AMOUNT',
        field: 'loanAmount',
        status: 'fail',
        code: 'LOAN_AMOUNT_INVALID',
        message: 'Loan amount must be a positive INR figure.',
      },
    };
  }

  if (value.isRangeAmbiguous && value.agreedInr === null) {
    const cappedSuggestion = Math.min(effectiveInr, MAX_LAP_LOAN_AMOUNT_INR);
    return {
      field: 'loanAmount',
      negotiation: {
        field: 'loanAmount',
        reasonCode: 'LOAN_AMOUNT_RANGE_AMBIGUOUS',
        requestedValue: effectiveInr,
        minAllowed: 1,
        maxAllowed: MAX_LAP_LOAN_AMOUNT_INR,
        unit: 'INR',
        suggestedValue: cappedSuggestion,
        message:
          'Confirm a specific loan amount up to ₹75,00,000 rather than a range.',
      },
      reason: {
        ruleId: 'LOAN_AMOUNT',
        field: 'loanAmount',
        status: 'negotiation_required',
        code: 'LOAN_AMOUNT_RANGE_AMBIGUOUS',
        message:
          'Customer gave an approximate loan amount range; confirm a specific amount up to ₹75 lakh.',
      },
    };
  }

  if (effectiveInr <= MAX_LAP_LOAN_AMOUNT_INR) {
    return {
      field: 'loanAmount',
      reason: {
        ruleId: 'LOAN_AMOUNT',
        field: 'loanAmount',
        status: 'pass',
        code: 'LOAN_AMOUNT_WITHIN_CAP',
        message: `Loan amount of ₹${effectiveInr.toLocaleString('en-IN')} is within the ₹75 lakh cap.`,
      },
    };
  }

  if (value.negotiationStatus === 'declined_adjustment') {
    return {
      field: 'loanAmount',
      disqualificationCode: 'DISQUALIFIED_LOAN_AMOUNT',
      reason: {
        ruleId: 'LOAN_AMOUNT',
        field: 'loanAmount',
        status: 'fail',
        code: 'LOAN_AMOUNT_CAP_DECLINED',
        message:
          'Requested loan amount exceeds ₹75 lakh and customer declined reducing to ₹75 lakh or less.',
      },
    };
  }

  return {
    field: 'loanAmount',
    negotiation: {
      field: 'loanAmount',
      reasonCode: 'LOAN_AMOUNT_EXCEEDS_CAP_NEGOTIABLE',
      requestedValue: effectiveInr,
      minAllowed: 1,
      maxAllowed: MAX_LAP_LOAN_AMOUNT_INR,
      unit: 'INR',
      suggestedValue: MAX_LAP_LOAN_AMOUNT_INR,
      message:
        'Requested loan exceeds ₹75 lakh; offer maximum eligible amount of ₹75,00,000.',
    },
    reason: {
      ruleId: 'LOAN_AMOUNT',
      field: 'loanAmount',
      status: 'negotiation_required',
      code: 'LOAN_AMOUNT_EXCEEDS_CAP_NEGOTIABLE',
      message: `Requested ₹${effectiveInr.toLocaleString('en-IN')} exceeds the ₹75 lakh maximum; negotiation required before disqualification.`,
    },
  };
}

function evaluateOccupation(value: Occupation | null): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'occupation',
      reason: {
        ruleId: 'OCCUPATION',
        field: 'occupation',
        status: 'pending',
        code: 'OCCUPATION_MISSING',
        message: 'Occupation category has not been collected yet.',
      },
    };
  }

  if (ELIGIBLE_OCCUPATIONS.has(value)) {
    return {
      field: 'occupation',
      reason: {
        ruleId: 'OCCUPATION',
        field: 'occupation',
        status: 'pass',
        code: 'OCCUPATION_ELIGIBLE',
        message: `Occupation "${value}" is eligible.`,
      },
    };
  }

  return {
    field: 'occupation',
    disqualificationCode: 'DISQUALIFIED_EMPLOYMENT_OR_INCOME',
    reason: {
      ruleId: 'OCCUPATION',
      field: 'occupation',
      status: 'fail',
      code: 'OCCUPATION_INELIGIBLE',
      message: 'Applicant must be salaried or self-employed.',
    },
  };
}

function evaluateIncomeMode(value: IncomeMode | null): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'incomeMode',
      reason: {
        ruleId: 'INCOME_MODE',
        field: 'incomeMode',
        status: 'pending',
        code: 'INCOME_MODE_MISSING',
        message: 'Income receipt mode has not been collected yet.',
      },
    };
  }

  if (ELIGIBLE_INCOME_MODES.has(value)) {
    return {
      field: 'incomeMode',
      reason: {
        ruleId: 'INCOME_MODE',
        field: 'incomeMode',
        status: 'pass',
        code: 'INCOME_VIA_BANK_ELIGIBLE',
        message: 'Income is received through a bank account.',
      },
    };
  }

  return {
    field: 'incomeMode',
    disqualificationCode: 'DISQUALIFIED_EMPLOYMENT_OR_INCOME',
    reason: {
      ruleId: 'INCOME_MODE',
      field: 'incomeMode',
      status: 'fail',
      code: 'INCOME_NON_BANK_INELIGIBLE',
      message: 'Income must be received through a bank account.',
    },
  };
}

function evaluatePropertyMarketValue(
  value: PropertyMarketValue | null,
): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'propertyMarketValue',
      reason: {
        ruleId: 'PROPERTY_MARKET_VALUE',
        field: 'propertyMarketValue',
        status: 'pending',
        code: 'MARKET_VALUE_MISSING',
        message: 'Estimated property market value has not been collected yet.',
      },
    };
  }

  if (!Number.isFinite(value.estimatedValueInr) || value.estimatedValueInr <= 0) {
    return {
      field: 'propertyMarketValue',
      reason: {
        ruleId: 'PROPERTY_MARKET_VALUE',
        field: 'propertyMarketValue',
        status: 'pending',
        code: 'MARKET_VALUE_INVALID',
        message:
          'Property market value must be a positive INR estimate; clarify with customer.',
      },
    };
  }

  return {
    field: 'propertyMarketValue',
    reason: {
      ruleId: 'PROPERTY_MARKET_VALUE',
      field: 'propertyMarketValue',
      status: 'pass',
      code: 'MARKET_VALUE_CAPTURED',
      message: `Property market value captured at ₹${value.estimatedValueInr.toLocaleString('en-IN')}.`,
    },
  };
}

function evaluateLoanTenure(value: LoanTenure | null): SingleRuleEvaluation {
  if (value === null) {
    return {
      field: 'loanTenure',
      reason: {
        ruleId: 'LOAN_TENURE',
        field: 'loanTenure',
        status: 'pending',
        code: 'TENURE_MISSING',
        message: 'Preferred loan tenure has not been collected yet.',
      },
    };
  }

  const effectiveYears = value.agreedYears ?? value.requestedYears;

  if (!Number.isFinite(effectiveYears) || effectiveYears <= 0) {
    return {
      field: 'loanTenure',
      disqualificationCode: 'DISQUALIFIED_TENURE',
      reason: {
        ruleId: 'LOAN_TENURE',
        field: 'loanTenure',
        status: 'fail',
        code: 'TENURE_INVALID',
        message: 'Loan tenure must be a positive number of years between 3 and 15.',
      },
    };
  }

  if (
    effectiveYears >= MIN_LAP_TENURE_YEARS &&
    effectiveYears <= MAX_LAP_TENURE_YEARS
  ) {
    return {
      field: 'loanTenure',
      reason: {
        ruleId: 'LOAN_TENURE',
        field: 'loanTenure',
        status: 'pass',
        code: 'TENURE_WITHIN_RANGE',
        message: `Loan tenure of ${effectiveYears} years is within the 3–15 year range.`,
      },
    };
  }

  if (value.negotiationStatus === 'declined_adjustment') {
    return {
      field: 'loanTenure',
      disqualificationCode: 'DISQUALIFIED_TENURE',
      reason: {
        ruleId: 'LOAN_TENURE',
        field: 'loanTenure',
        status: 'fail',
        code: 'TENURE_ADJUSTMENT_DECLINED',
        message:
          'Requested tenure is outside 3–15 years and customer declined adjusting within range.',
      },
    };
  }

  const clampedSuggestion = Math.min(
    MAX_LAP_TENURE_YEARS,
    Math.max(MIN_LAP_TENURE_YEARS, Math.round(effectiveYears)),
  );

  return {
    field: 'loanTenure',
    negotiation: {
      field: 'loanTenure',
      reasonCode: 'TENURE_OUT_OF_RANGE_NEGOTIABLE',
      requestedValue: effectiveYears,
      minAllowed: MIN_LAP_TENURE_YEARS,
      maxAllowed: MAX_LAP_TENURE_YEARS,
      unit: 'years',
      suggestedValue: clampedSuggestion,
      message: `Requested tenure of ${effectiveYears} years is outside 3–15 years; offer ${clampedSuggestion} years within allowed range.`,
    },
    reason: {
      ruleId: 'LOAN_TENURE',
      field: 'loanTenure',
      status: 'negotiation_required',
      code: 'TENURE_OUT_OF_RANGE_NEGOTIABLE',
      message: `Requested tenure of ${effectiveYears} years is outside 3–15 years; prompt customer to select 3–15 years.`,
    },
  };
}

function dedupeDisqualificationCodes(
  evaluations: readonly SingleRuleEvaluation[],
): DisqualificationCode[] {
  const seen = new Set<DisqualificationCode>();
  for (const evaluation of evaluations) {
    if (evaluation.disqualificationCode !== undefined) {
      seen.add(evaluation.disqualificationCode);
    }
  }
  return Array.from(seen);
}

// ---------------------------------------------------------------------------
// Public Pure Validation Function
// ---------------------------------------------------------------------------

/**
 * Deterministically evaluates customer qualification data against all 9 Aangan
 * Capital LAP business rules without mutating inputs or triggering side effects.
 *
 * Resolution priority:
 * 1. Loan transfer routing (explicit transfer category, transfer context, or
 *    documents held by existing lender) -> `'loan_transfer'`.
 * 2. Hard disqualification on any provided field -> `'disqualified'`.
 * 3. Negotiable boundary adjustment (e.g., loan > ₹75L or tenure outside 3–15
 *    years not yet declined) -> `'negotiation_required'`.
 * 4. Any incomplete mandatory field (`null` or invalid uncollected estimate) -> `'pending'`.
 * 5. All 8 fields present and passing -> `'qualified'`.
 */
export function evaluateEligibility(
  input: EligibilityEvaluationInput,
): EligibilityValidationResult {
  const { answers, loanCategory = null, loanTransferContext = null } = input;

  const evaluations: SingleRuleEvaluation[] = [
    evaluatePropertyType(answers.propertyType),
    evaluateOwnershipStatus(answers.ownershipStatus),
    evaluateDocumentAvailability(answers.documentAvailability),
    evaluateLoanAmount(answers.loanAmount),
    evaluateOccupation(answers.occupation),
    evaluateIncomeMode(answers.incomeMode),
    evaluatePropertyMarketValue(answers.propertyMarketValue),
    evaluateLoanTenure(answers.loanTenure),
  ];

  const ruleBreakdown = {} as Record<EligibilityFieldKey, RuleCheckStatus>;
  const reasons: ValidationReason[] = [];
  const missingFields: EligibilityFieldKey[] = [];
  const negotiations: NegotiationOpportunity[] = [];

  for (const item of evaluations) {
    ruleBreakdown[item.field] = item.reason.status;
    reasons.push(item.reason);

    if (item.reason.status === 'pending') {
      missingFields.push(item.field);
    }
    if (item.negotiation !== undefined) {
      negotiations.push(item.negotiation);
    }
  }

  const disqualificationCodes = dedupeDisqualificationCodes(evaluations);

  const isExplicitTransfer =
    loanCategory === 'loan_transfer' || loanTransferContext !== null;
  const hasLenderHeldDocs =
    answers.documentAvailability === 'held_by_existing_lender';
  const requiresLoanTransferRouting = isExplicitTransfer || hasLenderHeldDocs;

  if (isExplicitTransfer) {
    reasons.unshift({
      ruleId: 'LOAN_TRANSFER_ROUTING',
      field: 'loanCategory',
      status: 'loan_transfer',
      code: 'LOAN_TRANSFER_INTENT_DETECTED',
      message:
        'Existing property loan or EMI reduction request detected; route to a Loan Transfer Specialist.',
    });
  }

  // P2: Existing loan / EMI reduction / lender-held docs supersede fresh-LAP rules.
  if (requiresLoanTransferRouting) {
    return {
      status: 'loan_transfer',
      qualificationStatus: 'loan_transfer_routing',
      loanCategory: 'loan_transfer',
      outcomeCode: 'ROUTE_LOAN_TRANSFER',
      isEligible: false,
      requiresLoanTransferRouting: true,
      requiresNegotiation: false,
      missingFields,
      disqualificationCodes,
      negotiations,
      reasons,
      ruleBreakdown,
    };
  }

  // P5: Fail-fast disqualification only when an answered field violates a hard rule.
  if (disqualificationCodes.length > 0) {
    return {
      status: 'disqualified',
      qualificationStatus: 'disqualified',
      loanCategory: 'fresh_lap',
      outcomeCode: disqualificationCodes[0],
      isEligible: false,
      requiresLoanTransferRouting: false,
      requiresNegotiation: negotiations.length > 0,
      missingFields,
      disqualificationCodes,
      negotiations,
      reasons,
      ruleBreakdown,
    };
  }

  // P6: Support max-amount (₹75L) and tenure (3–15 yr) negotiation before rejection.
  if (negotiations.length > 0) {
    return {
      status: 'negotiation_required',
      qualificationStatus: 'in_progress',
      loanCategory: 'fresh_lap',
      outcomeCode: null,
      isEligible: false,
      requiresLoanTransferRouting: false,
      requiresNegotiation: true,
      missingFields,
      disqualificationCodes: [],
      negotiations,
      reasons,
      ruleBreakdown,
    };
  }

  // P8: Incomplete mandatory fields remain pending rather than disqualifying.
  if (missingFields.length > 0) {
    return {
      status: 'pending',
      qualificationStatus: 'in_progress',
      loanCategory: 'fresh_lap',
      outcomeCode: null,
      isEligible: false,
      requiresLoanTransferRouting: false,
      requiresNegotiation: false,
      missingFields,
      disqualificationCodes: [],
      negotiations: [],
      reasons,
      ruleBreakdown,
    };
  }

  return {
    status: 'qualified',
    qualificationStatus: 'qualified',
    loanCategory: 'fresh_lap',
    outcomeCode: 'QUALIFIED_CALLBACK',
    isEligible: true,
    requiresLoanTransferRouting: false,
    requiresNegotiation: false,
    missingFields: [],
    disqualificationCodes: [],
    negotiations: [],
    reasons,
    ruleBreakdown,
  };
}
