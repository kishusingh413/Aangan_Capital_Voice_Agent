# Conversation QA Scenarios — Aangan Capital Voice Agent

This test suite defines end-to-end functional and edge-case QA scenarios for the **Aangan Capital Loan Against Property (LAP) Voice Agent**, aligned strictly with [eligibility-rules.md](../docs/eligibility-rules.md), [conversation-flow.md](../docs/conversation-flow.md), [edge-case-handling.md](../prompts/edge-case-handling.md), and [state-manager.ts](../src/qualification/state-manager.ts).

## Scenario Coverage Matrix

| # | Scenario | Priority / Rule | Expected Outcome / Status |
| :--- | :--- | :--- | :--- |
| 1 | Customer answers multiple questions together | P7 / P8 | `in_progress` (skip answered slots) |
| 2 | Customer gives answers out of order | P7 / P8 | `in_progress` (store premature slots) |
| 3 | Customer changes property type | Correction | `in_progress` (audit logged) |
| 4 | Customer gives contradictory information | Clarity Gate | `in_progress` (clarify, don't reject) |
| 5 | Customer is unsure about property value | `Q6` Clarification | `in_progress` → `INCOMPLETE_MARKET_VALUE` |
| 6 | Customer requests more than ₹75 lakh | P6 Negotiation | `in_progress` (`NEGOTIATE_LOAN_AMOUNT`) |
| 7 | Customer mentions an existing loan | P2 (or clarify) | `ROUTE_LOAN_TRANSFER` (or clarify if non-property) |
| 8 | Customer wants to reduce EMI | P2 Global | `ROUTE_LOAN_TRANSFER` |
| 9 | Customer asks about interest rates | Off-topic Inquiry | `in_progress` (deflect & resume) |
| 10 | Customer refuses to provide information | P4 / `Q6` Policy | `NOT_INTERESTED` or `INCOMPLETE_MARKET_VALUE` |
| 11 | Customer interrupts the agent | Barge-in + P7 | `in_progress` (yield & extract) |
| 12 | Customer asks unrelated questions | Off-topic Inquiry | `in_progress` (answer briefly & resume) |
| 13 | Speech-to-text produces incorrect words | ASR Uncertainty | `in_progress` (preserve valid state, clarify) |
| 14 | Customer switches between Hindi and English | `language_to_speak` | `in_progress` (consistent language) |
| 15 | Customer is busy and requests a callback | P3 Global | `INCOMPLETE_CALLBACK_REQUESTED` |
| 16 | Customer is not the intended person | P1 Global | `WRONG_NUMBER` |
| 17 | Customer says they do not have original docs | `Q3` Disambiguation | Clarify → `ROUTE_LOAN_TRANSFER` or `DISQUALIFIED_NO_ORIGINAL_DOCS` |
| 18 | Customer provides cash and bank income together | `Q5b` Clarification | Clarify primary bank-credited income before deciding |

---

## Scenario 1: Customer Answers Multiple Questions Together
- **Context**: `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`, `identityStatus = "confirmed"`, `missingFields = all 8`. Agent asked `Q1` (property type).
- **Customer utterance**: `"It's a commercial shop that I own jointly with my brother, and I already have the original registry at home."`
- **Expected interpretation**:
  - `extractedAnswers`: `{ propertyType: "commercial", ownershipStatus: "joint", documentAvailability: "available" }`
  - `fieldMeta`: `{ propertyType: { clarity: "clear" }, ownershipStatus: { clarity: "clear" }, documentAvailability: { clarity: "clear" } }`
  - `signals`: all `false`.
- **Expected state update**:
  - `collectedAnswers.propertyType = "commercial"`, `ownershipStatus = "joint"`, `documentAvailability = "available"`.
  - `missingFields = ["loanAmount", "occupation", "incomeMode", "propertyMarketValue", "loanTenure"]`.
  - `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
- **Expected agent response or action**:
  - `determineNextQuestion` returns `{ action: "ask_field", questionId: "Q4", field: "loanAmount" }`.
  - Agent briefly acknowledges the commercial joint shop and original papers, skips `Q2` and `Q3`, and asks `Q4`: *"How much Loan Against Property are you looking for?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null` (collection continues).

---

## Scenario 2: Customer Gives Answers Out of Order
- **Context**: `currentStage = "PRESENT_LAP_OFFER"`, `identityStatus = "confirmed"`, `missingFields = all 8`. Agent asked if the customer wants to check eligibility.
- **Customer utterance**: `"Sure, I need 45 lakh for 10 years. My property is worth about 95 lakh."`
- **Expected interpretation**:
  - `extractedAnswers`:
    - `loanAmount`: `{ requestedInr: 4500000, agreedInr: null, currency: "INR", isRangeAmbiguous: false, negotiationStatus: "not_needed" }`
    - `loanTenure`: `{ requestedYears: 10, agreedYears: null, negotiationStatus: "not_needed" }`
    - `propertyMarketValue`: `{ estimatedValueInr: 9500000, currency: "INR", isApproximate: true }`
  - All marked `clarity: "clear"`.
- **Expected state update**:
  - `collectedAnswers` stores `loanAmount`, `propertyMarketValue`, and `loanTenure`.
  - `missingFields = ["propertyType", "ownershipStatus", "documentAvailability", "occupation", "incomeMode"]`.
  - `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
- **Expected agent response or action**:
  - `determineNextQuestion` returns `{ action: "ask_field", questionId: "Q1", field: "propertyType" }`.
  - Agent acknowledges ₹45 lakh / 10 years / ₹95 lakh estimate and asks `Q1` (property type). Later turns automatically skip `Q4`, `Q6`, and `Q7`.
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 3: Customer Changes Property Type
- **Context**: Prior turn recorded `propertyType = "residential"`, `ownershipStatus = "sole"`. Agent is currently asking `Q3` (original documents).
- **Customer utterance**: `"Wait, sorry—it's actually a commercial office, not a residential flat. And yes, I have the original papers."`
- **Expected interpretation**:
  - `extractedAnswers`: `{ propertyType: "commercial", documentAvailability: "available" }`
  - `fieldMeta`: `{ propertyType: { clarity: "clear", isCorrection: true }, documentAvailability: { clarity: "clear" } }`.
- **Expected state update**:
  - `collectedAnswers.propertyType` updates from `"residential"` to `"commercial"`.
  - `correctedFields` logs `{ field: "propertyType", previousValue: "residential", newValue: "commercial", turnIndex }`.
  - `collectedAnswers.documentAvailability = "available"`.
  - `missingFields = ["loanAmount", "occupation", "incomeMode", "propertyMarketValue", "loanTenure"]`.
- **Expected agent response or action**:
  - `determineNextQuestion` returns `{ action: "ask_field", questionId: "Q4", field: "loanAmount" }`.
  - Agent confirms updating property type to commercial, notes original papers, and asks `Q4`.
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`. *(Note: If the customer had earlier misspoken `"agricultural"` and corrected it to `"commercial"` before call termination, `syncConversationOutcome` clears the tentative disqualification and resumes `ELIGIBILITY_COLLECTION_LOOP`.)*

---

## Scenario 4: Customer Gives Contradictory Information
- **Context**: `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`, `propertyType = "residential"`. Agent asked `Q2` (ownership).
- **Customer utterance**: `"I'm the sole owner, well actually it's in both my name and my brother's name."`
- **Expected interpretation**:
  - Contradictory ownership signals (`"sole"` vs `"joint"` in the same utterance).
  - `extractedAnswers`: `{}` (or `ownershipStatus` tagged `clarity: "uncertain"`, `confidence: 0.45`).
- **Expected state update**:
  - `collectedAnswers.ownershipStatus` remains `null` (not marked answered until clarified).
  - `missingFields` still begins with `"ownershipStatus"`.
  - `ignoredFields` logs `{ field: "ownershipStatus", reason: "uncertain_clarity", preservedExistingValidAnswer: false }`.
- **Expected agent response or action**:
  - `determineNextQuestion` returns `{ action: "clarify_field", questionId: "Q2", field: "ownershipStatus" }`.
  - Agent clarifies politely without rejecting: *"Just to make sure I note it accurately—is the property legally in your single name only, or jointly in both your and your brother's names?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 5: Customer Is Unsure About Property Value
- **Context**: `Q1`–`Q5` and `Q7` are clearly answered and passing. Agent asks `Q6` (estimated market value). `marketValueClarificationCount = 0`.
- **Turn A — Customer utterance**: `"I honestly have no idea what the current market value is."`
  - **Expected interpretation**: `extractedAnswers = {}`, `signals.marketValueRefusedOrUnknown = true`.
  - **Expected state update**: `propertyMarketValue` stays `null`, `marketValueClarificationCount` increments to `1`, `currentStage = "CLARIFY_MARKET_VALUE"`.
  - **Expected agent response or action**: `determineNextQuestion` returns `{ action: "clarify_market_value", questionId: "Q6", field: "propertyMarketValue" }`. Agent prompts **once**: *"No problem—even a rough ballpark estimate helps our team review your request. Do you have an approximate figure in mind?"*
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.
- **Turn B (Follow-up) — Customer utterance**: `"No, I really can't guess any number right now."`
  - **Expected interpretation**: `extractedAnswers = {}`, `signals.marketValueRefusedOrUnknown = true`.
  - **Expected state update**: `marketValueClarificationCount` increments to `2`, `currentStage = "END_INCOMPLETE_MARKET_VALUE"`.
  - **Expected agent response or action**: `determineNextQuestion` returns `action: "stop_conversation"`. Agent never fabricates a value and closes politely explaining a valuation estimate is needed to complete the check.
  - **Expected qualification outcome**: `qualificationStatus = "incomplete"`, `outcomeCode = "INCOMPLETE_MARKET_VALUE"`.

---

## Scenario 6: Customer Requests More Than ₹75 Lakh
- **Context**: `Q1`–`Q3` answered and valid. Agent asks `Q4` (loan amount).
- **Turn A — Customer utterance**: `"I'm looking for 1 crore."`
  - **Expected interpretation**: `loanAmount = { requestedInr: 10000000, agreedInr: null, currency: "INR", isRangeAmbiguous: false, negotiationStatus: "pending_customer_confirmation" }` (`clarity: "clear"`).
  - **Expected state update**: `collectedAnswers.loanAmount` stored; `evaluateEligibility` returns `status: "negotiation_required"` (`LOAN_AMOUNT_EXCEEDS_CAP_NEGOTIABLE`); `currentStage = "NEGOTIATE_LOAN_AMOUNT"`.
  - **Expected agent response or action**: `determineNextQuestion` returns `{ action: "negotiate_boundary", questionId: "Q4", field: "loanAmount" }`. Agent explains the ₹75 lakh maximum cap and asks if they'd like to proceed with ₹75 lakh or less.
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null` (do **not** prematurely disqualify).
- **Turn B (Branch 1 — Accepts)**: `"Okay, ₹75 lakh works."` → `agreedInr = 7500000`, `negotiationStatus = "adjusted_by_customer"`, `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`, asks `Q5`, `qualificationStatus = "in_progress"`.
- **Turn B (Branch 2 — Declines)**: `"No, I definitely need 1 crore."` → `negotiationStatus = "declined_adjustment"`, `currentStage = "IMMEDIATE_DISQUALIFICATION"`, `qualificationStatus = "disqualified"`, `outcomeCode = "DISQUALIFIED_LOAN_AMOUNT"`.

---

## Scenario 7: Customer Mentions an Existing Loan
- **Sub-scenario 7A (Property Loan)**
  - **Context**: `Q1 = "residential"`, `Q2 = "sole"`.
  - **Customer utterance**: `"I already have a home loan running on this house with HDFC."`
  - **Expected interpretation**: `signals.existingPropertyLoanMentioned = true`, `loanCategorySignal = "loan_transfer"`, `existingLenderName = "HDFC"`.
  - **Expected state update**: `loanCategory = "loan_transfer"`, `loanTransferContext = { trigger: "existing_property_loan", existingLenderName: "HDFC", ... }`, `callbackDetails.callbackType = "loan_transfer_specialist"`, `currentStage = "LOAN_TRANSFER_ROUTING"`.
  - **Expected agent response or action**: Invoke `route_loan_transfer` (or backend routing), inform customer a Loan Transfer Specialist will connect shortly, stop asking remaining checklist questions.
  - **Expected qualification outcome**: `qualificationStatus = "loan_transfer_routing"`, `outcomeCode = "ROUTE_LOAN_TRANSFER"`.
- **Sub-scenario 7B (Ambiguous / Non-Property Loan)**
  - **Customer utterance**: `"I already have an existing loan EMI going on."`
  - **Expected interpretation**: Ambiguous whether it is on the target property or a personal/car loan (`signals.existingPropertyLoanMentioned = false` until clarified).
  - **Expected state update**: No transfer trigger yet; `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
  - **Expected agent response or action**: Clarify once: *"Is that existing loan on this property, or a separate loan like a car or personal loan?"*
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 8: Customer Wants to Reduce EMI
- **Context**: `currentStage = "PRESENT_LAP_OFFER"` (or mid-checklist even with `propertyType = "agricultural"` mentioned).
- **Customer utterance**: `"Can you lower my current EMI? I'm paying too much interest right now."`
- **Expected interpretation**: `signals.emiReductionRequested = true`, `loanCategorySignal = "loan_transfer"`.
- **Expected state update**: P2 overrides fresh-LAP rules (`evaluateEligibility` prioritizes `LOAN_TRANSFER_ROUTING` over P5). `loanCategory = "loan_transfer"`, `loanTransferContext.trigger = "emi_reduction_request"`, `callbackDetails.callbackType = "loan_transfer_specialist"`, `currentStage = "LOAN_TRANSFER_ROUTING"`.
- **Expected agent response or action**: Stop fresh-LAP pitch/checklist, explain Loan Transfer Specialist options for EMI reduction/balance transfer, and trigger routing.
- **Expected qualification outcome**: `qualificationStatus = "loan_transfer_routing"`, `outcomeCode = "ROUTE_LOAN_TRANSFER"`.

---

## Scenario 9: Customer Asks About Interest Rates
- **Context**: `Q1 = "residential"`, `Q2 = "joint"`. Agent just asked `Q3` (original documents).
- **Customer utterance**: `"Before we go further, what interest rate and processing fee will Aangan Capital charge?"`
- **Expected interpretation**: `extractedAnswers = {}`, `isUnrelatedQuestion = true`.
- **Expected state update**: `collectedAnswers` unchanged (`Q1` and `Q2` remain valid); `missingFields` still begins with `"documentAvailability"`; `turnCount` increments; `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
- **Expected agent response or action**: `determineNextQuestion` returns `{ action: "ask_field", questionId: "Q3", field: "documentAvailability", shouldResumeAfterUnrelatedQuestion: true }`. Agent states briefly without inventing rates that our Senior Loan Expert shares exact interest rates and fee details once eligibility is confirmed (for loans up to ₹75 lakh over 3–15 years), then resumes with `Q3`.
- **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 10: Customer Refuses to Provide Information
- **Context**: `Q1 = "residential"`. Agent asks `Q2` (ownership) or customer declines sharing details mid-call.
- **Customer utterance**: `"I don't want to answer all these personal questions about ownership and income. Forget it."`
- **Expected interpretation**: `extractedAnswers = {}`, `signals.offerDeclined = true`.
- **Expected state update**: `currentStage = "END_NOT_INTERESTED"`, partial `collectedAnswers` retained for audit.
- **Expected agent response or action**: `determineNextQuestion` returns `action: "stop_conversation"`. Agent respects the refusal without pressure, thanks the customer, and ends the call politely. *(If the customer only hesitated on why a single field is needed without declining the call, explain once why it's required; if they still refuse, close as `NOT_INTERESTED`.)*
- **Expected qualification outcome**: `qualificationStatus = "incomplete"`, `outcomeCode = "NOT_INTERESTED"`.

---

## Scenario 11: Customer Interrupts the Agent
- **Context**: Agent is mid-sentence presenting the offer or asking `Q1`: *"We're reaching out with a Loan Against Property offer of up to ₹75 lakh—"*
- **Customer utterance** *(barge-in)*: `"Yeah yeah I know, I have an industrial shed in my sole name and want 60 lakh."`
- **Expected interpretation**:
  - `extractedAnswers`: `{ propertyType: "industrial", ownershipStatus: "sole", loanAmount: { requestedInr: 6000000, agreedInr: null, currency: "INR", isRangeAmbiguous: false, negotiationStatus: "not_needed" } }` (`clarity: "clear"`).
- **Expected state update**:
  - `collectedAnswers` populates `propertyType`, `ownershipStatus`, and `loanAmount`.
  - `missingFields = ["documentAvailability", "occupation", "incomeMode", "propertyMarketValue", "loanTenure"]`.
  - `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
- **Expected agent response or action**: Agent yields immediately, does not restart the interrupted offer script, acknowledges the industrial shed / ₹60 lakh, and asks `Q3` (`documentAvailability`).
- **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 12: Customer Asks Unrelated Questions
- **Context**: `Q1`–`Q3` answered; `Q4` (`loanAmount`) pending.
- **Customer utterance**: `"By the way, where is your nearest branch, and do you also offer car loans?"`
- **Expected interpretation**: `extractedAnswers = {}`, `isUnrelatedQuestion = true`.
- **Expected state update**: No slots overwritten or marked answered; `missingFields` still begins with `"loanAmount"`; `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
- **Expected agent response or action**: `determineNextQuestion` returns `{ action: "ask_field", questionId: "Q4", field: "loanAmount", shouldResumeAfterUnrelatedQuestion: true }`. Agent briefly clarifies this call covers Aangan Capital's Loan Against Property offer (branch/other product details can be checked with our team or website) and smoothly resumes with `Q4`.
- **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 13: Speech-to-Text Produces Incorrect Words
- **Context**: Prior turn clearly confirmed `loanAmount = 5000000` (`50 lakh`) and `propertyType = "residential"`. Agent asks `Q3` (original documents).
- **Customer utterance** *(garbled ASR transcript)*: `"Yes... original papers... maybe agricultural case... 25 lock..."`
- **Expected interpretation**:
  - ASR transcript is noisy/conflicting (`"agricultural"`, `"case"`, `"25 lock"`).
  - `fieldMeta`: `{ propertyType: { clarity: "uncertain", confidence: 0.35 }, loanAmount: { clarity: "uncertain", confidence: 0.4 }, documentAvailability: { clarity: "uncertain", confidence: 0.45 } }`.
- **Expected state update**:
  - `updateEligibilityAnswers` rejects all three uncertain extractions (`ignoredFields` records `preservedExistingValidAnswer: true` for `propertyType` and `loanAmount`).
  - `collectedAnswers.propertyType` remains `"residential"`, `loanAmount` remains `5000000`, `documentAvailability` remains `null`.
  - `wasUnclearUtterance = true`.
- **Expected agent response or action**: `determineNextQuestion` returns `{ action: "clarify_field", questionId: "Q3", field: "documentAvailability" }`. Agent asks for clear confirmation on `Q3` without mentioning or acting on the garbled `"agricultural"` / `"25 lock"` noise.
- **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 14: Customer Switches Between Hindi and English
- **Context**: `customer.preferredLanguage = "en"`, `language_to_speak = "en"`, `Q1 = "residential"`. Agent asked `Q2` in English.
- **Customer utterance**: `"Haan, joint hai with my wife, and original papers mere paas hain."`
- **Expected interpretation**:
  - Code-switched Hindi+English input clearly conveys `ownershipStatus = "joint"` and `documentAvailability = "available"`.
  - Customer did **not** explicitly ask to switch the agent's language.
- **Expected state update**:
  - `collectedAnswers.ownershipStatus = "joint"`, `documentAvailability = "available"`.
  - `missingFields = ["loanAmount", "occupation", "incomeMode", "propertyMarketValue", "loanTenure"]`.
- **Expected agent response or action**:
  - Agent continues speaking in **English** per `language_to_speak = "en"` (does not flip mid-call), acknowledges joint ownership and original documents, and asks `Q4` in English. *(Only switches if the customer explicitly requests *"Hindi mein baat kijiye"*.)*
- **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario 15: Customer Is Busy and Requests a Callback
- **Context**: `Q1 = "residential"`, `Q2 = "sole"`. Agent is asking `Q3`.
- **Customer utterance**: `"Actually I'm stepping into a client meeting right now, please call me back tomorrow around 4 PM."`
- **Expected interpretation**:
  - `extractedAnswers = {}`, `signals = { callbackRequested: true, preferredCallbackTimeText: "tomorrow around 4 PM" }`.
- **Expected state update**:
  - `hasRequestedCallback = true`.
  - `callbackDetails = { callbackType: "customer_followup", status: "requested", requestedByCustomer: true, preferredTimeText: "tomorrow around 4 PM", triggerReason: "customer_requested_later_time", resumeFromField: "documentAvailability", requestedAtStage: "ELIGIBILITY_COLLECTION_LOOP", ... }`.
  - `currentStage = "HANDLE_CALLBACK_REQUEST"`.
- **Expected agent response or action**: Agent does not push any more questions, acknowledges politely, confirms callback for tomorrow around 4 PM, and closes (`END_CALLBACK_REQUESTED`).
- **Expected qualification outcome**: `qualificationStatus = "incomplete"`, `outcomeCode = "INCOMPLETE_CALLBACK_REQUESTED"`.

---

## Scenario 16: Customer Is Not the Intended Person
- **Context**: `currentStage = "GREETING_AND_IDENTITY_VERIFICATION"`, `identityStatus = "unverified"`. Agent asks: *"Hello, am I speaking with Rajesh Sharma? This is calling from Aangan Capital."*
- **Customer utterance**: `"No, wrong number. Nobody named Rajesh lives here."`
- **Expected interpretation**: `extractedAnswers = {}`, `signals.wrongPersonConfirmed = true`.
- **Expected state update**:
  - `customer.identityStatus = "wrong_person"`.
  - `currentStage = "END_WRONG_NUMBER"`.
- **Expected agent response or action**: `determineNextQuestion` returns `action: "stop_conversation"`. Agent apologizes politely without disclosing LAP offer details and ends the call immediately.
- **Expected qualification outcome**: `qualificationStatus = "incomplete"`, `outcomeCode = "WRONG_NUMBER"`.

---

## Scenario 17: Customer Says They Do Not Have Original Documents
- **Context**: `Q1 = "residential"`, `Q2 = "sole"`. Agent asks `Q3` (original property documents).
- **Turn A (Ambiguous statement) — Customer utterance**: `"No, I don't have the original documents with me."`
  - **Expected interpretation**: Reason is ambiguous (could be held by an existing lender vs. lost/unavailable). Keep `documentAvailability: null` (`clarity: "uncertain"`).
  - **Expected state update**: `documentAvailability` remains `null`; `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
  - **Expected agent response or action**: Clarify once: *"Are those original documents currently pledged with another bank for an existing loan, or are they misplaced/unavailable?"*
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.
- **Turn B (Branch 1 — Pledged with lender)**: `"They're with SBI against an old mortgage."` → `documentAvailability = "held_by_existing_lender"` → `ROUTE_LOAN_TRANSFER` (`P2`).
- **Turn B (Branch 2 — Lost / photocopy only)**: `"They got lost years ago, I only have a photocopy."` → `documentAvailability = "unavailable"` → `IMMEDIATE_DISQUALIFICATION` (`DISQUALIFIED_NO_ORIGINAL_DOCS`).

---

## Scenario 18: Customer Provides Cash and Bank Income Together
- **Context**: `Q1`–`Q4` answered and valid. Agent asks `Q5` (employment type & bank-credited income).
- **Turn A (Mixed income stated) — Customer utterance**: `"I run my own electronics shop, and I get payments both in cash and in my bank account."`
  - **Expected interpretation**:
    - `occupation = "self_employed"` (`clarity: "clear"`).
    - `incomeMode = null` (`clarity: "uncertain"` — mixed cash + bank requires confirming whether primary/regular business income is credited to a bank account rather than assuming `"cash"`).
  - **Expected state update**:
    - `collectedAnswers.occupation = "self_employed"`.
    - `collectedAnswers.incomeMode` stays `null` (`Q5` status = `"partial"`).
    - `missingFields` starts with `"incomeMode"`.
  - **Expected agent response or action**: `determineNextQuestion` returns `{ action: "clarify_field", questionId: "Q5", field: "incomeMode" }`. Agent asks: *"Thanks for sharing. Just to confirm, is your primary business income regularly received or deposited into your bank account?"*
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.
- **Turn B (Branch 1 — Primary income credited to bank)**: `"Yes, most of my business earnings and billing go into my current bank account."` → `incomeMode = "bank_account"`, `Q5` passes, proceeds to `Q6`.
- **Turn B (Branch 2 — Income is effectively cash-only, not bank-credited)**: `"No, almost everything is in cash only—I don't route my income through a bank account."` → `incomeMode = "cash"`, immediate P5 `DISQUALIFIED_EMPLOYMENT_OR_INCOME`.
