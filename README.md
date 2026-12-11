# Aangan Capital Voice Agent

An AI-powered outbound voice agent built for **Retell AI** that contacts existing Aangan Capital customers and qualifies them for a **Loan Against Property (LAP)** offer of up to **₹75 lakh**.

---

## 1. Project Overview

Aangan Capital reaches out proactively to existing customers with a pre-targeted Loan Against Property offer. This repository provides:
- **Bilingual Conversational Prompts** (`en`, `hi`, `hinglish`) with natural Hindi/code-switching, Indian currency/number normalization, and edge-case/ASR guardrails.
- **Deterministic Eligibility & State Engine** in pure TypeScript that enforces the exact 7 LAP eligibility rules, `P1`–`P8` interrupt priorities, non-linear slot filling, and negotiation states without external dependencies.
- **Automated Unit Tests & QA Evaluation Artifacts** covering English and Hindi scenarios, plus step-by-step Retell AI configuration instructions.

### Scope Boundaries
- **In Scope**: Outbound qualification across the 7 LAP questions (`Q1`–`Q7`), mid-call detection/routing for existing property loans or EMI reduction requests, Senior Loan Expert callback preparation, and deterministic outcome classification.
- **Out of Scope**: Credit bureau (CIBIL) checks, LTV ratios, minimum income cutoffs, age/geographic rules, property due diligence, or loan disbursement.

---

## 2. Architecture

The system separates **real-time conversational voice interaction** (handled by **Retell AI**) from **deterministic eligibility evaluation, conversation state management, and CRM handoff** (handled by the TypeScript qualification engine and planned backend service):

```text
CRM / Lead Feed ─▶ Campaign Dispatcher ─▶ Retell AI (Telephony + ASR + LLM + TTS)
                                               │
            ┌──────────────────────────────────┴──────────────────────────────────┐
            ▼                                                                     ▼
  Mid-Call Tool Calls                                                   Signed Webhooks
  (route_loan_transfer,                                          (call_started, call_ended,
   submit_eligibility_assessment,                                        call_analyzed)
   schedule_senior_expert_callback)                                               │
            └────────────────────────▶ Aangan Backend & State Engine ◀────────────┘
                                       (eligibility.ts / state-manager.ts)
                                               │
                         ┌─────────────────────┴─────────────────────┐
                         ▼                                           ▼
            Senior Loan Expert Queue                    Loan Transfer Specialist Queue
              (`QUALIFIED_CALLBACK`)                       (`ROUTE_LOAN_TRANSFER`)
```

See [architecture.md](docs/architecture.md) and [conversation-flow.md](docs/conversation-flow.md) for the full sequence diagram, state transition table, and `P1`–`P8` priority hierarchy.

---

## 3. Technology Stack

| Layer | Technology / Choice | Location |
| :--- | :--- | :--- |
| **Voice AI & Telephony** | Retell AI (Single Prompt Agent, Multilingual ASR/TTS, Custom Tools, Webhooks) | [docs/retell-setup.md](docs/retell-setup.md) |
| **Prompt Architecture** | Modular Markdown prompts (`master-prompt`, `language-handling`, `edge-case-handling`) | [prompts/](prompts/master-prompt.md) |
| **Domain & Qualification Logic** | Pure TypeScript (zero runtime dependencies) | [src/types/customer.ts](src/types/customer.ts), [src/qualification/eligibility.ts](src/qualification/eligibility.ts), [src/qualification/state-manager.ts](src/qualification/state-manager.ts) |
| **Automated Testing** | Node.js `>=22.6.0` built-in `node:test`, `node:assert/strict`, and native TypeScript stripping | [package.json](package.json), [tests/](tests/eligibility.test.ts) |
| **Planned Backend & Persistence** | REST API service + PostgreSQL (Phase 2) | [docs/development-plan.md](docs/development-plan.md) |

---

## 4. Eligibility Rules

Strictly limited to the rules in [docs/eligibility-rules.md](docs/eligibility-rules.md) (no extra underwriting criteria):

