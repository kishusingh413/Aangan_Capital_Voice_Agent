# Evaluation & Test Results — Aangan Capital Voice Agent

> [!IMPORTANT]
> **Testing Scope Boundary**:
> - **Executed Automatically**: Offline Node.js unit tests against the deterministic TypeScript eligibility engine ([eligibility.ts](../src/qualification/eligibility.ts)) and conversation state manager ([state-manager.ts](../src/qualification/state-manager.ts)) using synthetic fixtures ([fixtures.ts](../tests/fixtures.ts)).
> - **Not Yet Executed Live**: Live Retell AI voice calls, ASR/TTS audio streaming, Retell LLM prompt runs, and backend REST/PostgreSQL webhook integration have **not** been executed in this environment. Scenarios in [conversation-scenarios.md](../tests/conversation-scenarios.md) and [hindi-scenarios.md](../tests/hindi-scenarios.md) are documented manual QA test cases for Retell dashboard testing.

---

## 1. Automated Test Execution Summary

- **Command**: `npm test` (`node --import ./tests/ts-loader.mjs --test tests/*.test.ts`)
- **Runtime**: Node.js `v26.13.1` (built-in `node:test` + native TypeScript stripping via [ts-loader.mjs](../tests/ts-loader.mjs))
- **Suites**: `2` (`Eligibility Engine (evaluateEligibility)`, `Conversation State Manager`)
- **Total Tests**: `16`
- **Passed**: `16`
- **Failed**: `0`
- **Skipped / Cancelled / Todo**: `0`
- **Duration**: `2513.3454 ms` (direct runner check after final code edits)

---

## 2. Test Scenarios Executed (Expected vs. Actual)

### Suite 1: Eligibility Engine ([eligibility.test.ts](../tests/eligibility.test.ts))

| # | Scenario Executed | Expected Result | Actual Result |
| :--- | :--- | :--- | :--- |
| 1 | All-`null` and partial answers | `status = 'pending'`, `qualificationStatus = 'in_progress'`, `outcomeCode = null`, exact `missingFields` | Passed (`14.14 ms`) |
| 2 | Valid residential, commercial, and industrial applications | `status = 'qualified'`, `outcomeCode = 'QUALIFIED_CALLBACK'`, `isEligible = true` | Passed (`0.33 ms`) |
| 3 | Agricultural and `other` property types | `status = 'disqualified'`, `outcomeCode = 'DISQUALIFIED_PROPERTY_TYPE'` | Passed (`0.58 ms`) |
| 4 | Cash income, `other` income mode, and `other` occupation | `status = 'disqualified'`, `outcomeCode = 'DISQUALIFIED_EMPLOYMENT_OR_INCOME'` | Passed (`0.20 ms`) |
| 5 | Unavailable original docs vs. lender-held docs | Unavailable → `DISQUALIFIED_NO_ORIGINAL_DOCS`; lender-held → `ROUTE_LOAN_TRANSFER` | Passed (`0.17 ms`) |
| 6 | ₹75 lakh loan limit (`7.5M`, `> 7.5M`, negotiated `7.5M`, declined, ambiguous range) | `7.5M` & negotiated pass; `> 7.5M` & range → `negotiation_required`; declined → `DISQUALIFIED_LOAN_AMOUNT` | Passed (`0.27 ms`) |
| 7 | Tenure boundaries (`3`, `15`, `2`, `20`, `0`, declined) | `3` & `15` pass; `2` & `20` → `negotiation_required`; `0` & declined → `DISQUALIFIED_TENURE` | Passed (`0.26 ms`) |
| 8 | Non-positive property market value (`0`) | Remains `status = 'pending'` (`missingFields: ['propertyMarketValue']`), not disqualified | Passed (`0.12 ms`) |
| 9 | Loan transfer priority over fresh-LAP disqualifications | `ROUTE_LOAN_TRANSFER` supersedes agricultural + cash + unavailable docs | Passed (`0.20 ms`) |

### Suite 2: Conversation State Manager ([state-manager.test.ts](../tests/state-manager.test.ts))

