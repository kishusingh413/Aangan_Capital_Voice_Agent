import type {
  CollectedEligibilityAnswers,
  CustomerInfo,
  LoanAmount,
  LoanTenure,
  LoanTransferContext,
  PropertyMarketValue,
} from '../src/types/customer';
import { createEmptyEligibilityAnswers } from '../src/qualification/state-manager';

export const FIXED_NOW_ISO = '2026-12-11T09:00:00.000Z';

export const VERIFIED_CUSTOMER_EN: CustomerInfo = {
  customerId: 'CUST_TEST_001',
  fullName: 'Aarav Mehta',
  phoneNumber: '+919800000001',
  preferredLanguage: 'en',
  campaignId: 'CAMP_LAP_TEST',
  identityStatus: 'confirmed',
  dndOptOut: false,
};

export const VERIFIED_CUSTOMER_HI: CustomerInfo = {
  customerId: 'CUST_TEST_002',
  fullName: 'Priya Sharma',
  phoneNumber: '+919800000002',
  preferredLanguage: 'hi',
  campaignId: 'CAMP_LAP_TEST',
  identityStatus: 'confirmed',
  dndOptOut: false,
};

export const UNVERIFIED_CUSTOMER: CustomerInfo = {
  customerId: 'CUST_TEST_003',
  fullName: 'Rajesh Verma',
  phoneNumber: '+919800000003',
  preferredLanguage: 'hinglish',
  campaignId: 'CAMP_LAP_TEST',
  identityStatus: 'unverified',
  dndOptOut: false,
};

export function makeLoanAmount(
  requestedInr: number,
  overrides: Partial<LoanAmount> = {},
): LoanAmount {
  return {
    requestedInr,
    agreedInr: null,
    currency: 'INR',
    isRangeAmbiguous: false,
    negotiationStatus: 'not_needed',
    ...overrides,
  };
}

export function makeMarketValue(
  estimatedValueInr: number,
  isApproximate = true,
): PropertyMarketValue {
  return {
    estimatedValueInr,
    currency: 'INR',
    isApproximate,
  };
}

export function makeLoanTenure(
  requestedYears: number,
  overrides: Partial<LoanTenure> = {},
): LoanTenure {
  return {
    requestedYears,
    agreedYears: null,
    negotiationStatus: 'not_needed',
    ...overrides,
  };
}

export const EMPTY_ANSWERS: CollectedEligibilityAnswers =
  createEmptyEligibilityAnswers();

export const QUALIFIED_RESIDENTIAL_ANSWERS: CollectedEligibilityAnswers = {
  propertyType: 'residential',
  ownershipStatus: 'sole',
  documentAvailability: 'available',
  loanAmount: makeLoanAmount(5_000_000),
  occupation: 'salaried',
  incomeMode: 'bank_account',
  propertyMarketValue: makeMarketValue(11_000_000),
  loanTenure: makeLoanTenure(10),
};

export const QUALIFIED_COMMERCIAL_SELF_EMPLOYED_ANSWERS: CollectedEligibilityAnswers =
  {
    propertyType: 'commercial',
    ownershipStatus: 'joint',
    documentAvailability: 'available',
    loanAmount: makeLoanAmount(7_500_000),
    occupation: 'self_employed',
    incomeMode: 'bank_account',
    propertyMarketValue: makeMarketValue(15_000_000),
    loanTenure: makeLoanTenure(15),
  };

export const QUALIFIED_INDUSTRIAL_ANSWERS: CollectedEligibilityAnswers = {
  propertyType: 'industrial',
  ownershipStatus: 'sole',
  documentAvailability: 'available',
  loanAmount: makeLoanAmount(6_000_000),
  occupation: 'self_employed',
  incomeMode: 'bank_account',
  propertyMarketValue: makeMarketValue(18_000_000),
  loanTenure: makeLoanTenure(3),
};

export const PARTIAL_ANSWERS: CollectedEligibilityAnswers = {
  propertyType: 'residential',
  ownershipStatus: 'joint',
  documentAvailability: 'available',
  loanAmount: makeLoanAmount(4_500_000),
  occupation: 'salaried',
  incomeMode: null,
  propertyMarketValue: null,
  loanTenure: null,
};

export const AGRICULTURAL_PROPERTY_ANSWERS: CollectedEligibilityAnswers = {
  ...QUALIFIED_RESIDENTIAL_ANSWERS,
  propertyType: 'agricultural',
};

export const CASH_INCOME_ANSWERS: CollectedEligibilityAnswers = {
  ...QUALIFIED_RESIDENTIAL_ANSWERS,
  occupation: 'self_employed',
  incomeMode: 'cash',
};

export const MISSING_ORIGINAL_DOCS_ANSWERS: CollectedEligibilityAnswers = {
  ...QUALIFIED_RESIDENTIAL_ANSWERS,
  documentAvailability: 'unavailable',
};

export const LENDER_HELD_DOCS_ANSWERS: CollectedEligibilityAnswers = {
  ...QUALIFIED_RESIDENTIAL_ANSWERS,
  documentAvailability: 'held_by_existing_lender',
};

export const SAMPLE_LOAN_TRANSFER_CONTEXT: LoanTransferContext = {
  trigger: 'existing_property_loan',
  existingLenderName: 'Test Bank',
  detectedAtStage: 'ELIGIBILITY_COLLECTION_LOOP',
  detectedAtTurn: 2,
};
