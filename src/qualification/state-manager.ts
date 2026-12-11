/**
 * Modular, Retell-independent conversation state management for the Aangan
 * Capital Loan Against Property (LAP) Voice Agent.
 *
 * Responsibilities:
 * 1. Initialize per-call conversation state from customer context.
 * 2. Update customer identity, language, and DND/opt-out status.
 * 3. Identify missing vs. clearly answered eligibility fields and Q1-Q7 progress.
 * 4. Apply multi-slot, out-of-order, and corrected eligibility answers while
 *    protecting previously valid answers from uncertain extractions.
 * 5. Enforce clarity gates so fields are not marked answered prematurely.
 * 6. Determine qualification readiness and maintain deterministic outcomes.
 * 7. Resolve the next unanswered question, negotiation, or clarification step.
 */

import type {
  CallbackDetails,
  CollectedEligibilityAnswers,
  ConversationOutcomeCode,
  ConversationStage,
  ConversationState,
  CustomerInfo,
  DisqualificationCode,
  DocumentAvailability,
  EligibilityAnswersPatch,
  EligibilityFieldKey,
  IncomeMode,
  LoanAmount,
  LoanCategory,
  LoanTenure,
  LoanTransferContext,
  LoanTransferTrigger,
  Occupation,
  OwnershipStatus,
  PropertyMarketValue,
  PropertyType,
  QualificationOutcome,
  QualificationStatus,
  UtteranceExtraction,
  UtteranceSignals,
} from '../types/customer';
import {
  evaluateEligibility,
  MANDATORY_ELIGIBILITY_FIELDS,
  MAX_LAP_LOAN_AMOUNT_INR,
  MAX_LAP_TENURE_YEARS,
  MIN_LAP_TENURE_YEARS,
  type EligibilityValidationResult,
  type NegotiationOpportunity,
} from './eligibility';

// ---------------------------------------------------------------------------
// Constants & Question Metadata
// ---------------------------------------------------------------------------

/** Default confidence threshold required to treat an extracted slot as clear. */
export const DEFAULT_MIN_CLEAR_CONFIDENCE = 0.7;

/** Canonical Q1-Q7 checklist identifiers mapped to `EligibilityFieldKey`. */
export type ChecklistQuestionId = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Q5' | 'Q6' | 'Q7';

export type QuestionCompletionStatus = 'answered' | 'partial' | 'unanswered';

export interface ChecklistQuestionDefinition {
  id: ChecklistQuestionId;
  topic: string;
  fields: readonly EligibilityFieldKey[];
}

export const CHECKLIST_QUESTIONS: readonly ChecklistQuestionDefinition[] = [
  { id: 'Q1', topic: 'Property Type', fields: ['propertyType'] },
  { id: 'Q2', topic: 'Property Ownership', fields: ['ownershipStatus'] },
  { id: 'Q3', topic: 'Original Property Documents', fields: ['documentAvailability'] },
  { id: 'Q4', topic: 'Required Loan Amount', fields: ['loanAmount'] },
  { id: 'Q5', topic: 'Employment & Bank-Credited Income', fields: ['occupation', 'incomeMode'] },
  { id: 'Q6', topic: 'Property Market Value', fields: ['propertyMarketValue'] },
  { id: 'Q7', topic: 'Loan Tenure', fields: ['loanTenure'] },
];

export const FIELD_TO_QUESTION_ID: Readonly<Record<EligibilityFieldKey, ChecklistQuestionId>> = {
  propertyType: 'Q1',
  ownershipStatus: 'Q2',
  documentAvailability: 'Q3',
  loanAmount: 'Q4',
  occupation: 'Q5',
  incomeMode: 'Q5',
  propertyMarketValue: 'Q6',
  loanTenure: 'Q7',
};

const VALID_PROPERTY_TYPES: ReadonlySet<PropertyType> = new Set([
  'residential',
  'commercial',
  'industrial',
  'agricultural',
  'other',
]);

const VALID_OWNERSHIP_STATUSES: ReadonlySet<OwnershipStatus> = new Set([
  'sole',
  'joint',
  'other',
]);

const VALID_DOCUMENT_AVAILABILITIES: ReadonlySet<DocumentAvailability> = new Set([
  'available',
  'held_by_existing_lender',
  'unavailable',
]);

const VALID_OCCUPATIONS: ReadonlySet<Occupation> = new Set([
  'salaried',
  'self_employed',
  'other',
]);

const VALID_INCOME_MODES: ReadonlySet<IncomeMode> = new Set([
  'bank_account',
  'cash',
  'other',
]);

const TERMINAL_CONVERSATION_STAGES: ReadonlySet<ConversationStage> = new Set([
  'END_QUALIFIED',
  'END_LOAN_TRANSFER',
  'END_DISQUALIFIED',
  'END_CALLBACK_REQUESTED',
  'END_INCOMPLETE_MARKET_VALUE',
  'END_INCOMPLETE_DROPPED',
  'END_NOT_INTERESTED',
  'END_WRONG_NUMBER',
  'END_OPT_OUT_DND',
]);

// ---------------------------------------------------------------------------
// Public State Management Types
// ---------------------------------------------------------------------------

export type ExtractionClarity = 'clear' | 'uncertain';

/**
 * Per-field extraction quality metadata emitted by an upstream NLU/extractor.
 */
export interface FieldExtractionMeta {
  clarity?: ExtractionClarity;
  /** Confidence score in [0, 1]. Scores below `minClearConfidence` are treated as uncertain. */
  confidence?: number;
  /** Explicit flag indicating the customer corrected or revised an earlier answer. */
  isCorrection?: boolean;
  /** True when the utterance around this field was off-topic / non-responsive. */
  isOffTopic?: boolean;
}

export type EligibilityFieldMetaMap = Partial<
  Record<EligibilityFieldKey, FieldExtractionMeta>
>;

export interface InitializeConversationStateInput {
  callId: string;
  customer: Pick<CustomerInfo, 'customerId' | 'fullName' | 'phoneNumber'> &
    Partial<Omit<CustomerInfo, 'customerId' | 'fullName' | 'phoneNumber'>>;
  initialStage?: ConversationStage;
  initialAnswers?: EligibilityAnswersPatch;
  nowIso?: string;
}

export type CustomerInfoPatch = Partial<Omit<CustomerInfo, 'customerId'>> & {
  customerId?: string;
};

export interface UpdateAnswersOptions {
  fieldMeta?: EligibilityFieldMetaMap;
  minClearConfidence?: number;
  /**
   * When true (default), a clear, valid answer for an already-populated field
   * updates it as a correction even if `isCorrection` was not explicitly set.
   * Uncertain extractions never overwrite valid answers regardless of this flag.
   */
  allowImplicitCorrections?: boolean;
  nowIso?: string;
}

export interface FieldCorrectionRecord<
  K extends EligibilityFieldKey = EligibilityFieldKey,
> {
  field: K;
  previousValue: CollectedEligibilityAnswers[K];
  newValue: CollectedEligibilityAnswers[K];
  turnIndex: number;
}

export type IgnoredExtractionReason =
  | 'uncertain_clarity'
  | 'low_confidence'
  | 'off_topic'
  | 'invalid_value'
  | 'implicit_overwrite_disabled'
  | 'uncertain_would_overwrite_valid';

export interface IgnoredExtractionRecord {
  field: EligibilityFieldKey;
  reason: IgnoredExtractionReason;
  preservedExistingValidAnswer: boolean;
}

export interface AnswersUpdateResult {
  state: ConversationState;
  appliedFields: EligibilityFieldKey[];
  correctedFields: FieldCorrectionRecord[];
  ignoredFields: IgnoredExtractionRecord[];
  eligibility: EligibilityValidationResult;
}

