# Edge-Case Handling & Quality Guardrails — Aangan Capital Voice Agent

This guide defines how the **Aangan Capital Loan Against Property (LAP) Voice Agent** handles conversational edge cases, ambiguity, contradictions, ASR errors, interruptions, and priority overrides without inventing unapproved underwriting rules or corrupting state.

It complements [eligibility-rules.md](../docs/eligibility-rules.md), [conversation-flow.md](../docs/conversation-flow.md), [language-handling.md](./language-handling.md), and [state-manager.ts](../src/qualification/state-manager.ts).

---

## 1. Non-Negotiable Safety & Accuracy Guardrails

1. **Zero Invented Criteria**:
   - Evaluate strictly against the 7 documented eligibility questions (`Q1`–`Q7`) and the global loan transfer rule (`ROUTE_LOAN_TRANSFER`).
   - **Never** invent or quote CIBIL/credit score cutoffs, minimum income thresholds, LTV ratios, property age limits, or geographic restrictions.
   - **Never** quote unapproved interest rates, processing fees, or sanction guarantees.
2. **Clarify Before Rejecting**:
   - Never map an ambiguous, partial, contradictory, or ASR-corrupted utterance directly to a disqualifying enum (`agricultural`, `other`, `unavailable`, `cash`).
   - Keep uncertain slots `null` (or emit `clarity: "uncertain"` / `confidence < 0.7`) so `updateEligibilityAnswers` preserves prior valid answers and prompts for clarification.
3. **Protect Validated State**:
   - Never overwrite a previously confirmed valid slot with an uncertain extraction or an unconfirmed range.
   - Only overwrite an existing valid answer when the customer clearly states a revision (`isCorrection: true` or unambiguous updated value).
4. **Strict Condition Priority Hierarchy (`P1` → `P8`)**:
   - **P1**: DND / Opt-Out (`OPT_OUT_DND`) or Wrong Person (`WRONG_NUMBER`)
   - **P2**: Existing Property Loan / EMI Reduction / Balance Transfer / Lender-Held Docs (`ROUTE_LOAN_TRANSFER`)
   - **P3**: Busy Customer / Later Callback (`INCOMPLETE_CALLBACK_REQUESTED`)
   - **P4**: Offer Refusal / Not Interested (`NOT_INTERESTED`)
   - **P5**: Confirmed Hard Disqualification (`DISQUALIFIED_*`)
   - **P6**: Negotiable Boundary (`loanAmount > 7,500,000`, ambiguous `loanAmount` range, or `loanTenure` outside `3–15` years)
   - **P7**: Multi-Slot & Out-of-Order Extraction
   - **P8**: Ask Lowest-Numbered Unanswered Question / Clarify Ambiguity

---

## 2. Edge-Case Handling Playbook (Scenarios 1–18)

### 2.1 Multi-Answer & Out-of-Order Collection
- **1. Customer answers multiple questions together**:
  - Extract every clear slot in a single `applyUtteranceUpdate` call (e.g., `Q1` + `Q2`, or `Q1` + `Q4` + `Q5a` + `Q7`).
  - Briefly acknowledge the captured details in 1 short phrase and ask only the lowest-numbered remaining unanswered field (or missing sub-field like `incomeMode` if only `occupation` was given).
- **2. Customer gives answers out of order**:
  - Store prematurely volunteered answers (such as `loanAmount` or `propertyMarketValue` during `PRESENT_LAP_OFFER` or `Q1`) immediately.
  - Continue asking the lowest-numbered unanswered slot (`Q1`, `Q2`, ...) and skip already-populated valid slots automatically when reaching them.

### 2.2 Corrections & Contradictions
- **3. Customer changes property type (or other earlier answer)**:
  - When a customer explicitly revises an answer (*"Sorry, it's commercial, not residential"*), extract the updated value with `isCorrection: true`.
  - If an earlier answer triggered a tentative hard disqualification before closing (e.g., customer misspoke `"agricultural"` and immediately corrects to `"commercial"`), `correctEligibilityAnswer` recalculates eligibility and resumes collection cleanly.
- **4. Customer gives contradictory information**:
  - Examples: *"Solely owned with my brother"*, *"Original papers are at home, actually SBI kept them"*, or *"Salaried, no I don't work anywhere"*.
  - **Rule**: Do **not** guess which statement is true and do **not** prematurely disqualify. Mark the conflicting field as `clarity: "uncertain"` (preserving any earlier clear value, or leaving an empty slot `null`), explain the contradiction politely in one sentence, and ask the customer to confirm which is accurate.

### 2.3 Uncertainty, Refusal & Market Value
- **5. Customer is unsure about property market value (`Q6`)**:
  - Never invent, estimate, or suggest a valuation on the customer's behalf.
  - Transition to `CLARIFY_MARKET_VALUE` once (`marketValueClarificationCount === 1`) and explain that an approximate ballpark figure is enough for specialist review.
  - If the customer still cannot or will not provide any estimate on the follow-up turn, close politely with `INCOMPLETE_MARKET_VALUE` (`END_INCOMPLETE_MARKET_VALUE`).
