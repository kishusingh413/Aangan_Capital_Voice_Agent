# Final Engineering Review: Issues & Improvements — Aangan Capital Voice Agent

This document records the findings from the end-to-end engineering review across all TypeScript modules (`src/`), prompt specifications (`prompts/`), architecture/rule docs (`docs/`), and QA test assets (`tests/`).

---

## 1. Review Checklist Assessment

| Area | Status | Notes |
| :--- | :--- | :--- |
| **1. Business rule accuracy** | Verified | `eligibility.ts` enforces strictly the 7 LAP rules + global loan transfer rule with zero invented criteria (no CIBIL, LTV, age, minimum income, or geo rules). |
| **2. Eligibility validation correctness** | Verified | Boundary checks (`₹75,00,000`, `3–15` years), pending handling for `null`/invalid market value, and `LoanAmount` / `LoanTenure` negotiation states pass all 9 engine tests. |
| **3. Conversation state consistency** | Fixed & Verified | Fixed `Q3` correction (`held_by_existing_lender` → `available`) leaving stale `loanTransferContext` and `loan_transfer_specialist` callback metadata. |
| **4. Missing-field detection** | Verified | `identifyMissingEligibilityFields` and `getQuestionProgress` detect `null`, invalid values, unconfirmed ambiguous ranges, and partial `Q5` (`occupation` without `incomeMode`). |
| **5. Out-of-order information handling** | Verified | Premature and multi-slot answers populate immediately and are skipped cleanly by `determineNextQuestion`. |
| **6. Loan transfer priority** | Verified | `ROUTE_LOAN_TRANSFER` (`P2`) overrides fresh-LAP disqualifications (`DISQUALIFIED_*`) while respecting `P1` (`OPT_OUT_DND`, `WRONG_NUMBER`). |
| **7. Loan amount negotiation** | Verified | Amounts `> ₹75L` and ambiguous ranges trigger `NEGOTIATE_LOAN_AMOUNT` before any `DISQUALIFIED_LOAN_AMOUNT` rejection. |
| **8. Hindi and English behavior** | Verified in Docs/Prompts | Natural Hindi (`आप` register), Hinglish code-switching, Indian currency/fractions (`75 lakh`, `1.25 crore`, `पौने करोड़`, `सवा करोड़`), and `{{language_to_speak}}` lock documented in [language-handling.md](../prompts/language-handling.md). |
| **9. Imperfect transcript handling** | Verified | Uncertain/low-confidence extractions (`clarity: 'uncertain'`, `< 0.7`, `isUnclearUtterance`) are rejected without overwriting valid slots or marking empty slots answered. |
| **10. Premature qualification prevention** | Fixed & Verified | Fixed `syncConversationOutcome` setting `qualificationStatus = 'qualified'` when all 8 fields were populated while `identityStatus` was still `'unverified'`. |
| **11. Customer refusal & callback handling** | Verified | `P3` callback (`INCOMPLETE_CALLBACK_REQUESTED`), `P4` offer decline (`NOT_INTERESTED`), `third_party_unavailable`, and 1-retry `Q6` refusal (`INCOMPLETE_MARKET_VALUE`) behave deterministically. |
| **12. System prompt completeness** | Fixed | Added consolidated [master-prompt.md](../prompts/master-prompt.md) integrating dynamic variables, `P1`–`P8`, tool calls, language rules, and edge-case guardrails. |

---

## 2. Issues Discovered & Fixes Applied

### Issue 1 — Premature `QUALIFIED_CALLBACK` Before Identity Confirmation
- **Where**: `syncConversationOutcome` in [state-manager.ts](../src/qualification/state-manager.ts)
- **Root Cause**: Checking `eligibility.status === 'qualified' && missingFields.length === 0` without checking `customer.identityStatus === 'confirmed'` allowed `qualificationStatus` to become `'qualified'` even though `canProceedWithQualification` blocked final submission.
- **Fix Applied**: Required `baseStateForFreshLap.customer.identityStatus === 'confirmed'` before transitioning to `'qualified'` / `'BACKEND_ELIGIBILITY_VALIDATION'`.

### Issue 2 — Stale `loanTransferContext` on `Q3` Document Correction
- **Where**: `syncConversationOutcome` in [state-manager.ts](../src/qualification/state-manager.ts)
- **Root Cause**: When `documentAvailability = 'held_by_existing_lender'` auto-created `loanTransferContext` (`trigger: 'documents_with_existing_lender'`), a subsequent `correctEligibilityAnswer(state, 'documentAvailability', 'available')` could not revert to `'in_progress'` because `loanTransferContext !== null` remained truthy.
- **Fix Applied**: If `loanTransferContext.trigger === 'documents_with_existing_lender'` and `documentAvailability` is corrected away from `'held_by_existing_lender'` with no other transfer signal active, the auto-created transfer context and specialist callback are cleared so fresh-LAP qualification resumes cleanly.

### Issue 3 — Missing Consolidated Master System Prompt
- **Where**: `prompts/` and [retell-setup.md](../docs/retell-setup.md)
- **Root Cause**: [language-handling.md](../prompts/language-handling.md) and [edge-case-handling.md](../prompts/edge-case-handling.md) were modular references without a single master prompt file to paste into Retell AI.
- **Fix Applied**: Created [master-prompt.md](../prompts/master-prompt.md) keeping core dialogue rules concise and referencing the two specialized prompt modules without duplication; updated [retell-setup.md](../docs/retell-setup.md#L43-L45) to point to it.

---

## 3. Prompt & Design Improvements After Testing

1. **Mixed Cash + Bank Income Guardrail**: Documented in [edge-case-handling.md](../prompts/edge-case-handling.md#L67-L75) and [master-prompt.md](../prompts/master-prompt.md) so self-employed callers mentioning both cash and bank receipts are clarified on primary bank-credited income before deciding `incomeMode`.
2. **Unqualified `"No Originals"` & Bare `"Plot"` Disambiguation**: Enforced explicit clarification before mapping `"no originals"` to `unavailable` (could be `held_by_existing_lender`) or `"plot"` to `other`/`agricultural`.
3. **Unrelated Consumer Loan Guard**: Prevented car/personal loan mentions from falsely triggering `ROUTE_LOAN_TRANSFER` without confirming a loan on the property.

---

## 4. Remaining Limitations

1. **No Live Retell AI Execution Yet**: Prompt adherence, voice quality, Hindi/Hinglish ASR accuracy, latency (`< 1,000 ms`), and tool invocation in Retell AI's live telephony/dashboard environment still require manual testing per [retell-setup.md](../docs/retell-setup.md).
2. **Backend API & Database Not Yet Implemented**: The Express/Fastify tool endpoints (`/api/retell/tools/*`), webhook signature verifier (`/api/retell/webhooks`), and PostgreSQL schema outlined in [architecture.md](../docs/architecture.md) and [development-plan.md](../docs/development-plan.md) Phase 2 are not yet built.
3. **TypeScript Compiler (`tsc`) Not Installed Locally**: Code was verified at runtime via Node `v26.13.1` native TypeScript stripping (`npm test`); adding `typescript` as a dev dependency in Phase 2 will enable strict compile-time checking (`tsc --noEmit`).
4. **LLM Extraction Layer Coupling**: `state-manager.ts` relies on an upstream LLM/NLU extractor to populate `EligibilityAnswersPatch` and `FieldExtractionMeta` (`clarity`, `confidence`, `isCorrection`); prompt-tuning during Retell UAT will be needed to calibrate extraction reliability.