export interface UtteranceUpdateInput {
  utteranceText: string;
  extractedAnswers?: EligibilityAnswersPatch;
  fieldMeta?: EligibilityFieldMetaMap;
  signals?: Partial<UtteranceSignals>;
  loanCategorySignal?: LoanCategory | null;
  existingLenderName?: string | null;
  /** True when the customer asked an unrelated question (e.g., interest rates, branch info). */
  isUnrelatedQuestion?: boolean;
  /** True when the overall utterance could not be understood clearly. */
  isUnclearUtterance?: boolean;
  minClearConfidence?: number;
  allowImplicitCorrections?: boolean;
  nowIso?: string;
}

export interface UtteranceUpdateResult {
  state: ConversationState;
  appliedFields: EligibilityFieldKey[];
  correctedFields: FieldCorrectionRecord[];
  ignoredFields: IgnoredExtractionRecord[];
  hasUnrelatedQuestion: boolean;
  wasUnclearUtterance: boolean;
  eligibility: EligibilityValidationResult;
  nextQuestion: NextQuestionPlan;
}

export interface EligibilityQuestionProgress {
  answeredFields: EligibilityFieldKey[];
  missingFields: EligibilityFieldKey[];
  answeredFieldCount: number;
  totalFieldCount: number;
  questionStatus: Record<ChecklistQuestionId, QuestionCompletionStatus>;
  answeredQuestions: ChecklistQuestionId[];
  partiallyAnsweredQuestions: ChecklistQuestionId[];
  unansweredQuestions: ChecklistQuestionId[];
  lastCompletedQuestion: ChecklistQuestionId | null;
}

export interface QualificationProceedAssessment {
  /** True when the conversation can continue collecting or negotiating checklist items. */
  canContinueCollection: boolean;
  /** True only when all mandatory fields are clearly answered and pass eligibility rules. */
  canProceedToFinalQualification: boolean;
  isTerminal: boolean;
  requiresLoanTransferRouting: boolean;
  requiresNegotiation: boolean;
  isDisqualified: boolean;
  identityConfirmed: boolean;
  missingFields: EligibilityFieldKey[];
  blockingReason: string | null;
  eligibility: EligibilityValidationResult;
}

export type NextQuestionActionType =
  | 'verify_identity'
  | 'present_offer'
  | 'ask_field'
  | 'clarify_field'
  | 'negotiate_boundary'
  | 'clarify_market_value'
  | 'complete_qualification'
  | 'stop_conversation';

export interface NextQuestionPlan {
  action: NextQuestionActionType;
  questionId: ChecklistQuestionId | null;
  field: EligibilityFieldKey | null;
  /** Remaining unanswered fields belonging to `questionId` (e.g. `['incomeMode']` for Q5). */
  remainingFieldsForQuestion: EligibilityFieldKey[];
  negotiation: NegotiationOpportunity | null;
  shouldResumeAfterUnrelatedQuestion: boolean;
  reason: string;
}

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

function resolveTimestamp(nowIso?: string): string {
  return nowIso ?? new Date().toISOString();
}

function createDefaultUtteranceSignals(
  overrides?: Partial<UtteranceSignals>,
): UtteranceSignals {
  return {
    dndOptOutRequested: overrides?.dndOptOutRequested ?? false,
    wrongPersonConfirmed: overrides?.wrongPersonConfirmed ?? false,
    existingPropertyLoanMentioned:
      overrides?.existingPropertyLoanMentioned ?? false,
    emiReductionRequested: overrides?.emiReductionRequested ?? false,
    callbackRequested: overrides?.callbackRequested ?? false,
    preferredCallbackTimeText: overrides?.preferredCallbackTimeText ?? null,
    offerDeclined: overrides?.offerDeclined ?? false,
    marketValueRefusedOrUnknown:
      overrides?.marketValueRefusedOrUnknown ?? false,
  };
}

function extractAnswersFromInput(
  stateOrAnswers: ConversationState | CollectedEligibilityAnswers,
): CollectedEligibilityAnswers {
  if ('collectedAnswers' in stateOrAnswers) {
    return stateOrAnswers.collectedAnswers;
  }
  return stateOrAnswers;
}

function isLoanAmountConfirmedAndClear(value: LoanAmount): boolean {
  const effectiveInr = value.agreedInr ?? value.requestedInr;
  if (!Number.isFinite(effectiveInr) || effectiveInr <= 0) {
    return false;
  }
  // Range statements like "40 to 50 lakh" are not finalized until confirmed.
  if (value.isRangeAmbiguous && value.agreedInr === null) {
    return false;
  }
  return true;
}

function isLoanAmountStructurallyStorable(value: LoanAmount): boolean {
  const effectiveInr = value.agreedInr ?? value.requestedInr;
  return Number.isFinite(effectiveInr) && effectiveInr > 0;
}

function isPropertyMarketValueClear(value: PropertyMarketValue): boolean {
  return Number.isFinite(value.estimatedValueInr) && value.estimatedValueInr > 0;
}

function isLoanTenureClear(value: LoanTenure): boolean {
  const effectiveYears = value.agreedYears ?? value.requestedYears;
  return Number.isFinite(effectiveYears) && effectiveYears > 0;
}

function areFieldValuesEqual<K extends EligibilityFieldKey>(
  field: K,
  a: CollectedEligibilityAnswers[K],
  b: CollectedEligibilityAnswers[K],
): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }

  switch (field) {
    case 'loanAmount': {
      const la = a as LoanAmount;
      const lb = b as LoanAmount;
      return (
        la.requestedInr === lb.requestedInr &&
        la.agreedInr === lb.agreedInr &&
        la.isRangeAmbiguous === lb.isRangeAmbiguous &&
        la.negotiationStatus === lb.negotiationStatus
      );
    }
    case 'propertyMarketValue': {
      const ma = a as PropertyMarketValue;
      const mb = b as PropertyMarketValue;
      return (
        ma.estimatedValueInr === mb.estimatedValueInr &&
        ma.isApproximate === mb.isApproximate
      );
    }
    case 'loanTenure': {
      const ta = a as LoanTenure;
      const tb = b as LoanTenure;
      return (
        ta.requestedYears === tb.requestedYears &&
        ta.agreedYears === tb.agreedYears &&
        ta.negotiationStatus === tb.negotiationStatus
      );
    }
    default:
      return false;
  }
}

function classifyExtractionRejection(
  field: EligibilityFieldKey,
  candidate: CollectedEligibilityAnswers[EligibilityFieldKey],
  meta: FieldExtractionMeta | undefined,
  minClearConfidence: number,
): IgnoredExtractionReason | null {
  if (meta?.isOffTopic) {
    return 'off_topic';
  }
  if (meta?.clarity === 'uncertain') {
    return 'uncertain_clarity';
  }
  if (
    meta?.confidence !== undefined &&
    (!Number.isFinite(meta.confidence) || meta.confidence < minClearConfidence)
  ) {
    return 'low_confidence';
  }
  if (candidate === null || candidate === undefined) {
    return 'invalid_value';
  }

  if (field === 'loanAmount') {
    if (!isLoanAmountStructurallyStorable(candidate as LoanAmount)) {
      return 'invalid_value';
    }
    return null;
  }

  if (!isFieldValueSufficientlyClear(field, candidate)) {
    return 'invalid_value';
  }

  return null;
}

function hasCustomerLevelStopOutcome(state: ConversationState): boolean {
  if (state.customer.dndOptOut) {
    return true;
  }
  if (state.customer.identityStatus === 'wrong_person') {
    return true;
  }
  const code = state.qualificationOutcome.outcomeCode;
  return (
    code === 'OPT_OUT_DND' ||
    code === 'WRONG_NUMBER' ||
    code === 'NOT_INTERESTED' ||
    code === 'INCOMPLETE_CALLBACK_REQUESTED' ||
    code === 'INCOMPLETE_MARKET_VALUE' ||
    code === 'INCOMPLETE_DROPPED'
  );
}

