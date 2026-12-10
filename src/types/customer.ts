/**
 * Core customer, eligibility, callback, and conversation state types for the
 * Aangan Capital Voice Agent.
 *
 * Design notes:
 * - Pure TypeScript definitions with zero runtime dependencies and no business
 *   validation logic (rule evaluation belongs in a dedicated rule engine).
 * - Strict string literal unions are used across all bounded domain concepts
 *   to prevent invalid states at compile time.
 * - Unanswered fields are explicitly typed with `| null` (rather than
 *   `undefined`) so missing vs. answered checklist slots are unambiguous when
 *   serializing JSON payloads across Retell tools, webhooks, and PostgreSQL.
 */

// ---------------------------------------------------------------------------
// Customer Information
// ---------------------------------------------------------------------------

/**
 * Supported customer language preferences for outbound Retell calls.
 */
export type PreferredLanguage =
  | 'en'
  | 'hi'
  | 'hinglish'
  | 'mr'
  | 'gu'
  | 'ta'
  | 'te'
  | 'kn'
  | 'ml'
  | 'bn'
  | 'pa'
  | 'other';

/**
 * Tracks whether the agent has verified it is speaking with the target
 * existing Aangan Capital customer before disclosing offer details.
 */
export type IdentityVerificationStatus =
  | 'unverified'
  | 'confirmed'
  | 'wrong_person'
  | 'third_party_unavailable';

/**
 * Existing Aangan Capital customer context injected via Retell dynamic
 * variables when dispatching an outbound call.
 */
export interface CustomerInfo {
  customerId: string;
  fullName: string;
  phoneNumber: string;
  preferredLanguage: PreferredLanguage;
  campaignId: string | null;
  identityStatus: IdentityVerificationStatus;
  /** True once the customer explicitly requests DND / no further calls. */
  dndOptOut: boolean;
}

// ---------------------------------------------------------------------------
// Seven Eligibility Checklist Field Types (Q1 - Q7)
// ---------------------------------------------------------------------------

/**
 * Q1: Type of property offered as collateral for Loan Against Property (LAP).
 */
export type PropertyType =
  | 'residential'
  | 'commercial'
  | 'industrial'
  | 'agricultural'
  | 'other';

/**
 * Q2: Legal ownership structure of the property.
 */
export type OwnershipStatus = 'sole' | 'joint' | 'other';

/**
 * Q3: Availability of original property title documents.
 * Distinguishes `held_by_existing_lender` (which routes to a Loan Transfer
 * Specialist) from `unavailable` (missing/lost originals).
 */
export type DocumentAvailability =
  | 'available'
  | 'held_by_existing_lender'
  | 'unavailable';

/**
 * Tracks inline negotiation state for boundary-constrained numeric fields
 * (loan amount cap and loan tenure range) prior to deterministic evaluation.
 */
export type BoundaryNegotiationStatus =
  | 'not_needed'
  | 'pending_customer_confirmation'
  | 'adjusted_by_customer'
  | 'declined_adjustment';

/**
 * Q4: Customer's requested loan amount normalized to INR.
 * Retains both the initial request and any negotiated/adjusted amount for
 * deterministic auditability.
 */
export interface LoanAmount {
  /** Normalized INR amount initially requested by the customer (e.g. 50 lakh = 5_000_000). */
  requestedInr: number;
  /** Revised INR amount if adjusted during negotiation; null if not negotiated. */
  agreedInr: number | null;
  currency: 'INR';
  /** True when the customer stated an ambiguous range (e.g. "40 to 50 lakh") requiring confirmation. */
  isRangeAmbiguous: boolean;
  negotiationStatus: BoundaryNegotiationStatus;
}

/**
 * Q5a: Customer's primary occupation / employment category.
 */
export type Occupation = 'salaried' | 'self_employed' | 'other';

/**
 * Q5b: How the customer receives their primary income.
 */
export type IncomeMode = 'bank_account' | 'cash' | 'other';

/**
 * Q6: Customer-stated current market value of the property in INR.
 */
export interface PropertyMarketValue {
  estimatedValueInr: number;
  currency: 'INR';
  /** Market values gathered over voice are typically approximate estimates. */
  isApproximate: boolean;
}

/**
 * Q7: Preferred loan repayment tenure in years.
 * Retains both the initial preference and any negotiated tenure.
 */
export interface LoanTenure {
  requestedYears: number;
  /** Revised tenure in years if adjusted during negotiation; null if not negotiated. */
  agreedYears: number | null;
  negotiationStatus: BoundaryNegotiationStatus;
}

// ---------------------------------------------------------------------------
// Loan Category & Existing Loan Context
// ---------------------------------------------------------------------------

