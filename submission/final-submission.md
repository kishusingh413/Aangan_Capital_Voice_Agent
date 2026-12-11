# Final Project Submission — Aangan Capital Voice Agent

## 1. Project Summary
The **Aangan Capital Voice Agent** is an outbound AI voice-qualification system designed for **Retell AI** to screen existing Aangan Capital customers for a **Loan Against Property (LAP)** offer up to **₹75 lakh**. It combines a modular bilingual prompt architecture with a deterministic TypeScript eligibility validation engine and conversation state manager.

---

## 2. Submission Artifacts & Placeholders

| Deliverable | Status | Location / Placeholder |
| :--- | :--- | :--- |
| **GitHub Repository URL** | Ready for remote link | `<GITHUB_REPOSITORY_URL>` |
| **Retell Agent Name & ID** | Pending manual Retell dashboard setup | `Agent Name: Aangan Capital — LAP Outbound Qualification Agent` / `<RETELL_AGENT_ID>` |
| **Retell Voice & LLM Configuration** | Documented in setup guide | `Voice: <RETELL_VOICE_ID>` / `LLM: <RETELL_LLM_MODEL>` (see [retell-setup.md](../docs/retell-setup.md)) |
| **Final System Prompt Location** | Completed in repository | [master-prompt.md](../prompts/master-prompt.md) (with [language-handling.md](../prompts/language-handling.md) and [edge-case-handling.md](../prompts/edge-case-handling.md)) |
| **English Call Recording Link** | Pending manual Retell test call | `<PENDING_RETELL_ENGLISH_CALL_RECORDING_URL>` |
| **Hindi Call Recording Link** | Pending manual Retell test call | `<PENDING_RETELL_HINDI_CALL_RECORDING_URL>` |
| **Live Call Transcript Links** | Pending manual Retell test calls | `<PENDING_RETELL_ENGLISH_TRANSCRIPT_URL>` / `<PENDING_RETELL_HINDI_TRANSCRIPT_URL>` |
| **Simulated Reference Transcripts** | Completed in repository | [sample-transcripts.md](../evaluation/sample-transcripts.md) |
| **Automated Test Results** | Completed (`16/16` offline unit tests passed) | [test-results.md](../evaluation/test-results.md) |
| **Engineering Review & Improvements** | Completed in repository | [issues-and-improvements.md](../evaluation/issues-and-improvements.md) |

---

## 3. Core Repository Components

- **Domain Types**: [customer.ts](../src/types/customer.ts)
- **Deterministic Eligibility Engine**: [eligibility.ts](../src/qualification/eligibility.ts)
- **Conversation State Manager**: [state-manager.ts](../src/qualification/state-manager.ts)
- **Prompt Modules**:
  - [master-prompt.md](../prompts/master-prompt.md)
  - [language-handling.md](../prompts/language-handling.md)
  - [edge-case-handling.md](../prompts/edge-case-handling.md)
- **Architecture, Rules & Setup Docs**:
  - [requirements.md](../docs/requirements.md)
  - [eligibility-rules.md](../docs/eligibility-rules.md)
  - [architecture.md](../docs/architecture.md)
  - [conversation-flow.md](../docs/conversation-flow.md)
  - [retell-setup.md](../docs/retell-setup.md)
  - [development-plan.md](../docs/development-plan.md)
- **Automated & Manual QA Suites**:
  - [eligibility.test.ts](../tests/eligibility.test.ts) & [state-manager.test.ts](../tests/state-manager.test.ts)
  - [conversation-scenarios.md](../tests/conversation-scenarios.md) & [hindi-scenarios.md](../tests/hindi-scenarios.md)

---

## 4. Verification Status & Next Manual Steps

- **Verified Automatically**: `16/16` unit tests pass locally via `npm test` covering all 7 eligibility rules, loan transfer priority (`P2`), `P1`/`P3`/`P4` interrupts, boundary negotiations (`₹75L`, `3–15` years), multi-slot/out-of-order updates, corrections, unclear ASR protection, and premature qualification prevention.
- **Pending Manual Execution**:
  1. Configure the Single Prompt Agent in Retell AI following [retell-setup.md](../docs/retell-setup.md) using [master-prompt.md](../prompts/master-prompt.md).
  2. Run live English (`language_to_speak = "en"`) and Hindi (`language_to_speak = "hi"`) test calls in Retell's Test Web Call interface.
  3. Paste the resulting Retell Agent ID, call recording URLs, and live transcript links into Section 2 above.