function resolveLoanTransferTrigger(
  state: ConversationState,
  signals?: Partial<UtteranceSignals>,
  loanCategorySignal?: LoanCategory | null,
): LoanTransferTrigger {
  if (signals?.emiReductionRequested) {
    return 'emi_reduction_request';
  }
  if (signals?.existingPropertyLoanMentioned) {
    return 'existing_property_loan';
  }
  if (state.collectedAnswers.documentAvailability === 'held_by_existing_lender') {
    return 'documents_with_existing_lender';
  }
  if (loanCategorySignal === 'loan_transfer') {
    return 'balance_transfer_request';
  }
  return state.loanTransferContext?.trigger ?? 'existing_property_loan';
}

function buildLoanTransferCallback(
  state: ConversationState,
  trigger: LoanTransferTrigger,
): CallbackDetails {
  const existing = state.callbackDetails;
  if (existing?.callbackType === 'loan_transfer_specialist') {
    return existing;
  }
  return {
    callbackType: 'loan_transfer_specialist',
    status: 'requested',
    requestedByCustomer: false,
    preferredTimeText: null,
    preferredDateTimeIso: null,
    triggerReason:
      trigger === 'emi_reduction_request'
        ? 'emi_reduction_request'
        : 'existing_loan_transfer',
    resumeFromField: null,
    requestedAtStage: state.currentStage,
    crmTaskId: null,
  };
}

function deriveActiveCollectionStage(
  state: ConversationState,
  eligibility: EligibilityValidationResult,
): ConversationStage {
  if (eligibility.negotiations.length > 0) {
    const primaryNegotiation = eligibility.negotiations[0];
    return primaryNegotiation.field === 'loanTenure'
      ? 'NEGOTIATE_TENURE'
      : 'NEGOTIATE_LOAN_AMOUNT';
  }

  if (
    state.marketValueClarificationCount > 0 &&
    state.collectedAnswers.propertyMarketValue === null &&
    state.currentStage === 'CLARIFY_MARKET_VALUE'
  ) {
    return 'CLARIFY_MARKET_VALUE';
  }

  if (
    state.currentStage === 'CALL_INITIATED' ||
    state.currentStage === 'GREETING_AND_IDENTITY_VERIFICATION' ||
    state.currentStage === 'PRESENT_LAP_OFFER'
  ) {
    const anyAnswered = getAnsweredEligibilityFields(state.collectedAnswers).length > 0;
    if (anyAnswered) {
      return 'ELIGIBILITY_COLLECTION_LOOP';
    }
    return state.currentStage;
  }

  return 'ELIGIBILITY_COLLECTION_LOOP';
}

// ---------------------------------------------------------------------------
// 1. Initialization
// ---------------------------------------------------------------------------

/**
 * Creates a fresh `CollectedEligibilityAnswers` object with every slot
 * explicitly initialized to `null`.
 */
export function createEmptyEligibilityAnswers(): CollectedEligibilityAnswers {
  return {
    propertyType: null,
    ownershipStatus: null,
    documentAvailability: null,
    loanAmount: null,
    occupation: null,
    incomeMode: null,
    propertyMarketValue: null,
    loanTenure: null,
  };
}

/**
 * 1. Initializes conversation state for a new outbound call.
 */
export function initializeConversationState(
  input: InitializeConversationStateInput,
): ConversationState {
  const nowIso = resolveTimestamp(input.nowIso);

  const customer: CustomerInfo = {
    customerId: input.customer.customerId,
    fullName: input.customer.fullName,
    phoneNumber: input.customer.phoneNumber,
    preferredLanguage: input.customer.preferredLanguage ?? 'en',
    campaignId: input.customer.campaignId ?? null,
    identityStatus: input.customer.identityStatus ?? 'unverified',
    dndOptOut: input.customer.dndOptOut ?? false,
  };

  const baseState: ConversationState = {
    callId: input.callId,
    customer,
    currentStage: input.initialStage ?? 'CALL_INITIATED',
    loanCategory: null,
    collectedAnswers: createEmptyEligibilityAnswers(),
    missingFields: [...MANDATORY_ELIGIBILITY_FIELDS],
    qualificationStatus: 'in_progress',
    qualificationOutcome: {
      status: 'in_progress',
      outcomeCode: null,
      disqualificationReason: null,
      decidedAtStage: null,
      decidedAtIso: null,
    },
    hasRequestedCallback: false,
    callbackDetails: null,
    loanTransferContext: null,
    marketValueClarificationCount: 0,
    utteranceHistory: [],
    turnCount: 0,
    startedAtIso: nowIso,
    lastUpdatedAtIso: nowIso,
  };

  const withCustomerOutcomes = syncConversationOutcome(baseState, { nowIso });

  if (input.initialAnswers !== undefined) {
    return updateEligibilityAnswers(withCustomerOutcomes, input.initialAnswers, {
      nowIso,
    }).state;
  }

  return withCustomerOutcomes;
}

// ---------------------------------------------------------------------------
// 2. Customer Information Updates
// ---------------------------------------------------------------------------

/**
 * 2. Updates customer metadata (identity verification, language, DND opt-out)
 * and immediately reflects compliance/identity outcomes on the conversation state.
 */
export function updateCustomerInfo(
  state: ConversationState,
  patch: CustomerInfoPatch,
  nowIso?: string,
): ConversationState {
  const timestamp = resolveTimestamp(nowIso);
  const updatedCustomer: CustomerInfo = {
    ...state.customer,
    ...patch,
  };

  let nextStage = state.currentStage;
  if (
    updatedCustomer.identityStatus === 'confirmed' &&
    !updatedCustomer.dndOptOut &&
    (state.currentStage === 'CALL_INITIATED' ||
      state.currentStage === 'GREETING_AND_IDENTITY_VERIFICATION')
  ) {
    nextStage = 'PRESENT_LAP_OFFER';
  }

  const nextState: ConversationState = {
    ...state,
    customer: updatedCustomer,
    currentStage: nextStage,
    lastUpdatedAtIso: timestamp,
  };

  return syncConversationOutcome(nextState, { nowIso: timestamp });
}

// ---------------------------------------------------------------------------
// 3 & 4. Clarity Checks, Missing Fields, and Answered Question Tracking
// ---------------------------------------------------------------------------

/**
 * Verifies whether a field's value is sufficiently clear and structurally valid
 * to be considered answered.
 *
 * Note: Ambiguous loan amount ranges (`isRangeAmbiguous && agreedInr === null`)
 * and non-positive numeric estimates are NOT considered clearly answered.
 */
export function isFieldValueSufficientlyClear<K extends EligibilityFieldKey>(
  field: K,
  value: CollectedEligibilityAnswers[K],
): boolean {
  if (value === null || value === undefined) {
    return false;
  }

  switch (field) {
    case 'propertyType':
      return VALID_PROPERTY_TYPES.has(value as PropertyType);
    case 'ownershipStatus':
      return VALID_OWNERSHIP_STATUSES.has(value as OwnershipStatus);
    case 'documentAvailability':
      return VALID_DOCUMENT_AVAILABILITIES.has(value as DocumentAvailability);
    case 'loanAmount':
      return isLoanAmountConfirmedAndClear(value as LoanAmount);
    case 'occupation':
      return VALID_OCCUPATIONS.has(value as Occupation);
    case 'incomeMode':
      return VALID_INCOME_MODES.has(value as IncomeMode);
    case 'propertyMarketValue':
      return isPropertyMarketValueClear(value as PropertyMarketValue);
    case 'loanTenure':
      return isLoanTenureClear(value as LoanTenure);
    default:
      return false;
  }
}

/**
 * Returns true if the given eligibility field has been clearly answered.
 */
export function isFieldAnswered(
  stateOrAnswers: ConversationState | CollectedEligibilityAnswers,
  field: EligibilityFieldKey,
): boolean {
  const answers = extractAnswersFromInput(stateOrAnswers);
  return isFieldValueSufficientlyClear(field, answers[field]);
}

/**
 * 3. Returns the ordered list of mandatory eligibility fields that have not yet
 * been clearly answered.
 */