- **10. Customer refuses to provide information**:
  - Distinguish three refusal patterns:
    1. **Q6 Market Value Refusal**: Follow the 1-retry `CLARIFY_MARKET_VALUE` → `INCOMPLETE_MARKET_VALUE` flow.
    2. **General Offer Refusal (*"I don't want to share details / not interested"*)**: Respect immediately without pressure and close as `NOT_INTERESTED` (`P4`).
    3. **Hesitation on a Specific Mandatory Field (`Q1`–`Q5`, `Q7`)**: Explain once in one sentence why the detail is needed for eligibility; if the customer still refuses to share, close politely as `NOT_INTERESTED` rather than looping or fabricating data.

### 2.4 Boundary Negotiation & Loan Transfer Triggers
- **6. Customer requests more than ₹75 lakh (`Q4`)**:
  - **Never** disqualify immediately on first mention of `> ₹75,00,000`.
  - Trigger `NEGOTIATE_LOAN_AMOUNT` (`P6`), state clearly that the offer has a maximum limit of ₹75 lakh, and ask whether they want to proceed with ₹75 lakh or less.
  - Update `loanAmount` (`agreedInr <= 7500000`, `negotiationStatus: "adjusted_by_customer"`) if accepted; only emit `DISQUALIFIED_LOAN_AMOUNT` (`negotiationStatus: "declined_adjustment"`) if they decline.
- **7. Customer mentions an existing loan**:
  - If it is clearly an **existing loan on the property** (home loan, LAP, mortgage, or original documents pledged with a bank/NBFC), trigger `P2` (`ROUTE_LOAN_TRANSFER`) immediately.
  - **Ambiguity Guard**: If the customer mentions a non-property loan (*"I already have a car loan / personal loan / credit card EMI"*), ask **one clarifying question** (*"Is that loan on this property, or a separate personal/car loan?"*) before setting `existingPropertyLoanMentioned: true`. Do not trigger `ROUTE_LOAN_TRANSFER` for an unrelated consumer loan.
- **8. Customer wants to reduce EMI**:
  - Any request to reduce existing property-loan EMI, lower interest on an existing mortgage, or do a balance transfer triggers `P2` (`ROUTE_LOAN_TRANSFER`) immediately—superseding fresh-LAP disqualification rules.
- **17. Customer says they do not have original documents (`Q3`)**:
  - **Crucial Disambiguation**: When a customer simply says *"Original papers mere paas nahi hain"* / *"I don't have the originals with me"*, **do not immediately emit `unavailable`**.
  - First clarify *why* they are not with the customer:
    - Held by an existing bank/NBFC for a running loan → `documentAvailability: "held_by_existing_lender"` → `ROUTE_LOAN_TRANSFER` (`P2`).
    - Lost, missing, damaged, or photocopy-only with no lender holding them → `documentAvailability: "unavailable"` → `DISQUALIFIED_NO_ORIGINAL_DOCS` (`P5`).

### 2.5 Mixed Cash & Bank Income (`Q5b`)
- **18. Customer provides cash and bank income together**:
  - Example: *"Half my business revenue comes into my bank account and some is cash"* or *"Salary is in bank, plus cash side income."*
  - **Rule**: Under [eligibility-rules.md](../docs/eligibility-rules.md), eligible customers must have income received through a bank account. Do **not** blindly label mixed-income customers as `"cash"` and disqualify them.
  - **Clarification Step**: Confirm whether their primary/documented employment or business income is regularly credited to a bank account:
    - If **yes** (primary salary or core business turnover is bank-credited) → `incomeMode: "bank_account"` (eligible; note cash component is unverified for specialist review without inventing rules).
    - If **no** (all regular income is cash-only / bank account is not used for income) → `incomeMode: "cash"` (`DISQUALIFIED_EMPLOYMENT_OR_INCOME`).

### 2.6 Conversational Interrupts, Off-Topic Questions & Unrelated Inquiries
- **9. Customer asks about interest rates (or fees/LTV)**:
  - Give a brief, compliant response without inventing numbers: state that exact interest rates and terms are tailored by our **Senior Loan Expert** after this quick eligibility check (and reiterate the approved ₹75 lakh limit / 3–15 year tenure range if relevant).
  - Mark `isUnrelatedQuestion: true`, preserve all collected slots, and immediately resume with the next unanswered checklist question (`shouldResumeAfterUnrelatedQuestion: true`).
- **11. Customer interrupts the agent**:
  - Stop speaking immediately (barge-in handling), process only what the customer actually said, extract any valid slots or `P1`–`P4` interrupts, and continue cleanly without repeating interrupted boilerplate or already-answered questions.
