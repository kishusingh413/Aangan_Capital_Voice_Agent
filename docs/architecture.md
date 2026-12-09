# Proposed System Architecture — Aangan Capital Voice Agent

## 1. Architecture Overview

The system separates **real-time voice interaction** (managed by **Retell AI**) from **deterministic business rule evaluation, persistence, and CRM dispatch** (managed by the **Aangan Backend Service**).

- **Retell AI** handles telephony/SIP connectivity, speech recognition (ASR), interruption handling, turn-taking, conversational LLM orchestration, and speech synthesis (TTS).
- **Aangan Backend Service** exposes low-latency custom function endpoints invoked by the Retell agent mid-call, plus signed webhook endpoints for post-call persistence and specialist handoffs.

```mermaid
flowchart TD
    CRM["Existing Customer CRM / Lead Feed"] --> Dispatcher["Campaign Dispatcher"]
    Dispatcher -->|"Create Phone Call API"| Retell["Retell AI Platform (Telephony + ASR + LLM + TTS)"]
    Retell <-->|"PSTN / SIP Voice Call"| Customer["Existing Customer"]
    Retell -->|"Mid-Call Custom Functions"| Backend["Aangan Backend API"]
    Retell -->|"Signed Webhooks (call_ended / call_analyzed)"| Backend
    Backend --> DB[("PostgreSQL (Calls, Answers, Audit Log)")]
    Backend -->|"Qualified Lead"| ExpertQueue["Senior Loan Expert Callback Queue"]
    Backend -->|"Existing Loan / EMI Reduction"| TransferQueue["Loan Transfer Specialist Queue"]
```

---

## 2. Core Components

### 2.1 Campaign Dispatcher
- Polls or receives batches of eligible existing customers from Aangan Capital's CRM.
- Checks calling window rules, DND/opt-out flags, and retry limits.
- Calls Retell's `create-phone-call` endpoint with `from_number`, `to_number`, `agent_id`, and `retell_llm_dynamic_variables` (e.g., `customer_name`, `customer_id`, `preferred_language`).

### 2.2 Retell AI Voice Agent
- Configured with a structured system prompt / Retell Conversation Flow aligned to the 7 eligibility questions in [eligibility-rules.md](eligibility-rules.md).
- Uses **Custom Functions (Tools)** rather than relying purely on prompt text for final decisions:
  - `check_and_route_loan_transfer`: Triggered immediately if the customer mentions an existing property loan or requests EMI reduction.
  - `submit_eligibility_assessment`: Sends collected fields (`property_type`, `ownership_type`, `has_original_docs`, `loan_amount`, `employment_type`, `income_via_bank`, `market_value`, `tenure_years`) to the backend for deterministic validation.
  - `schedule_senior_expert_callback`: Triggered after a passing eligibility check to register the Senior Loan Expert callback.

### 2.3 Aangan Backend API
- **Tool Endpoints (`/api/retell/tools/*`)**:
  - Validates Retell request signatures and enforces deterministic rules in code.
  - Returns concise structured instructions/status back to the Retell LLM (e.g., `PASS`, `CAP_EXCEEDED_OFFER_75L`, `DISQUALIFIED_PROPERTY_TYPE`, `ROUTE_LOAN_TRANSFER`).
- **Webhook Receiver (`/api/retell/webhooks`)**:
  - Processes `call_started`, `call_ended`, and `call_analyzed` events idempotently using `call_id`.
  - Stores full transcripts, recording links, call duration, and final disposition in PostgreSQL.
  - Synchronizes outcomes to the CRM queues if not already dispatched during the call.

### 2.4 Data Store & Specialist Queues
- **PostgreSQL Tables (Logical)**:
  - `campaigns` & `campaign_leads`: Customer contact state, attempt counts, opt-out status.
  - `calls`: Retell `call_id`, timestamps, status, transcript, recording URL, outcome code.
  - `qualification_records`: Structured values for all 7 eligibility fields and deterministic rule evaluation results.
  - `handoff_tasks`: Dispatched tasks for **Senior Loan Experts** (`QUALIFIED_CALLBACK`) and **Loan Transfer Specialists** (`ROUTE_LOAN_TRANSFER`).

---

## 3. End-to-End Call Sequence

```mermaid
sequenceDiagram
    participant D as Campaign Dispatcher
    participant R as Retell AI Agent
    participant C as Customer
    participant B as Backend API
    participant Q as CRM / Specialist Queues

    D->>R: Initiate outbound call (customer context)
    R->>C: Greet, state LAP offer up to 75 lakh, confirm consent
    loop Eligibility Questions 1 to 7
        R->>C: Ask next eligibility question
        C-->>R: Customer response
        alt Existing property loan or EMI reduction mentioned
            R->>B: POST /tools/route-loan-transfer
            B->>Q: Create Loan Transfer Specialist handoff
            B-->>R: Transfer confirmed / queued
            R->>C: Inform customer a Loan Transfer Specialist will connect
        end
    end
    R->>B: POST /tools/submit-eligibility
    B-->>R: Deterministic outcome (QUALIFIED or DISQUALIFIED_*)
    alt Qualified
        R->>B: POST /tools/schedule-callback
        B->>Q: Create Senior Loan Expert callback task
        R->>C: Confirm Senior Loan Expert callback and close politely
    else Disqualified
        R->>C: Explain politely and close call
    end
    R->>B: Webhook call_ended & call_analyzed
    B->>B: Verify signature, persist transcript & audit record
```

---

## 4. Integration & Security Considerations

- **Webhook & Tool Authentication**: Verify `x-retell-signature` headers on every inbound request from Retell AI.
- **Fallback Handoff Safety**: If a mid-call tool request times out, the `call_analyzed` webhook acts as a reconciliation safety net so no qualified lead or loan transfer request is dropped.
- **Warm Transfer vs. Callback Queue**: For `ROUTE_LOAN_TRANSFER`, Retell supports SIP/call transfer (`transfer_call` tool) if live Loan Transfer Specialists are staffed; otherwise, the backend creates an immediate priority callback task in the specialist queue.
- **Data Minimization**: Pass only required customer identifiers in Retell dynamic variables; avoid exposing sensitive account balances unless needed for greeting/verification.