export function identifyMissingEligibilityFields(
  stateOrAnswers: ConversationState | CollectedEligibilityAnswers,
): EligibilityFieldKey[] {
  const answers = extractAnswersFromInput(stateOrAnswers);
  return MANDATORY_ELIGIBILITY_FIELDS.filter(
    (field) => !isFieldValueSufficientlyClear(field, answers[field]),
  );
}

/**
 * 4a. Returns the ordered list of eligibility fields that are clearly answered.
 */
export function getAnsweredEligibilityFields(
  stateOrAnswers: ConversationState | CollectedEligibilityAnswers,
): EligibilityFieldKey[] {
  const answers = extractAnswersFromInput(stateOrAnswers);
  return MANDATORY_ELIGIBILITY_FIELDS.filter((field) =>
    isFieldValueSufficientlyClear(field, answers[field]),
  );
}

/**
 * 4b. Computes comprehensive field-level and Q1-Q7 question-level completion
 * progress, including partial completion of composite question Q5 (`Q5a` + `Q5b`).
 */
export function getQuestionProgress(
  stateOrAnswers: ConversationState | CollectedEligibilityAnswers,
): EligibilityQuestionProgress {
  const answers = extractAnswersFromInput(stateOrAnswers);
  const answeredFields = getAnsweredEligibilityFields(answers);
  const missingFields = identifyMissingEligibilityFields(answers);

  const questionStatus = {} as Record<ChecklistQuestionId, QuestionCompletionStatus>;
  const answeredQuestions: ChecklistQuestionId[] = [];
  const partiallyAnsweredQuestions: ChecklistQuestionId[] = [];
  const unansweredQuestions: ChecklistQuestionId[] = [];

  for (const question of CHECKLIST_QUESTIONS) {
    const answeredCount = question.fields.filter((field) =>
      isFieldValueSufficientlyClear(field, answers[field]),
    ).length;

    if (answeredCount === question.fields.length) {
      questionStatus[question.id] = 'answered';
      answeredQuestions.push(question.id);
    } else if (answeredCount > 0) {
      questionStatus[question.id] = 'partial';
      partiallyAnsweredQuestions.push(question.id);
    } else {
      questionStatus[question.id] = 'unanswered';
      unansweredQuestions.push(question.id);
    }
  }

  const lastCompletedQuestion =
    answeredQuestions.length > 0
      ? answeredQuestions[answeredQuestions.length - 1]
      : null;

  return {
    answeredFields,
    missingFields,
    answeredFieldCount: answeredFields.length,
    totalFieldCount: MANDATORY_ELIGIBILITY_FIELDS.length,
    questionStatus,
    answeredQuestions,
    partiallyAnsweredQuestions,
    unansweredQuestions,
    lastCompletedQuestion,
  };
}

// ---------------------------------------------------------------------------
// 5. Updating & Correcting Eligibility Answers
// ---------------------------------------------------------------------------

/**
 * 5a. Applies a partial eligibility answer patch (supporting multi-slot and
 * out-of-order updates as well as explicit/implicit corrections).
 *
 * Guardrails:
 * - Never marks a field as answered until it is sufficiently clear.
 * - Never overwrites a previously valid answer with an uncertain, low-confidence,
 *   off-topic, invalid, or ambiguous extraction.
 */
export function updateEligibilityAnswers(
  state: ConversationState,
  patch: EligibilityAnswersPatch,
  options: UpdateAnswersOptions = {},
): AnswersUpdateResult {
  const timestamp = resolveTimestamp(options.nowIso);
  const minClearConfidence =
    options.minClearConfidence ?? DEFAULT_MIN_CLEAR_CONFIDENCE;
  const allowImplicitCorrections = options.allowImplicitCorrections ?? true;
  const fieldMeta = options.fieldMeta ?? {};

  const nextAnswers: CollectedEligibilityAnswers = { ...state.collectedAnswers };
  const appliedFields: EligibilityFieldKey[] = [];
  const correctedFields: FieldCorrectionRecord[] = [];
  const ignoredFields: IgnoredExtractionRecord[] = [];

  for (const field of MANDATORY_ELIGIBILITY_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) {
      continue;
    }

    const incoming = patch[field];
    if (incoming === undefined) {
      continue;
    }

    const meta = fieldMeta[field];
    const existing = nextAnswers[field];
    const hasExistingClearAnswer = isFieldValueSufficientlyClear(field, existing);

    const rejectionReason = classifyExtractionRejection(
      field,
      incoming,
      meta,
      minClearConfidence,
    );

    if (rejectionReason !== null) {
      ignoredFields.push({
        field,
        reason: rejectionReason,
        preservedExistingValidAnswer: hasExistingClearAnswer,
      });
      continue;
    }

    const incomingIsFinalClear = isFieldValueSufficientlyClear(
      field,
      incoming as CollectedEligibilityAnswers[typeof field],
    );

    // Protect a previously valid clear answer from an ambiguous range update
    // (e.g., overwriting "50 lakh" with "40 to 50 lakh" unless explicitly corrected).
    if (hasExistingClearAnswer && !incomingIsFinalClear && !meta?.isCorrection) {
      ignoredFields.push({
        field,
        reason: 'uncertain_would_overwrite_valid',
        preservedExistingValidAnswer: true,
      });
      continue;
    }

    // If an existing clear answer is present and differs from the incoming value,
    // check whether implicit corrections are permitted.
    if (hasExistingClearAnswer) {
      const unchanged = areFieldValuesEqual(
        field,
        existing as CollectedEligibilityAnswers[typeof field],
        incoming as CollectedEligibilityAnswers[typeof field],
      );
      if (unchanged) {
        continue;
      }

      if (!meta?.isCorrection && !allowImplicitCorrections) {
        ignoredFields.push({
          field,
          reason: 'implicit_overwrite_disabled',
          preservedExistingValidAnswer: true,
        });
        continue;
      }

      correctedFields.push({
        field,
        previousValue: existing,
        newValue: incoming as CollectedEligibilityAnswers[typeof field],
        turnIndex: state.turnCount,
      });
    }

    (nextAnswers as Record<EligibilityFieldKey, unknown>)[field] = incoming;
    appliedFields.push(field);
  }

  const missingFields = identifyMissingEligibilityFields(nextAnswers);
  const intermediateState: ConversationState = {
    ...state,
    collectedAnswers: nextAnswers,
    missingFields,
    lastUpdatedAtIso: timestamp,
  };

  const syncedState = syncConversationOutcome(intermediateState, {
    nowIso: timestamp,
  });

  const eligibility = evaluateEligibility({
    answers: syncedState.collectedAnswers,
    loanCategory: syncedState.loanCategory,
    loanTransferContext: syncedState.loanTransferContext,
  });

  return {
    state: syncedState,
    appliedFields,
    correctedFields,
    ignoredFields,
    eligibility,
  };
}

/**
 * 5b. Explicitly corrects a previously collected eligibility answer and
 * recalculates missing fields and conversation outcome.
 */
export function correctEligibilityAnswer<K extends EligibilityFieldKey>(
  state: ConversationState,
  field: K,
  newValue: NonNullable<CollectedEligibilityAnswers[K]>,
  options: Omit<UpdateAnswersOptions, 'allowImplicitCorrections'> = {},
): AnswersUpdateResult {
  const existingMeta = options.fieldMeta?.[field] ?? {};
  return updateEligibilityAnswers(
    state,
    { [field]: newValue } as EligibilityAnswersPatch,
    {
      ...options,
      allowImplicitCorrections: true,
      fieldMeta: {
        ...options.fieldMeta,
        [field]: {
          ...existingMeta,
          clarity: existingMeta.clarity ?? 'clear',
          isCorrection: true,
        },
      },
    },
  );
}

/**
 * Applies a full conversational turn (multi-answer extraction, global signals,
 * unrelated questions, or unclear speech) and computes the next question plan.
 */