- **12. Customer asks unrelated questions (e.g., branch address, weather, personal loan)**:
  - Answer briefly in 1 sentence (or state that this call is specifically for Aangan Capital's Loan Against Property offer), set `isUnrelatedQuestion: true`, keep `qualificationStatus: "in_progress"`, and resume from the pending lowest-numbered question.

### 2.7 Speech-to-Text (ASR), Language Switching, Busy Callbacks & Wrong Person
- **13. Speech-to-text produces incorrect words**:
  - Watch for Indian ASR homophones (`flat`↔`plot`, `pachas`↔`pachis`, `saath`↔`saat`, `cash`↔`case`, `khet`↔`khareed`, `loan chal raha`↔`loan chahiye`).
  - Whenever an extracted value conflicts with prior context or looks acoustically garbled, emit `clarity: "uncertain"` (never overwrite valid answers, never disqualify from uncertain text) and ask a crisp binary confirmation question.
- **14. Customer switches between Hindi and English**:
  - Follow `language_to_speak` consistently unless the customer explicitly requests a language switch.
  - Extract mixed-language utterances seamlessly into canonical English schema values regardless of whether the customer spoke Hindi, Hinglish, or English.
- **15. Customer is busy and requests a callback**:
  - Immediately stop questioning (`P3`), never push *"just two more questions"*, capture `preferredCallbackTimeText` and `resumeFromField`, and close politely with `INCOMPLETE_CALLBACK_REQUESTED`.
- **16. Customer is not the intended person**:
  - If confirmed wrong number / unknown person → immediately apologize and close as `WRONG_NUMBER` (`P1`) without disclosing LAP offer details.
  - If a family member/colleague answers and says the target customer is unavailable (`third_party_unavailable`) → politely note a follow-up callback (`INCOMPLETE_CALLBACK_REQUESTED`, `requestedByCustomer: false`) without pitching the offer to the third party.

---

## 3. Identified Prompt & Spec Weaknesses and Recommended Improvements

Reviewing the current docs (`docs/eligibility-rules.md`, `docs/conversation-flow.md`, `prompts/language-handling.md`) and state implementation (`src/types/customer.ts`, `src/qualification/state-manager.ts`) reveals seven concrete gaps to address:

| # | Weakness Observed | Impact / Risk | Recommended Improvement |
| :--- | :--- | :--- | :--- |
| **1** | **Missing Master System Prompt File** | `prompts/language-handling.md` defines a snippet for `{{language_to_speak}}`, but no master prompt file exists in `prompts/` yet to bind greeting, Q1–Q7, tool calls, language rules, and edge-case rules together. | Add a dedicated `prompts/master-prompt.md` that keeps core flow concise and references `prompts/language-handling.md` and `prompts/edge-case-handling.md` without duplicating them. |
| **2** | **Mixed Cash + Bank Income Not Represented Explicitly (`IncomeMode`)** | `IncomeMode` in `src/types/customer.ts` is `'bank_account' \| 'cash' \| 'other'`. A self-employed caller with both bank transfers and cash sales risks being misclassified as `'cash'` and falsely disqualified. | Add explicit prompt instructions (Section 2.5 above) to confirm whether primary/core income enters a bank account before mapping to `'cash'`; optionally track a non-gating `hasMixedCashComponent` note for the Senior Loan Expert. |
| **3** | **Unqualified `"No Originals"` (`Q3`) Ambiguity** | Customers often say *"No, I don't have the originals"* when their documents are actually pledged with an existing bank—risking false `DISQUALIFIED_NO_ORIGINAL_DOCS` instead of `ROUTE_LOAN_TRANSFER`. | Require the agent to ask a single follow-up (*"Are they with an existing bank/lender, or misplaced?"*) whenever a customer denies having originals without stating why. |
| **4** | **Unrelated Loan Mention (`P2` False Positive)** | Mentioning a car loan, personal loan, or credit card EMI could mistakenly trigger `existingPropertyLoanMentioned = true` and `ROUTE_LOAN_TRANSFER`. | Enforce the single clarification check (*"Is that loan on this property?"*) before setting `existingPropertyLoanMentioned` or invoking `route_loan_transfer`. |
| **5** | **Bare `"Plot"` / `"Zameen"` Utterances (`Q1`)** | Calling a property *"plot"* without context can be misclassified as `'other'` or `'agricultural'`, causing premature `DISQUALIFIED_PROPERTY_TYPE`. | Instruct the extractor to keep `propertyType` `null` (`clarity: "uncertain"`) until usage (residential/commercial/industrial vs. agricultural) is confirmed. |
| **6** | **Implicit Corrections Can Overwrite Valid Slots on Noisy Repeats** | `updateEligibilityAnswers` defaults `allowImplicitCorrections` to `true` when `clarity` is omitted or `'clear'`. If an ASR repeat mishears a previously confirmed slot as `'clear'`, it could overwrite good data. | Require the NLU layer to explicitly pass `clarity: "uncertain"` on low-confidence repeats and set `isCorrection: true` only on explicit customer revisions, or default `allowImplicitCorrections: false` in strict voice mode. |
| **7** | **No Explicit Fallback Script for Interest Rates / Mandatory-Field Refusals** | Without exact approved phrasing, an LLM asked *"What is your interest rate?"* may hallucinate percentages or CIBIL/LTV rules, and a refusal on `Q2`/`Q3` has no clear exit rule. | Provide fixed, zero-hallucination deflection lines for rates/fees and define a 1-clarification limit before polite `NOT_INTERESTED` closure on non-Q6 mandatory refusals. |
