import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyUtteranceUpdate,
  canProceedWithQualification,
  correctEligibilityAnswer,
  determineNextQuestion,
  getAnsweredEligibilityFields,
  getNextUnansweredField,
  getQuestionProgress,
  identifyMissingEligibilityFields,
  initializeConversationState,
  markConversationDropped,
  resolveLoanAmountNegotiation,
  resolveLoanTenureNegotiation,
  scheduleQualifiedCallback,
  updateCustomerInfo,
  updateEligibilityAnswers,
} from '../src/qualification/state-manager';
import {
  FIXED_NOW_ISO,
  makeLoanAmount,
  makeLoanTenure,
  makeMarketValue,
  UNVERIFIED_CUSTOMER,
  VERIFIED_CUSTOMER_EN,
  VERIFIED_CUSTOMER_HI,
} from './fixtures';

describe('Conversation State Manager', () => {
  it('initializes state cleanly with all 8 fields missing and handles customer info updates', () => {
    const initial = initializeConversationState({
      callId: 'CALL_TEST_001',
      customer: UNVERIFIED_CUSTOMER,
      nowIso: FIXED_NOW_ISO,
    });

    assert.equal(initial.callId, 'CALL_TEST_001');
    assert.equal(initial.currentStage, 'CALL_INITIATED');
    assert.equal(initial.qualificationStatus, 'in_progress');
    assert.equal(initial.qualificationOutcome.outcomeCode, null);
    assert.equal(initial.missingFields.length, 8);
    assert.equal(getAnsweredEligibilityFields(initial).length, 0);
    assert.equal(determineNextQuestion(initial).action, 'verify_identity');

    const confirmed = updateCustomerInfo(
      initial,
      { identityStatus: 'confirmed' },
      FIXED_NOW_ISO,
    );
    assert.equal(confirmed.customer.identityStatus, 'confirmed');
    assert.equal(confirmed.currentStage, 'PRESENT_LAP_OFFER');
    assert.equal(determineNextQuestion(confirmed).action, 'present_offer');
  });

  it('tracks missing fields, partial Q5 progress, and skips answered questions for multi-answer & out-of-order inputs', () => {
    let state = initializeConversationState({
      callId: 'CALL_TEST_002',
      customer: VERIFIED_CUSTOMER_EN,
      nowIso: FIXED_NOW_ISO,
    });

    // Out-of-order loan amount before Q1 is asked
    const prematureAmount = applyUtteranceUpdate(state, {
      utteranceText: 'I am looking for 50 lakh.',
      extractedAnswers: {
        loanAmount: makeLoanAmount(5_000_000),
      },
      nowIso: FIXED_NOW_ISO,
    });
    state = prematureAmount.state;
    assert.deepEqual(prematureAmount.appliedFields, ['loanAmount']);
    assert.equal(prematureAmount.nextQuestion.questionId, 'Q1');
    assert.equal(prematureAmount.nextQuestion.field, 'propertyType');

    // Multiple answers in one sentence (Q1 + Q2 + Q5a + Q7)
    const multiTurn = applyUtteranceUpdate(state, {
      utteranceText:
        'It is a commercial shop owned solely by me, I am self-employed, and I prefer 12 years.',
      extractedAnswers: {
        propertyType: 'commercial',
        ownershipStatus: 'sole',
        occupation: 'self_employed',
        loanTenure: makeLoanTenure(12),
      },
      nowIso: FIXED_NOW_ISO,
    });
    state = multiTurn.state;

    assert.deepEqual(multiTurn.appliedFields, [
      'propertyType',
      'ownershipStatus',
      'occupation',
      'loanTenure',
    ]);
    assert.deepEqual(identifyMissingEligibilityFields(state), [
      'documentAvailability',
      'incomeMode',
      'propertyMarketValue',
    ]);

    const progress = getQuestionProgress(state);
    assert.deepEqual(progress.answeredQuestions, ['Q1', 'Q2', 'Q4', 'Q7']);
    assert.deepEqual(progress.partiallyAnsweredQuestions, ['Q5']);
    assert.deepEqual(progress.unansweredQuestions, ['Q3', 'Q6']);
    assert.equal(progress.questionStatus.Q5, 'partial');

    // Skips Q2 and asks Q3 next
    assert.equal(multiTurn.nextQuestion.questionId, 'Q3');
    assert.equal(multiTurn.nextQuestion.field, 'documentAvailability');

    // Answer Q3 -> skips Q4 (already answered out of order) and asks only missing Q5b (incomeMode)
    const q3Turn = applyUtteranceUpdate(state, {
      utteranceText: 'Yes, I have the original registry.',
      extractedAnswers: { documentAvailability: 'available' },
      nowIso: FIXED_NOW_ISO,
    });
    state = q3Turn.state;
    assert.equal(q3Turn.nextQuestion.questionId, 'Q5');
    assert.equal(q3Turn.nextQuestion.field, 'incomeMode');
    assert.deepEqual(q3Turn.nextQuestion.remainingFieldsForQuestion, [
      'incomeMode',
    ]);
  });

  it('updates answers on customer corrections and reopens collection if a disqualification is corrected', () => {
    let state = initializeConversationState({
      callId: 'CALL_TEST_003',
      customer: VERIFIED_CUSTOMER_HI,
      nowIso: FIXED_NOW_ISO,
    });

    // Tentative agricultural property triggers disqualification
    state = applyUtteranceUpdate(state, {
      utteranceText: 'It is agricultural land.',
      extractedAnswers: { propertyType: 'agricultural' },
      nowIso: FIXED_NOW_ISO,
    }).state;
    assert.equal(state.qualificationStatus, 'disqualified');
    assert.equal(
      state.qualificationOutcome.outcomeCode,
      'DISQUALIFIED_PROPERTY_TYPE',
    );
    assert.equal(canProceedWithQualification(state).canContinueCollection, false);

    // Customer immediately corrects property type to residential
    const correction = correctEligibilityAnswer(
      state,
      'propertyType',
      'residential',
      { nowIso: FIXED_NOW_ISO },
    );
    state = correction.state;

    assert.equal(state.collectedAnswers.propertyType, 'residential');
    assert.equal(correction.correctedFields.length, 1);
    assert.equal(correction.correctedFields[0]?.previousValue, 'agricultural');
    assert.equal(correction.correctedFields[0]?.newValue, 'residential');
    assert.equal(state.qualificationStatus, 'in_progress');
    assert.equal(state.qualificationOutcome.outcomeCode, null);
    assert.equal(state.currentStage, 'ELIGIBILITY_COLLECTION_LOOP');
    assert.equal(canProceedWithQualification(state).canContinueCollection, true);
  });

  it('never marks unclear answers as answered and never overwrites valid answers with uncertain extractions', () => {
    let state = initializeConversationState({
      callId: 'CALL_TEST_004',
      customer: VERIFIED_CUSTOMER_HI,
      nowIso: FIXED_NOW_ISO,
    });

    state = applyUtteranceUpdate(state, {
      utteranceText: 'Residential house, 50 lakh.',
      extractedAnswers: {
        propertyType: 'residential',
        loanAmount: makeLoanAmount(5_000_000),
      },
      nowIso: FIXED_NOW_ISO,
    }).state;

    // Uncertain ASR extraction must not overwrite residential/50L and must not populate ownershipStatus
    const noisyTurn = applyUtteranceUpdate(state, {
      utteranceText: 'Agricultural... 25 lock... maybe sole or joint...',
      extractedAnswers: {
        propertyType: 'agricultural',
        ownershipStatus: 'other',
        loanAmount: makeLoanAmount(2_500_000),
      },
      fieldMeta: {
        propertyType: { clarity: 'uncertain', confidence: 0.35 },
        ownershipStatus: { clarity: 'uncertain', confidence: 0.45 },
        loanAmount: { clarity: 'uncertain', confidence: 0.4 },
      },
      isUnclearUtterance: true,
      nowIso: FIXED_NOW_ISO,
    });
    state = noisyTurn.state;

    assert.equal(noisyTurn.appliedFields.length, 0);
    assert.equal(noisyTurn.ignoredFields.length, 3);
    assert.equal(noisyTurn.wasUnclearUtterance, true);
    assert.equal(state.collectedAnswers.propertyType, 'residential');
    assert.equal(state.collectedAnswers.loanAmount?.requestedInr, 5_000_000);
    assert.equal(state.collectedAnswers.ownershipStatus, null);
    assert.equal(state.qualificationStatus, 'in_progress');
    assert.equal(noisyTurn.nextQuestion.action, 'clarify_field');
    assert.equal(noisyTurn.nextQuestion.questionId, 'Q2');

    // Ambiguous loan range when null stays unconfirmed (missing) and does not overwrite valid amount
    const rangeOverwrite = updateEligibilityAnswers(state, {
      loanAmount: makeLoanAmount(6_000_000, {
        isRangeAmbiguous: true,
        negotiationStatus: 'pending_customer_confirmation',
      }),
    });
    assert.equal(
      rangeOverwrite.state.collectedAnswers.loanAmount?.requestedInr,
      5_000_000,
    );
    assert.equal(
      rangeOverwrite.ignoredFields[0]?.reason,
      'uncertain_would_overwrite_valid',
    );
  });

  it('preserves pending question across unrelated questions and handles ₹75L / tenure negotiations', () => {
    let state = initializeConversationState({
      callId: 'CALL_TEST_005',
      customer: VERIFIED_CUSTOMER_EN,
      nowIso: FIXED_NOW_ISO,
    });

    // Request > ₹75 lakh and tenure > 15 years along with other valid fields
    const initialTurn = applyUtteranceUpdate(state, {
      utteranceText:
        'Residential flat, sole owner, originals available, salaried via bank, worth 2 crore, need 1.25 crore for 20 years.',
      extractedAnswers: {
        propertyType: 'residential',
        ownershipStatus: 'sole',
        documentAvailability: 'available',
        occupation: 'salaried',
        incomeMode: 'bank_account',
        propertyMarketValue: makeMarketValue(20_000_000),
        loanAmount: makeLoanAmount(12_500_000, {
          negotiationStatus: 'pending_customer_confirmation',
        }),
        loanTenure: makeLoanTenure(20, {
          negotiationStatus: 'pending_customer_confirmation',
        }),
      },
      nowIso: FIXED_NOW_ISO,
    });
    state = initialTurn.state;
    assert.equal(initialTurn.nextQuestion.action, 'negotiate_boundary');
    assert.equal(initialTurn.nextQuestion.field, 'loanAmount');
    assert.equal(
      canProceedWithQualification(state).canProceedToFinalQualification,
      false,
    );

    // Unrelated interest-rate question mid-negotiation preserves state and flags resumption
    const rateQuestionTurn = applyUtteranceUpdate(state, {
      utteranceText: 'What interest rate do you charge?',
      isUnrelatedQuestion: true,
      nowIso: FIXED_NOW_ISO,
    });
    state = rateQuestionTurn.state;
    assert.equal(rateQuestionTurn.hasUnrelatedQuestion, true);
    assert.equal(rateQuestionTurn.nextQuestion.action, 'negotiate_boundary');
    assert.equal(
      rateQuestionTurn.nextQuestion.shouldResumeAfterUnrelatedQuestion,
      true,
    );

    // Accept ₹75L cap -> moves to tenure negotiation
    state = resolveLoanAmountNegotiation(state, {
      accepted: true,
      agreedInr: 7_500_000,
      nowIso: FIXED_NOW_ISO,
    });
    assert.equal(determineNextQuestion(state).action, 'negotiate_boundary');
    assert.equal(determineNextQuestion(state).field, 'loanTenure');

    // Accept 15-year tenure -> ready for final qualification & callback
    state = resolveLoanTenureNegotiation(state, {
      accepted: true,
      agreedYears: 15,
      nowIso: FIXED_NOW_ISO,
    });
    assert.equal(
      canProceedWithQualification(state).canProceedToFinalQualification,
      true,
    );
    assert.equal(state.qualificationStatus, 'qualified');
    assert.equal(state.qualificationOutcome.outcomeCode, 'QUALIFIED_CALLBACK');

    state = scheduleQualifiedCallback(
      state,
      { crmTaskId: 'CRM_TEST_77' },
      FIXED_NOW_ISO,
    );
    assert.equal(state.currentStage, 'FINAL_QUALIFICATION_AND_CALLBACK');
    assert.equal(state.callbackDetails?.callbackType, 'senior_loan_expert');
  });

  it('enforces priority hierarchy: P1 DND/wrong person > P2 loan transfer > P3 callback > P5 disqualification', () => {
    let state = initializeConversationState({
      callId: 'CALL_TEST_006',
      customer: VERIFIED_CUSTOMER_EN,
      nowIso: FIXED_NOW_ISO,
    });

    // Agricultural property + existing loan EMI reduction in same turn -> P2 ROUTE_LOAN_TRANSFER wins over P5
    const transferTurn = applyUtteranceUpdate(state, {
      utteranceText:
        'I have an existing loan on my agricultural property and want to reduce my EMI.',
      extractedAnswers: { propertyType: 'agricultural' },
      signals: {
        existingPropertyLoanMentioned: true,
        emiReductionRequested: true,
      },
      nowIso: FIXED_NOW_ISO,
    });
    state = transferTurn.state;

    assert.equal(state.qualificationStatus, 'loan_transfer_routing');
    assert.equal(state.qualificationOutcome.outcomeCode, 'ROUTE_LOAN_TRANSFER');
    assert.equal(state.currentStage, 'LOAN_TRANSFER_ROUTING');
    assert.equal(
      state.callbackDetails?.callbackType,
      'loan_transfer_specialist',
    );
    assert.equal(getNextUnansweredField(state), null);

    // P1 DND opt-out overrides P2 loan transfer
    const dndTurn = applyUtteranceUpdate(state, {
      utteranceText: 'Do not call me again.',
      signals: { dndOptOutRequested: true },
      nowIso: FIXED_NOW_ISO,
    });
    assert.equal(dndTurn.state.qualificationOutcome.outcomeCode, 'OPT_OUT_DND');
    assert.equal(dndTurn.state.currentStage, 'END_OPT_OUT_DND');

    // P3 busy callback preserves resumeFromField
    let cbState = initializeConversationState({
      callId: 'CALL_TEST_007',
      customer: VERIFIED_CUSTOMER_EN,
      nowIso: FIXED_NOW_ISO,
    });
    cbState = applyUtteranceUpdate(cbState, {
      utteranceText: 'Residential flat, call me back after 6 PM.',
      extractedAnswers: { propertyType: 'residential' },
      signals: {
        callbackRequested: true,
        preferredCallbackTimeText: 'after 6 PM',
      },
      nowIso: FIXED_NOW_ISO,
    }).state;
    assert.equal(
      cbState.qualificationOutcome.outcomeCode,
      'INCOMPLETE_CALLBACK_REQUESTED',
    );
    assert.equal(cbState.callbackDetails?.resumeFromField, 'ownershipStatus');

    // Market value refusal clarifies once then closes as INCOMPLETE_MARKET_VALUE
    let mvState = initializeConversationState({
      callId: 'CALL_TEST_008',
      customer: VERIFIED_CUSTOMER_HI,
      nowIso: FIXED_NOW_ISO,
    });
    mvState = applyUtteranceUpdate(mvState, {
      utteranceText: 'I have no idea about the market value.',
      signals: { marketValueRefusedOrUnknown: true },
      nowIso: FIXED_NOW_ISO,
    }).state;
    assert.equal(mvState.currentStage, 'CLARIFY_MARKET_VALUE');
    assert.equal(mvState.qualificationOutcome.outcomeCode, null);

    mvState = applyUtteranceUpdate(mvState, {
      utteranceText: 'Still cannot give a number.',
      signals: { marketValueRefusedOrUnknown: true },
      nowIso: FIXED_NOW_ISO,
    }).state;
    assert.equal(mvState.currentStage, 'END_INCOMPLETE_MARKET_VALUE');
    assert.equal(
      mvState.qualificationOutcome.outcomeCode,
      'INCOMPLETE_MARKET_VALUE',
    );

    // Unexpected call drop
    const dropped = markConversationDropped(
      initializeConversationState({
        callId: 'CALL_TEST_009',
        customer: UNVERIFIED_CUSTOMER,
        nowIso: FIXED_NOW_ISO,
      }),
      FIXED_NOW_ISO,
    );
    assert.equal(dropped.qualificationOutcome.outcomeCode, 'INCOMPLETE_DROPPED');
    assert.equal(dropped.currentStage, 'END_INCOMPLETE_DROPPED');
  });

  it('prevents premature qualification before identity confirmation and clears auto-transfer on Q3 correction', () => {
    // 1. All 8 fields supplied while identityStatus is still 'unverified' must stay 'in_progress'
    let unverifiedState = initializeConversationState({
      callId: 'CALL_TEST_010',
      customer: UNVERIFIED_CUSTOMER,
      initialAnswers: {
        propertyType: 'residential',
        ownershipStatus: 'sole',
        documentAvailability: 'available',
        loanAmount: makeLoanAmount(5_000_000),
        occupation: 'salaried',
        incomeMode: 'bank_account',
        propertyMarketValue: makeMarketValue(10_000_000),
        loanTenure: makeLoanTenure(10),
      },
      nowIso: FIXED_NOW_ISO,
    });

    assert.equal(unverifiedState.qualificationStatus, 'in_progress');
    assert.equal(unverifiedState.qualificationOutcome.outcomeCode, null);
    assert.equal(
      canProceedWithQualification(unverifiedState).canProceedToFinalQualification,
      false,
    );
    assert.equal(determineNextQuestion(unverifiedState).action, 'verify_identity');

    // Confirming identity immediately transitions to qualified
    unverifiedState = updateCustomerInfo(
      unverifiedState,
      { identityStatus: 'confirmed' },
      FIXED_NOW_ISO,
    );
    assert.equal(unverifiedState.qualificationStatus, 'qualified');
    assert.equal(
      unverifiedState.qualificationOutcome.outcomeCode,
      'QUALIFIED_CALLBACK',
    );
    assert.equal(
      canProceedWithQualification(unverifiedState).canProceedToFinalQualification,
      true,
    );

    // 2. Q3 answered as held_by_existing_lender then corrected to available reverts transfer routing
    let docState = initializeConversationState({
      callId: 'CALL_TEST_011',
      customer: VERIFIED_CUSTOMER_EN,
      nowIso: FIXED_NOW_ISO,
    });
    docState = applyUtteranceUpdate(docState, {
      utteranceText: 'Documents are with a bank.',
      extractedAnswers: { documentAvailability: 'held_by_existing_lender' },
      nowIso: FIXED_NOW_ISO,
    }).state;
    assert.equal(docState.qualificationOutcome.outcomeCode, 'ROUTE_LOAN_TRANSFER');

    docState = correctEligibilityAnswer(
      docState,
      'documentAvailability',
      'available',
      { nowIso: FIXED_NOW_ISO },
    ).state;
    assert.equal(docState.qualificationStatus, 'in_progress');
    assert.equal(docState.qualificationOutcome.outcomeCode, null);
    assert.equal(docState.loanTransferContext, null);
    assert.equal(docState.loanCategory, 'fresh_lap');
    assert.equal(docState.callbackDetails, null);
  });
});