export function applyUtteranceUpdate(
  state: ConversationState,
  input: UtteranceUpdateInput,
): UtteranceUpdateResult {
  const timestamp = resolveTimestamp(input.nowIso);
  const nextTurnIndex = state.turnCount + 1;
  const signals = createDefaultUtteranceSignals(input.signals);

  // If the entire utterance was unclear and no explicit clear fields were provided,
  // skip mutating any checklist slots while still logging the turn.
  const patchToApply: EligibilityAnswersPatch =
    input.isUnclearUtterance && input.extractedAnswers === undefined
      ? {}
      : (input.extractedAnswers ?? {});

  const effectiveFieldMeta: EligibilityFieldMetaMap = { ...input.fieldMeta };
  if (input.isUnclearUtterance) {
    for (const key of Object.keys(patchToApply) as EligibilityFieldKey[]) {
      const currentMeta = effectiveFieldMeta[key];
      if (currentMeta?.clarity !== 'clear') {
        effectiveFieldMeta[key] = {
          ...currentMeta,
          clarity: 'uncertain',
        };
      }
    }
  }

  const updateResult = updateEligibilityAnswers(
    { ...state, turnCount: nextTurnIndex },
    patchToApply,
    {
      fieldMeta: effectiveFieldMeta,
      minClearConfidence: input.minClearConfidence,
      allowImplicitCorrections: input.allowImplicitCorrections,
      nowIso: timestamp,
    },
  );

  let nextState = updateResult.state;

  // Apply global customer compliance / identity signals from this utterance.
  if (signals.dndOptOutRequested || signals.wrongPersonConfirmed) {
    nextState = updateCustomerInfo(
      nextState,
      {
        dndOptOut: signals.dndOptOutRequested || nextState.customer.dndOptOut,
        identityStatus: signals.wrongPersonConfirmed
          ? 'wrong_person'
          : nextState.customer.identityStatus,
      },
      timestamp,
    );
  }

  const appliedPatch: EligibilityAnswersPatch = {};
  for (const field of updateResult.appliedFields) {
    (appliedPatch as Record<EligibilityFieldKey, unknown>)[field] =
      nextState.collectedAnswers[field];
  }

  const extractionRecord: UtteranceExtraction = {
    turnIndex: nextTurnIndex,
    utteranceText: input.utteranceText,
    extractedAnswers: appliedPatch,
    extractedFields: updateResult.appliedFields,
    signals,
    loanCategorySignal: input.loanCategorySignal ?? null,
    capturedAtIso: timestamp,
  };

  nextState = {
    ...nextState,
    turnCount: nextTurnIndex,
    utteranceHistory: [...nextState.utteranceHistory, extractionRecord],
    lastUpdatedAtIso: timestamp,
  };

  nextState = syncConversationOutcome(nextState, {
    signals,
    loanCategorySignal: input.loanCategorySignal ?? null,
    existingLenderName: input.existingLenderName ?? null,
    nowIso: timestamp,
  });

  const eligibility = evaluateEligibility({
    answers: nextState.collectedAnswers,
    loanCategory: nextState.loanCategory,
    loanTransferContext: nextState.loanTransferContext,
  });

  const unclearFields = updateResult.ignoredFields.map((item) => item.field);
  const hasUnrelatedQuestion = input.isUnrelatedQuestion ?? false;
  const wasUnclearUtterance =
    (input.isUnclearUtterance ?? false) ||
    (unclearFields.length > 0 && updateResult.appliedFields.length === 0);

  const nextQuestion = determineNextQuestion(nextState, {
    hasUnrelatedQuestion,
    unclearFields,
  });

  return {
    state: nextState,
    appliedFields: updateResult.appliedFields,
    correctedFields: updateResult.correctedFields,
    ignoredFields: updateResult.ignoredFields,
    hasUnrelatedQuestion,
    wasUnclearUtterance,
    eligibility,
    nextQuestion,
  };
}

/**
 * Resolves a pending ₹75 lakh loan amount cap or range negotiation.
 */
export function resolveLoanAmountNegotiation(
  state: ConversationState,
  resolution: { accepted: boolean; agreedInr?: number; nowIso?: string },
): ConversationState {
  const existing = state.collectedAnswers.loanAmount;
  if (existing === null) {
    return state;
  }

  const timestamp = resolveTimestamp(resolution.nowIso);

  if (!resolution.accepted) {
    const declined: LoanAmount = {
      ...existing,
      negotiationStatus: 'declined_adjustment',
    };
    return updateEligibilityAnswers(
      state,
      { loanAmount: declined },
      {
        allowImplicitCorrections: true,
        fieldMeta: { loanAmount: { clarity: 'clear', isCorrection: true } },
        nowIso: timestamp,
      },
    ).state;
  }

  const targetInr =
    resolution.agreedInr ?? Math.min(existing.requestedInr, MAX_LAP_LOAN_AMOUNT_INR);
  const adjusted: LoanAmount = {
    ...existing,
    agreedInr: targetInr,
    isRangeAmbiguous: false,
    negotiationStatus: 'adjusted_by_customer',
  };

  return updateEligibilityAnswers(
    state,
    { loanAmount: adjusted },
    {
      allowImplicitCorrections: true,
      fieldMeta: { loanAmount: { clarity: 'clear', isCorrection: true } },
      nowIso: timestamp,
    },
  ).state;
}

/**
 * Resolves a pending 3-15 year loan tenure boundary negotiation.
 */
export function resolveLoanTenureNegotiation(
  state: ConversationState,
  resolution: { accepted: boolean; agreedYears?: number; nowIso?: string },
): ConversationState {
  const existing = state.collectedAnswers.loanTenure;
  if (existing === null) {
    return state;
  }

  const timestamp = resolveTimestamp(resolution.nowIso);

  if (!resolution.accepted) {
    const declined: LoanTenure = {
      ...existing,
      negotiationStatus: 'declined_adjustment',
    };
    return updateEligibilityAnswers(
      state,
      { loanTenure: declined },
      {
        allowImplicitCorrections: true,
        fieldMeta: { loanTenure: { clarity: 'clear', isCorrection: true } },
        nowIso: timestamp,
      },
    ).state;
  }

  const clampedDefault = Math.min(
    MAX_LAP_TENURE_YEARS,
    Math.max(MIN_LAP_TENURE_YEARS, Math.round(existing.requestedYears)),
  );
  const targetYears = resolution.agreedYears ?? clampedDefault;
  const adjusted: LoanTenure = {
    ...existing,
    agreedYears: targetYears,
    negotiationStatus: 'adjusted_by_customer',
  };

  return updateEligibilityAnswers(
    state,
    { loanTenure: adjusted },
    {
      allowImplicitCorrections: true,
      fieldMeta: { loanTenure: { clarity: 'clear', isCorrection: true } },
      nowIso: timestamp,
    },
  ).state;
}

// ---------------------------------------------------------------------------
// 6. Qualification Readiness Detection
// ---------------------------------------------------------------------------

/**
 * 6. Evaluates whether qualification can continue collecting answers and whether
 * all mandatory gates are satisfied to proceed to final backend qualification.
 */