- **Global Rule (`ROUTE_LOAN_TRANSFER`)**: Any mention of an existing loan on the property, EMI reduction / balance transfer request, or original documents held by an existing lender routes immediately to a **Loan Transfer Specialist**.
- **Q1 — Property Type**: `Residential`, `Commercial`, or `Industrial` eligible (`Agricultural` / `Other` → `DISQUALIFIED_PROPERTY_TYPE`).
- **Q2 — Property Ownership**: `Sole` or `Joint` eligible (third-party/non-owner → `DISQUALIFIED_OWNERSHIP`).
- **Q3 — Original Documents**: `Available` passes; held by existing lender → `ROUTE_LOAN_TRANSFER`; lost/unavailable → `DISQUALIFIED_NO_ORIGINAL_DOCS`.
- **Q4 — Required Loan Amount**: `≤ ₹75,00,000` (₹75 lakh) passes; `> ₹75 lakh` triggers negotiation (`NEGOTIATE_LOAN_AMOUNT`), disqualifying (`DISQUALIFIED_LOAN_AMOUNT`) only if customer declines adjustment.
- **Q5 — Employment & Bank Income**: `Salaried` or `Self-employed` **and** income received via `Bank Account` (`DISQUALIFIED_EMPLOYMENT_OR_INCOME` otherwise).
- **Q6 — Property Market Value**: Numeric estimate collected (`> 0`) with 1 clarification prompt if unsure (`INCOMPLETE_MARKET_VALUE` if uncollected; never fabricated).
- **Q7 — Loan Tenure**: `3–15` years inclusive; outside range triggers negotiation (`NEGOTIATE_TENURE`), disqualifying (`DISQUALIFIED_TENURE`) only if customer declines adjustment.

---

## 5. Setup Instructions

### Prerequisites
- **Node.js `>= 22.6.0`** (tested on `v26.13.1`, using native TypeScript stripping and `node:test` with zero external npm dependencies).

### Local Setup
```bash
git clone <GITHUB_REPOSITORY_URL>
cd Aangan_Capital_Voice_Agent
node --version
```
No `npm install` step is required for the core qualification engine and automated unit tests.

---

## 6. Retell Configuration Instructions

Follow [docs/retell-setup.md](docs/retell-setup.md) step-by-step to configure the Retell AI dashboard:
1. Create a **Single Prompt Agent** in Retell AI.
2. Select a professional Indian English/Hindi voice and tune speech/barge-in settings.
3. Configure English + Hindi ASR and boosted domain keywords.
4. Paste [prompts/master-prompt.md](prompts/master-prompt.md) (which links [prompts/language-handling.md](prompts/language-handling.md) and [prompts/edge-case-handling.md](prompts/edge-case-handling.md)).
5. Configure synthetic dynamic variables (`customer_id`, `customer_name`, `preferred_language`, `language_to_speak`, `campaign_id`).
6. Set the identity-verification opening message and `end_call` / silence / webhook settings.
7. Run manual English and Hindi test calls in Retell's Test interface and inspect transcripts/recordings in Call History.

---

## 7. Testing Instructions

### Automated Unit Tests (Offline TypeScript Logic)
Run the local eligibility and state-management unit tests:
```bash
npm test
```
Or invoke the test runner directly:
```bash
node --import ./tests/ts-loader.mjs --test tests/*.test.ts
```

### Manual Voice QA & Evaluation
- English & edge-case QA matrix: [tests/conversation-scenarios.md](tests/conversation-scenarios.md)
- Hindi & Hinglish QA scenarios: [tests/hindi-scenarios.md](tests/hindi-scenarios.md)
- Test results & review artifacts: [evaluation/test-results.md](evaluation/test-results.md), [evaluation/issues-and-improvements.md](evaluation/issues-and-improvements.md), [evaluation/sample-transcripts.md](evaluation/sample-transcripts.md), and [submission/final-submission.md](submission/final-submission.md).

> **Note**: `npm test` validates offline TypeScript rules and conversation state logic only. Live Retell AI telephony/LLM integration must be tested manually in the Retell dashboard.

---

## 8. Development Milestones

| Phase | Milestone | Status |
| :--- | :--- | :--- |
| **Phase 1** | Requirements, eligibility rules, architecture, conversation state machine, and Retell setup guide | Completed |
| **Core Qualification & Prompts** | TypeScript types, pure eligibility engine, conversation state manager, master/bilingual/edge-case prompts, and `16/16` passing unit tests | Completed |
| **QA & Submission Docs** | Conversation & Hindi scenario suites, engineering review, evaluation results, and submission template | Completed |
| **Phase 2–5** | Live Retell dashboard testing, backend REST API (`/api/retell/*`), PostgreSQL persistence, CRM dispatcher, and pilot rollout | Pending (see [docs/development-plan.md](docs/development-plan.md)) |