| # | Scenario Executed | Expected Result | Actual Result |
| :--- | :--- | :--- | :--- |
| 10 | Initialization & customer identity update | 8 missing fields initially; `verify_identity` → `confirm` → `PRESENT_LAP_OFFER` | Passed (`1.62 ms`) |
| 11 | Multi-answer, out-of-order & partial `Q5` tracking | Captures premature `loanAmount`, 4 slots in one sentence, marks `Q5` partial, skips answered slots | Passed (`12.48 ms`) |
| 12 | Answer correction reopening tentative disqualification | Correcting `agricultural` → `residential` logs `correctedFields` and restores `in_progress` | Passed (`0.30 ms`) |
| 13 | Unclear answers & protection against uncertain overwrites | Uncertain ASR and ambiguous range never overwrite valid slots or mark fields answered | Passed (`1.47 ms`) |
| 14 | Unrelated interest-rate question & ₹75L/tenure negotiations | Preserves state across off-topic turn (`shouldResumeAfterUnrelatedQuestion: true`), negotiates to `QUALIFIED_CALLBACK` | Passed (`0.86 ms`) |
| 15 | Priority hierarchy (`P1` > `P2` > `P3` > `P5`), market value 1-retry & drop | `OPT_OUT_DND` overrides `ROUTE_LOAN_TRANSFER`; `ROUTE_LOAN_TRANSFER` overrides `DISQUALIFIED_*`; `INCOMPLETE_CALLBACK_REQUESTED`, `INCOMPLETE_MARKET_VALUE`, `INCOMPLETE_DROPPED` | Passed (`0.45 ms`) |
| 16 | Premature qualification gate & `Q3` transfer correction | Unverified identity blocks `'qualified'` even with 8/8 fields; correcting `Q3` from `held_by_existing_lender` to `available` clears auto-transfer context | Passed (`0.37 ms`) |

---

## 3. Issues Discovered & Changes Made During Review

1. **Premature `qualified` outcome before identity verification** (`src/qualification/state-manager.ts`):
   - *Discovery*: `syncConversationOutcome` set `qualificationStatus = 'qualified'` and `outcomeCode = 'QUALIFIED_CALLBACK'` whenever all 8 fields passed, even if `customer.identityStatus` was `'unverified'`.
   - *Fix*: Added `state.customer.identityStatus === 'confirmed'` check in `syncConversationOutcome` and verified with regression test #16.
2. **Sticky `documents_with_existing_lender` context after `Q3` correction** (`src/qualification/state-manager.ts`):
   - *Discovery*: If a customer misspoke `documentAvailability: 'held_by_existing_lender'` and later corrected it to `'available'` (with no separate existing-loan signal), `state.loanTransferContext` kept `ROUTE_LOAN_TRANSFER` active.
   - *Fix*: Cleared auto-generated `documents_with_existing_lender` transfer context/callback when `documentAvailability` is corrected away from `'held_by_existing_lender'` and no other transfer signal exists; verified with regression test #16.
3. **Missing consolidated master prompt** (`prompts/master-prompt.md`):
   - *Discovery*: Language and edge-case modules existed without a single Retell-ready master prompt tying them together.
   - *Fix*: Added [master-prompt.md](../prompts/master-prompt.md) referencing [language-handling.md](../prompts/language-handling.md) and [edge-case-handling.md](../prompts/edge-case-handling.md), and updated [retell-setup.md](../docs/retell-setup.md#L43-L45) to point directly to it.

---

## 4. Improvements After Testing & Remaining Limitations

- **Improvements after testing**:
  - Confirmed zero-dependency Node test execution works cleanly across all 16 unit tests with deterministic timestamps and synthetic fixtures.
  - Added regression coverage specifically for identity-gated qualification and `Q3` correction reversal.
- **Remaining limitations**:
  - No live Retell AI voice calls, ASR/TTS audio tests, or LLM prompt evaluations have been executed yet (manual Retell dashboard testing per [retell-setup.md](../docs/retell-setup.md) is still required).
  - No REST API server, PostgreSQL persistence layer, or standalone `tsc` compiler check exists in the repository yet (planned for Phase 2 in [development-plan.md](../docs/development-plan.md)).