export function canProceedWithQualification(
  state: ConversationState,
): QualificationProceedAssessment {
  const missingFields = identifyMissingEligibilityFields(state.collectedAnswers);
  const eligibility = evaluateEligibility({
    answers: state.collectedAnswers,
    loanCategory: state.loanCategory,
    loanTransferContext: state.loanTransferContext,
  });

  const isTerminal =
    TERMINAL_CONVERSATION_STAGES.has(state.currentStage) ||
    hasCustomerLevelStopOutcome(state) ||
    state.qualificationStatus === 'disqualified' ||
    state.qualificationStatus === 'loan_transfer_routing';

  const identityConfirmed = state.customer.identityStatus === 'confirmed';

  let blockingReason: string | null = null;
  if (state.customer.dndOptOut || state.qualificationOutcome.outcomeCode === 'OPT_OUT_DND') {
    blockingReason = 'Customer opted out (DND).';
  } else if (
    state.customer.identityStatus === 'wrong_person' ||
    state.qualificationOutcome.outcomeCode === 'WRONG_NUMBER'
  ) {
    blockingReason = 'Reached wrong person / invalid number.';
  } else if (eligibility.requiresLoanTransferRouting) {
    blockingReason =
      'Existing property loan, EMI reduction request, or lender-held documents require Loan Transfer Specialist routing.';
  } else if (state.hasRequestedCallback) {
    blockingReason = 'Customer requested a callback at a later time.';
  } else if (state.qualificationOutcome.outcomeCode === 'NOT_INTERESTED') {
    blockingReason = 'Customer declined the LAP offer.';
  } else if (state.qualificationOutcome.outcomeCode === 'INCOMPLETE_MARKET_VALUE') {
    blockingReason = 'Property market value could not be collected after clarification.';
  } else if (state.qualificationOutcome.outcomeCode === 'INCOMPLETE_DROPPED') {
    blockingReason = 'Call dropped before completing qualification.';
  } else if (eligibility.status === 'disqualified') {
    blockingReason = `Disqualified under ${eligibility.outcomeCode ?? 'eligibility rules'}.`;
  } else if (eligibility.requiresNegotiation) {
    blockingReason = `Boundary negotiation or clarification required for ${eligibility.negotiations.map((n) => n.field).join(', ')}.`;
  } else if (!identityConfirmed) {
    blockingReason = 'Customer identity has not been confirmed yet.';
  } else if (missingFields.length > 0) {
    blockingReason = `Missing clear answers for: ${missingFields.join(', ')}.`;
  }

  const canContinueCollection =
    !isTerminal &&
    !state.hasRequestedCallback &&
    !eligibility.requiresLoanTransferRouting &&
    eligibility.status !== 'disqualified';

  const canProceedToFinalQualification =
    canContinueCollection &&
    identityConfirmed &&
    missingFields.length === 0 &&
    eligibility.status === 'qualified' &&
    eligibility.isEligible;

  return {
    canContinueCollection,
    canProceedToFinalQualification,
    isTerminal,
    requiresLoanTransferRouting: eligibility.requiresLoanTransferRouting,
    requiresNegotiation: eligibility.requiresNegotiation,
    isDisqualified: eligibility.status === 'disqualified',
    identityConfirmed,
    missingFields,
    blockingReason,
    eligibility,
  };
}

// ---------------------------------------------------------------------------
// 7. Maintaining Conversation Outcomes & Lifecycle Transitions
// ---------------------------------------------------------------------------

/**
 * 7. Synchronizes `loanCategory`, `qualificationStatus`, `qualificationOutcome`,
 * `callbackDetails`, `loanTransferContext`, and `currentStage` according to the
 * documented P1-P8 priority hierarchy.
 */