/**
 * Distinguishes standard new LAP qualification from balance-transfer /
 * EMI-reduction routing. Null until the customer's path is established.
 */
export type LoanCategory = 'fresh_lap' | 'loan_transfer';

/**
 * Reason the conversation was classified as a loan transfer inquiry.
 */
export type LoanTransferTrigger =
  | 'existing_property_loan'
  | 'emi_reduction_request'
  | 'balance_transfer_request'
  | 'documents_with_existing_lender';

/**
 * Captures context when a customer mentions an existing property loan or
 * requests EMI reduction at any point in the call.
 */
export interface LoanTransferContext {
  trigger: LoanTransferTrigger;
  existingLenderName: string | null;
  detectedAtStage: ConversationStage;
  detectedAtTurn: number;
}

// ---------------------------------------------------------------------------
// Qualification Status & Deterministic Outcome Taxonomy
// ---------------------------------------------------------------------------

/**
 * High-level qualification state aligned with campaign disposition categories.
 */
export type QualificationStatus =
  | 'in_progress'
  | 'qualified'
  | 'loan_transfer_routing'
  | 'disqualified'
  | 'incomplete';

/**
 * Exact disqualification codes defined in the eligibility rules.
 */
export type DisqualificationCode =
  | 'DISQUALIFIED_PROPERTY_TYPE'
  | 'DISQUALIFIED_OWNERSHIP'
  | 'DISQUALIFIED_NO_ORIGINAL_DOCS'
  | 'DISQUALIFIED_LOAN_AMOUNT'
  | 'DISQUALIFIED_EMPLOYMENT_OR_INCOME'
  | 'DISQUALIFIED_TENURE';

/**
 * Non-disqualified incomplete, opt-out, or early-exit outcomes.
 */
export type IncompleteOutcomeCode =
  | 'INCOMPLETE_CALLBACK_REQUESTED'
  | 'INCOMPLETE_MARKET_VALUE'
  | 'INCOMPLETE_DROPPED'
  | 'NOT_INTERESTED'
  | 'WRONG_NUMBER'
  | 'OPT_OUT_DND';

/**
 * Exhaustive terminal outcome codes emitted at the end of a call.
 */
export type ConversationOutcomeCode =
  | 'QUALIFIED_CALLBACK'
  | 'ROUTE_LOAN_TRANSFER'
  | DisqualificationCode
  | IncompleteOutcomeCode;

/**
 * Structured qualification result carried on the conversation state.
 * `outcomeCode` remains `null` while `status` is `'in_progress'`.
 */
export interface QualificationOutcome {
  status: QualificationStatus;
  outcomeCode: ConversationOutcomeCode | null;
  disqualificationReason: DisqualificationCode | null;
  decidedAtStage: ConversationStage | null;
  decidedAtIso: string | null;
}

// ---------------------------------------------------------------------------
// Callback & Specialist Handoff Details
// ---------------------------------------------------------------------------

/**
 * Distinguishes qualified Senior Loan Expert callbacks, Loan Transfer Specialist
 * handoffs, and customer-requested later follow-up calls.
 */
export type CallbackType =
  | 'senior_loan_expert'
  | 'loan_transfer_specialist'
  | 'customer_followup';

export type CallbackStatus =
  | 'requested'
  | 'scheduled'
  | 'warm_transferred'
  | 'completed'
  | 'cancelled';

export type CallbackTriggerReason =
  | 'qualified_lead'
  | 'customer_busy'
  | 'customer_requested_later_time'
  | 'existing_loan_transfer'
  | 'emi_reduction_request';

/**
 * Structured callback/handoff details for CRM scheduling and campaign retries.
 */
export interface CallbackDetails {
  callbackType: CallbackType;
  status: CallbackStatus;
  /** True when initiated due to an explicit customer request (e.g. busy/call later). */
  requestedByCustomer: boolean;
  /** Verbatim or normalized time preference stated by the customer (e.g. "after 6 PM"). */
  preferredTimeText: string | null;
  /** Resolved ISO-8601 callback timestamp when a concrete slot is known. */
  preferredDateTimeIso: string | null;
  triggerReason: CallbackTriggerReason;
  /** Next unanswered field to resume from on a follow-up call; null if not applicable. */
  resumeFromField: EligibilityFieldKey | null;
  requestedAtStage: ConversationStage;
  /** Downstream CRM or specialist queue ticket reference once created. */
  crmTaskId: string | null;
}

// ---------------------------------------------------------------------------
// Conversation Stage & Multi-Answer Utterance Extraction
// ---------------------------------------------------------------------------

/**
 * Canonical conversation stages matching the state machine specification.
 */
