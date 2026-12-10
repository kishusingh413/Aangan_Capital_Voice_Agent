# Aangan Capital Voice Agent

An AI-powered outbound voice agent built on **Retell AI** that contacts existing Aangan Capital customers and qualifies them for a **Loan Against Property (LAP)** offer of up to **₹75 lakh**.

---

## Project Overview

Aangan Capital wants to proactively reach existing customers with a pre-targeted Loan Against Property offer. Manual outbound calling does not scale cleanly for initial screening, whereas a conversational AI voice agent can conduct natural qualification calls, evaluate eligibility deterministically, route refinance/EMI-reduction inquiries to specialists, and schedule callbacks for qualified leads.

## Objectives

- Automate outbound qualification calls to existing Aangan Capital customers via Retell AI.
- Collect property, ownership, document, income, valuation, loan amount, and tenure details through a structured 7-question conversation.
- Enforce exact business eligibility rules without introducing unapproved underwriting logic.
- Route customers with existing property loans or EMI reduction requests to a **Loan Transfer Specialist**.
- Schedule a callback from a **Senior Loan Expert** for every qualified customer.
- Persist structured qualification outcomes, transcripts, and call metadata for CRM handoff and auditability.

## Scope

### In Scope
- Outbound AI voice calling using Retell AI telephony and conversational orchestration.
- Execution of the 7 LAP eligibility questions and data-collection rules.
- Real-time detection and routing for existing property loans or EMI reduction requests.
- Backend webhook and custom-function API for deterministic rule validation, database persistence, and CRM/callback dispatch.
- Call outcome classification (`Qualified`, `Loan Transfer Routing`, `Disqualified`, `Incomplete / Follow-up`).

### Out of Scope
- Credit bureau (CIBIL) pulls, financial underwriting, or LTV ratio calculation.
- Property valuation verification, legal/technical due diligence, or document upload portals.
- Loan sanctioning, agreement execution, or disbursement workflows.
- Inbound general customer support outside the LAP campaign.

## Technology Choices

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Voice AI & Telephony** | **Retell AI** | Low-latency streaming ASR/TTS, turn-taking, telephony/SIP support, custom function calling, and post-call webhooks. |
| **Dialogue & Tool Logic** | **Retell LLM / Conversation Flow + Custom Functions** | Combines natural voice handling with deterministic backend rule checks for eligibility and routing. |
| **Backend Service** | **REST API Service (Node.js/TypeScript or Python/FastAPI)** | Exposes tool endpoints for mid-call validation and receives signed Retell webhooks for persistence and CRM sync. |
| **Database** | **PostgreSQL** | Stores customer campaign state, structured qualification responses, audit trails, and idempotent webhook logs. |
| **CRM / Specialist Handoff** | **Webhook / CRM API Integration** | Dispatches qualified leads to Senior Loan Experts and transfer requests to Loan Transfer Specialists. |

## Documentation

1. [Requirements](docs/requirements.md) – Functional and non-functional requirements.
2. [Eligibility Rules](docs/eligibility-rules.md) – All seven eligibility questions, business rules, and routing logic.
3. [System Architecture](docs/architecture.md) – Proposed Retell AI architecture, components, and call sequence.
4. [Conversation Flow](docs/conversation-flow.md) – End-to-end call lifecycle, condition priorities, state transition table, outcomes, and example dialogues.
5. [Development Plan](docs/development-plan.md) – Phased implementation roadmap.