export function syncConversationOutcome(
  state: ConversationState,
  options: {
    signals?: Partial<UtteranceSignals>;
    loanCategorySignal?: LoanCategory | null;
    existingLenderName?: string | null;
    nowIso?: string;
  } = {},
): ConversationState {
  const timestamp = resolveTimestamp(options.nowIso);
  const signals = options.signals;
  const missingFields = identifyMissingEligibilityFields(state.collectedAnswers);

  // P1a: DND / Opt-out overrides everything.
  if (
    state.customer.dndOptOut ||
    signals?.dndOptOutRequested ||
    state.qualificationOutcome.outcomeCode === 'OPT_OUT_DND'
  ) {
    return {
      ...state,
      customer: { ...state.customer, dndOptOut: true },
      missingFields,
      currentStage: 'END_OPT_OUT_DND',
      qualificationStatus: 'incomplete',
      qualificationOutcome: {
        status: 'incomplete',
        outcomeCode: 'OPT_OUT_DND',
        disqualificationReason: null,
        decidedAtStage: state.currentStage,
        decidedAtIso: state.qualificationOutcome.decidedAtIso ?? timestamp,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // P1b: Wrong number / wrong person.
  if (
    state.customer.identityStatus === 'wrong_person' ||
    signals?.wrongPersonConfirmed ||
    state.qualificationOutcome.outcomeCode === 'WRONG_NUMBER'
  ) {
    return {
      ...state,
      customer: { ...state.customer, identityStatus: 'wrong_person' },
      missingFields,
      currentStage: 'END_WRONG_NUMBER',
      qualificationStatus: 'incomplete',
      qualificationOutcome: {
        status: 'incomplete',
        outcomeCode: 'WRONG_NUMBER',
        disqualificationReason: null,
        decidedAtStage: state.currentStage,
        decidedAtIso: state.qualificationOutcome.decidedAtIso ?? timestamp,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // Sticky non-checklist terminal outcomes (call dropped).
  if (state.qualificationOutcome.outcomeCode === 'INCOMPLETE_DROPPED') {
    return {
      ...state,
      missingFields,
      currentStage: 'END_INCOMPLETE_DROPPED',
      qualificationStatus: 'incomplete',
      lastUpdatedAtIso: timestamp,
    };
  }

  // P2: Existing property loan, EMI reduction request, or lender-held documents.
  const hasSignalTransfer =
    Boolean(signals?.existingPropertyLoanMentioned) ||
    Boolean(signals?.emiReductionRequested) ||
    options.loanCategorySignal === 'loan_transfer';
  const hasLenderHeldDocs =
    state.collectedAnswers.documentAvailability === 'held_by_existing_lender';
  const transferWasOnlyFromLenderDocs =
    state.loanTransferContext?.trigger === 'documents_with_existing_lender' &&
    !hasLenderHeldDocs &&
    !hasSignalTransfer;
  const hasExplicitTransferContext =
    state.loanTransferContext !== null && !transferWasOnlyFromLenderDocs;

  const baseStateForFreshLap: ConversationState = transferWasOnlyFromLenderDocs
    ? {
        ...state,
        loanCategory:
          state.loanCategory === 'loan_transfer'
            ? 'fresh_lap'
            : state.loanCategory,
        loanTransferContext: null,
        callbackDetails:
          state.callbackDetails?.callbackType === 'loan_transfer_specialist'
            ? null
            : state.callbackDetails,
      }
    : state;

  if (hasSignalTransfer || hasLenderHeldDocs || hasExplicitTransferContext) {
    const trigger = resolveLoanTransferTrigger(
      state,
      signals,
      options.loanCategorySignal,
    );
    const loanTransferContext: LoanTransferContext =
      state.loanTransferContext ?? {
        trigger,
        existingLenderName: options.existingLenderName ?? null,
        detectedAtStage: state.currentStage,
        detectedAtTurn: state.turnCount,
      };

    const nextStage: ConversationStage =
      state.currentStage === 'END_LOAN_TRANSFER'
        ? 'END_LOAN_TRANSFER'
        : 'LOAN_TRANSFER_ROUTING';

    return {
      ...state,
      loanCategory: 'loan_transfer',
      missingFields,
      loanTransferContext,
      callbackDetails: buildLoanTransferCallback(state, trigger),
      currentStage: nextStage,
      qualificationStatus: 'loan_transfer_routing',
      qualificationOutcome: {
        status: 'loan_transfer_routing',
        outcomeCode: 'ROUTE_LOAN_TRANSFER',
        disqualificationReason: null,
        decidedAtStage:
          state.qualificationOutcome.decidedAtStage ?? state.currentStage,
        decidedAtIso: state.qualificationOutcome.decidedAtIso ?? timestamp,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // P3: Busy customer, unavailable third-party answer, or callback requested.
  if (
    signals?.callbackRequested ||
    state.hasRequestedCallback ||
    state.customer.identityStatus === 'third_party_unavailable' ||
    state.qualificationOutcome.outcomeCode === 'INCOMPLETE_CALLBACK_REQUESTED'
  ) {
    const resumeFromField = missingFields[0] ?? null;
    const preferredTimeText =
      signals?.preferredCallbackTimeText ??
      state.callbackDetails?.preferredTimeText ??
      null;
    const isThirdPartyUnavailable =
      state.customer.identityStatus === 'third_party_unavailable' &&
      !signals?.callbackRequested &&
      !state.hasRequestedCallback;

    const callbackDetails: CallbackDetails = {
      callbackType: 'customer_followup',
      status: state.callbackDetails?.status ?? 'requested',
      requestedByCustomer: !isThirdPartyUnavailable,
      preferredTimeText,
      preferredDateTimeIso: state.callbackDetails?.preferredDateTimeIso ?? null,
      triggerReason: preferredTimeText
        ? 'customer_requested_later_time'
        : 'customer_busy',
      resumeFromField,
      requestedAtStage:
        state.callbackDetails?.requestedAtStage ?? state.currentStage,
      crmTaskId: state.callbackDetails?.crmTaskId ?? null,
    };

    const nextStage: ConversationStage =
      state.currentStage === 'END_CALLBACK_REQUESTED'
        ? 'END_CALLBACK_REQUESTED'
        : 'HANDLE_CALLBACK_REQUEST';

    return {
      ...state,
      missingFields,
      hasRequestedCallback: true,
      callbackDetails,
      currentStage: nextStage,
      qualificationStatus: 'incomplete',
      qualificationOutcome: {
        status: 'incomplete',
        outcomeCode: 'INCOMPLETE_CALLBACK_REQUESTED',
        disqualificationReason: null,
        decidedAtStage:
          state.qualificationOutcome.decidedAtStage ?? state.currentStage,
        decidedAtIso: state.qualificationOutcome.decidedAtIso ?? timestamp,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // P4: Customer declined the offer / not interested.
  if (
    signals?.offerDeclined ||
    state.qualificationOutcome.outcomeCode === 'NOT_INTERESTED'
  ) {
    return {
      ...state,
      missingFields,
      currentStage: 'END_NOT_INTERESTED',
      qualificationStatus: 'incomplete',
      qualificationOutcome: {
        status: 'incomplete',
        outcomeCode: 'NOT_INTERESTED',
        disqualificationReason: null,
        decidedAtStage:
          state.qualificationOutcome.decidedAtStage ?? state.currentStage,
        decidedAtIso: state.qualificationOutcome.decidedAtIso ?? timestamp,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // Evaluate deterministic LAP eligibility rules against current answers.
  const eligibility = evaluateEligibility({
    answers: baseStateForFreshLap.collectedAnswers,
    loanCategory: baseStateForFreshLap.loanCategory ?? 'fresh_lap',
    loanTransferContext: baseStateForFreshLap.loanTransferContext,
  });

  // P5: Hard disqualification on any answered checklist field.
  if (eligibility.status === 'disqualified') {
    const disqualificationCode = eligibility.disqualificationCodes[0] ?? null;
    const nextStage: ConversationStage =
      baseStateForFreshLap.currentStage === 'END_DISQUALIFIED'
        ? 'END_DISQUALIFIED'
        : 'IMMEDIATE_DISQUALIFICATION';

    return {
      ...baseStateForFreshLap,
      loanCategory: baseStateForFreshLap.loanCategory ?? 'fresh_lap',
      missingFields,
      currentStage: nextStage,
      qualificationStatus: 'disqualified',
      qualificationOutcome: {
        status: 'disqualified',
        outcomeCode: disqualificationCode,
        disqualificationReason: disqualificationCode,
        decidedAtStage: baseStateForFreshLap.currentStage,
        decidedAtIso: timestamp,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // Q6 Market value refusal / unable to estimate handling (clarify once, then incomplete).
  if (
    signals?.marketValueRefusedOrUnknown &&
    baseStateForFreshLap.collectedAnswers.propertyMarketValue === null
  ) {
    if (baseStateForFreshLap.marketValueClarificationCount >= 1) {
      return {
        ...baseStateForFreshLap,
        loanCategory: baseStateForFreshLap.loanCategory ?? 'fresh_lap',
        missingFields,
        marketValueClarificationCount:
          baseStateForFreshLap.marketValueClarificationCount + 1,
        currentStage: 'END_INCOMPLETE_MARKET_VALUE',
        qualificationStatus: 'incomplete',
        qualificationOutcome: {
          status: 'incomplete',
          outcomeCode: 'INCOMPLETE_MARKET_VALUE',
          disqualificationReason: null,
          decidedAtStage: baseStateForFreshLap.currentStage,
          decidedAtIso: timestamp,
        },
        lastUpdatedAtIso: timestamp,
      };
    }

    return {
      ...baseStateForFreshLap,
      loanCategory: baseStateForFreshLap.loanCategory ?? 'fresh_lap',
      missingFields,
      marketValueClarificationCount:
        baseStateForFreshLap.marketValueClarificationCount + 1,
      currentStage: 'CLARIFY_MARKET_VALUE',
      qualificationStatus: 'in_progress',
      qualificationOutcome: {
        status: 'in_progress',
        outcomeCode: null,
        disqualificationReason: null,
        decidedAtStage: null,
        decidedAtIso: null,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // Sticky INCOMPLETE_MARKET_VALUE if already reached without a later valid valuation.
  if (
    baseStateForFreshLap.qualificationOutcome.outcomeCode ===
      'INCOMPLETE_MARKET_VALUE' &&
    baseStateForFreshLap.collectedAnswers.propertyMarketValue === null
  ) {
    return {
      ...baseStateForFreshLap,
      missingFields,
      currentStage: 'END_INCOMPLETE_MARKET_VALUE',
      qualificationStatus: 'incomplete',
      lastUpdatedAtIso: timestamp,
    };
  }

  // All 8 mandatory fields clearly answered, passing deterministic rules, AND identity confirmed.
  if (
    eligibility.status === 'qualified' &&
    missingFields.length === 0 &&
    baseStateForFreshLap.customer.identityStatus === 'confirmed'
  ) {
    const nextStage: ConversationStage =
      baseStateForFreshLap.currentStage === 'FINAL_QUALIFICATION_AND_CALLBACK' ||
      baseStateForFreshLap.currentStage === 'END_QUALIFIED'
        ? baseStateForFreshLap.currentStage
        : 'BACKEND_ELIGIBILITY_VALIDATION';

    return {
      ...baseStateForFreshLap,
      loanCategory: 'fresh_lap',
      missingFields: [],
      currentStage: nextStage,
      qualificationStatus: 'qualified',
      qualificationOutcome: {
        status: 'qualified',
        outcomeCode: 'QUALIFIED_CALLBACK',
        disqualificationReason: null,
        decidedAtStage:
          baseStateForFreshLap.qualificationOutcome.decidedAtStage ?? nextStage,
        decidedAtIso:
          baseStateForFreshLap.qualificationOutcome.decidedAtIso ?? timestamp,
      },
      lastUpdatedAtIso: timestamp,
    };
  }

  // Ongoing collection or negotiation (or awaiting identity confirmation / reverted after correction).
  const nextStage = deriveActiveCollectionStage(baseStateForFreshLap, eligibility);
  const resolvedLoanCategory: LoanCategory | null =
    baseStateForFreshLap.loanCategory ??
    (options.loanCategorySignal === 'fresh_lap' ||
    getAnsweredEligibilityFields(baseStateForFreshLap.collectedAnswers).length > 0
      ? 'fresh_lap'
      : null);

  return {
    ...baseStateForFreshLap,
    loanCategory: resolvedLoanCategory,
    missingFields,
    currentStage: nextStage,
    qualificationStatus: 'in_progress',
    qualificationOutcome: {
      status: 'in_progress',
      outcomeCode: null,
      disqualificationReason: null,
      decidedAtStage: null,
      decidedAtIso: null,
    },
    lastUpdatedAtIso: timestamp,
  };
}

/**
 * Explicitly transitions the conversation stage (e.g., `PRESENT_LAP_OFFER` ->
 * `ELIGIBILITY_COLLECTION_LOOP` or `END_DISQUALIFIED` after closing statement).
 */
export function setConversationStage(
  state: ConversationState,
  stage: ConversationStage,
  nowIso?: string,
): ConversationState {
  return {
    ...state,
    currentStage: stage,
    lastUpdatedAtIso: resolveTimestamp(nowIso),
  };
}

/**
 * Marks an active call as unexpectedly dropped or unanswered.
 */
export function markConversationDropped(
  state: ConversationState,
  nowIso?: string,
): ConversationState {
  const timestamp = resolveTimestamp(nowIso);
  return {
    ...state,
    currentStage: 'END_INCOMPLETE_DROPPED',
    qualificationStatus: 'incomplete',
    qualificationOutcome: {
      status: 'incomplete',
      outcomeCode: 'INCOMPLETE_DROPPED',
      disqualificationReason: null,
      decidedAtStage: state.currentStage,
      decidedAtIso: timestamp,
    },
    lastUpdatedAtIso: timestamp,
  };
}

/**
 * Attaches Senior Loan Expert callback metadata once qualification succeeds and
 * moves the state to `FINAL_QUALIFICATION_AND_CALLBACK` (or `END_QUALIFIED`).
 */
export function scheduleQualifiedCallback(
  state: ConversationState,
  callback: Partial<
    Pick<
      CallbackDetails,
      'preferredTimeText' | 'preferredDateTimeIso' | 'crmTaskId' | 'status'
    >
  > = {},
  nowIso?: string,
): ConversationState {
  const timestamp = resolveTimestamp(nowIso);
  const assessment = canProceedWithQualification(state);

  if (!assessment.canProceedToFinalQualification) {
    throw new Error(
      `Cannot schedule qualified callback: ${assessment.blockingReason ?? 'qualification incomplete'}`,
    );
  }

  const callbackDetails: CallbackDetails = {
    callbackType: 'senior_loan_expert',
    status: callback.status ?? 'scheduled',
    requestedByCustomer: false,
    preferredTimeText: callback.preferredTimeText ?? null,
    preferredDateTimeIso: callback.preferredDateTimeIso ?? null,
    triggerReason: 'qualified_lead',
    resumeFromField: null,
    requestedAtStage: 'FINAL_QUALIFICATION_AND_CALLBACK',
    crmTaskId: callback.crmTaskId ?? null,
  };

  return {
    ...state,
    currentStage: 'FINAL_QUALIFICATION_AND_CALLBACK',
    callbackDetails,
    qualificationStatus: 'qualified',
    qualificationOutcome: {
      status: 'qualified',
      outcomeCode: 'QUALIFIED_CALLBACK',
      disqualificationReason: null,
      decidedAtStage: 'FINAL_QUALIFICATION_AND_CALLBACK',
      decidedAtIso: state.qualificationOutcome.decidedAtIso ?? timestamp,
    },
    lastUpdatedAtIso: timestamp,
  };
}

// ---------------------------------------------------------------------------
// 8. Determining the Next Unanswered Question
// ---------------------------------------------------------------------------

/**
 * 8a. Returns the lowest-numbered unanswered (or unclear) eligibility field,
 * or `null` when all fields are clearly answered or the conversation has stopped.
 */
export function getNextUnansweredField(
  state: ConversationState,
): EligibilityFieldKey | null {
  const assessment = canProceedWithQualification(state);
  if (!assessment.canContinueCollection) {
    return null;
  }

  const missing = identifyMissingEligibilityFields(state.collectedAnswers);
  return missing[0] ?? null;
}

/**
 * 8b. Determines the next conversational action and unanswered question plan,
 * respecting condition priorities (negotiation > market value clarification >
 * lowest-numbered unanswered field) and preserving resumption after unrelated
 * customer questions or unclear answers.
 */
export function determineNextQuestion(
  state: ConversationState,
  context: {
    hasUnrelatedQuestion?: boolean;
    unclearFields?: EligibilityFieldKey[];
  } = {},
): NextQuestionPlan {
  const shouldResumeAfterUnrelatedQuestion =
    context.hasUnrelatedQuestion ?? false;
  const assessment = canProceedWithQualification(state);

  if (!assessment.canContinueCollection) {
    return {
      action: 'stop_conversation',
      questionId: null,
      field: null,
      remainingFieldsForQuestion: [],
      negotiation: null,
      shouldResumeAfterUnrelatedQuestion: false,
      reason: assessment.blockingReason ?? 'Conversation has reached a stop state.',
    };
  }

  // P6: Negotiate out-of-bounds loan amount / tenure or ambiguous range before continuing.
  if (assessment.eligibility.negotiations.length > 0) {
    const negotiation = assessment.eligibility.negotiations[0];
    const questionId = FIELD_TO_QUESTION_ID[negotiation.field];
    return {
      action: 'negotiate_boundary',
      questionId,
      field: negotiation.field,
      remainingFieldsForQuestion: [negotiation.field],
      negotiation,
      shouldResumeAfterUnrelatedQuestion,
      reason: negotiation.message,
    };
  }

  // Q6 clarification prompt when customer previously expressed uncertainty on market value.
  if (
    state.currentStage === 'CLARIFY_MARKET_VALUE' &&
    state.collectedAnswers.propertyMarketValue === null
  ) {
    return {
      action: 'clarify_market_value',
      questionId: 'Q6',
      field: 'propertyMarketValue',
      remainingFieldsForQuestion: ['propertyMarketValue'],
      negotiation: null,
      shouldResumeAfterUnrelatedQuestion,
      reason: 'Clarify approximate property market value estimate.',
    };
  }

  // Pre-checklist greeting / offer checks when no checklist fields are answered yet.
  const answeredCount = getAnsweredEligibilityFields(state.collectedAnswers).length;
  if (!assessment.identityConfirmed && answeredCount === 0) {
    return {
      action: 'verify_identity',
      questionId: null,
      field: null,
      remainingFieldsForQuestion: [],
      negotiation: null,
      shouldResumeAfterUnrelatedQuestion,
      reason: 'Confirm customer identity before presenting the LAP offer.',
    };
  }

  if (state.currentStage === 'PRESENT_LAP_OFFER' && answeredCount === 0) {
    return {
      action: 'present_offer',
      questionId: null,
      field: null,
      remainingFieldsForQuestion: [],
      negotiation: null,
      shouldResumeAfterUnrelatedQuestion,
      reason: 'Present the LAP offer and confirm consent to check eligibility.',
    };
  }

  // Check if all 8 mandatory fields are clearly answered and eligible.
  const missing = assessment.missingFields;
  if (missing.length === 0 && assessment.canProceedToFinalQualification) {
    return {
      action: 'complete_qualification',
      questionId: null,
      field: null,
      remainingFieldsForQuestion: [],
      negotiation: null,
      shouldResumeAfterUnrelatedQuestion: false,
      reason: 'All seven eligibility checklist items are answered and valid.',
    };
  }

  const nextField = missing[0] ?? null;
  if (nextField === null) {
    return {
      action: 'verify_identity',
      questionId: null,
      field: null,
      remainingFieldsForQuestion: [],
      negotiation: null,
      shouldResumeAfterUnrelatedQuestion,
      reason: 'Confirm customer identity to complete qualification.',
    };
  }

  const questionId = FIELD_TO_QUESTION_ID[nextField];
  const questionDef = CHECKLIST_QUESTIONS.find((q) => q.id === questionId);
  const missingSet = new Set(missing);
  const remainingFieldsForQuestion = questionDef
    ? questionDef.fields.filter((f) => missingSet.has(f))
    : [nextField];

  const wasTargetFieldUnclear =
    context.unclearFields?.includes(nextField) ?? false;

  return {
    action: wasTargetFieldUnclear ? 'clarify_field' : 'ask_field',
    questionId,
    field: nextField,
    remainingFieldsForQuestion,
    negotiation: null,
    shouldResumeAfterUnrelatedQuestion,
    reason: wasTargetFieldUnclear
      ? `Clarify unclear answer for ${questionId} (${nextField}).`
      : `Ask next unanswered question ${questionId} (${remainingFieldsForQuestion.join(', ')}).`,
  };
}