export type ConversationStage =
  | 'CALL_INITIATED'
  | 'GREETING_AND_IDENTITY_VERIFICATION'
  | 'PRESENT_LAP_OFFER'
  | 'ELIGIBILITY_COLLECTION_LOOP'
  | 'NEGOTIATE_LOAN_AMOUNT'
  | 'NEGOTIATE_TENURE'
  | 'CLARIFY_MARKET_VALUE'
  | 'HANDLE_CALLBACK_REQUEST'
  | 'LOAN_TRANSFER_ROUTING'
  | 'BACKEND_ELIGIBILITY_VALIDATION'
  | 'FINAL_QUALIFICATION_AND_CALLBACK'
  | 'IMMEDIATE_DISQUALIFICATION'
  | 'END_QUALIFIED'
  | 'END_LOAN_TRANSFER'
  | 'END_DISQUALIFIED'
  | 'END_CALLBACK_REQUESTED'
  | 'END_INCOMPLETE_MARKET_VALUE'
  | 'END_INCOMPLETE_DROPPED'
  | 'END_NOT_INTERESTED'
  | 'END_WRONG_NUMBER'
  | 'END_OPT_OUT_DND';

/**
 * Canonical field keys representing the 7 eligibility checklist items (with Q5
 * split into `occupation` and `incomeMode` so partial answers can be tracked).
 */
export type EligibilityFieldKey =
  | 'propertyType'
  | 'ownershipStatus'
  | 'documentAvailability'
  | 'loanAmount'
  | 'occupation'
  | 'incomeMode'
  | 'propertyMarketValue'
  | 'loanTenure';

/**
 * Complete set of eligibility answers collected during a call.
 * Every unanswered field is explicitly represented as `null`.
 */
export interface CollectedEligibilityAnswers {
  propertyType: PropertyType | null;
  ownershipStatus: OwnershipStatus | null;
  documentAvailability: DocumentAvailability | null;
  loanAmount: LoanAmount | null;
  occupation: Occupation | null;
  incomeMode: IncomeMode | null;
  propertyMarketValue: PropertyMarketValue | null;
  loanTenure: LoanTenure | null;
}

/**
 * Partial update produced from a single customer utterance. Using `Partial`
 * enables non-linear, multi-slot extraction when a customer provides several
 * answers out of order in one sentence.
 */
export type EligibilityAnswersPatch = Partial<CollectedEligibilityAnswers>;

/**
 * Global interrupt and conversational intent signals that can appear alongside
 * or override checklist answers in the same customer utterance.
 */
export interface UtteranceSignals {
  dndOptOutRequested: boolean;
  wrongPersonConfirmed: boolean;
  existingPropertyLoanMentioned: boolean;
  emiReductionRequested: boolean;
  callbackRequested: boolean;
  preferredCallbackTimeText: string | null;
  offerDeclined: boolean;
  marketValueRefusedOrUnknown: boolean;
}

/**
 * Structured extraction output for a single customer turn, supporting
 * simultaneous multi-field population and global interrupt detection.
 */
export interface UtteranceExtraction {
  turnIndex: number;
  utteranceText: string;
  /** All eligibility fields extracted from this single utterance (0 to 8 fields). */
  extractedAnswers: EligibilityAnswersPatch;
  /** Explicit list of field keys populated in this turn for auditability. */
  extractedFields: EligibilityFieldKey[];
  signals: UtteranceSignals;
  loanCategorySignal: LoanCategory | null;
  capturedAtIso: string;
}

// ---------------------------------------------------------------------------
// Conversation State
// ---------------------------------------------------------------------------

/**
 * Full structured conversation state maintained across turns for a single
 * outbound voice call.
 */
export interface ConversationState {
  callId: string;
  customer: CustomerInfo;
  currentStage: ConversationStage;
  loanCategory: LoanCategory | null;
  /** Previously collected checklist answers; unanswered fields remain `null`. */
  collectedAnswers: CollectedEligibilityAnswers;
  /** Ordered list of checklist fields that have not yet been answered. */
  missingFields: EligibilityFieldKey[];
  qualificationStatus: QualificationStatus;
  qualificationOutcome: QualificationOutcome;
  /** Explicit flag indicating whether the customer requested a callback. */
  hasRequestedCallback: boolean;
  /** Scheduled or requested callback metadata; `null` when none exists. */
  callbackDetails: CallbackDetails | null;
  /** Context populated if a loan transfer / EMI reduction trigger occurred. */
  loanTransferContext: LoanTransferContext | null;
  /** Number of market value clarification prompts already issued. */
  marketValueClarificationCount: number;
  /** Turn-by-turn history of multi-answer utterance extractions. */
  utteranceHistory: UtteranceExtraction[];
  turnCount: number;
  startedAtIso: string;
  lastUpdatedAtIso: string;
}
