# System Requirements — Aangan Capital Voice Agent

## 1. Functional Requirements

### FR-1: Outbound Campaign Dispatch
- **FR-1.1**: The system shall ingest an existing-customer target list (customer ID, name, phone number, language preference, campaign ID).
- **FR-1.2**: The system shall initiate outbound voice calls via the Retell AI Phone Call API, passing customer context as dynamic variables.
- **FR-1.3**: The system shall enforce DND/opt-out checks and configurable calling windows before dialing.

### FR-2: Conversational Qualification Flow
- **FR-2.1**: The Retell AI voice agent shall greet the customer, state the purpose of the call (Aangan Capital Loan Against Property offer up to ₹75 lakh), and confirm consent to proceed.
- **FR-2.2**: The agent shall ask all seven eligibility questions defined in [eligibility-rules.md](eligibility-rules.md) in a natural, conversational sequence.
- **FR-2.3**: The agent shall handle clarifications, repeat questions when speech is unclear, and normalize numeric values (e.g., lakh/crore amounts, years of tenure).
- **FR-2.4**: If the customer asks to be called back at a later time, the agent shall record a follow-up request and end the call politely.

### FR-3: Deterministic Eligibility Evaluation
- **FR-3.1**: The backend shall evaluate customer responses strictly against the business rules in [eligibility-rules.md](eligibility-rules.md) without applying unstated underwriting rules.
- **FR-3.2**: Hard disqualifications (agricultural property, missing original documents, non-bank income, ineligible employment, loan > ₹75 lakh without adjustment, or tenure outside 3–15 years without adjustment) shall terminate the qualification path politely and record the exact disqualification code.
- **FR-3.3**: The agent shall collect and persist the customer's stated property market value for all advancing calls.

### FR-4: Loan Transfer Specialist Routing
- **FR-4.1**: At any point in the conversation, if the customer mentions having an **existing property loan** or requests **EMI reduction**, the agent shall invoke the loan transfer routing tool.
- **FR-4.2**: The system shall either perform a live warm transfer (if configured and specialist available) or create an immediate priority routing ticket for a **Loan Transfer Specialist** with full conversation summary.

### FR-5: Senior Loan Expert Callback Scheduling
- **FR-5.1**: When all seven eligibility checks pass and market value is collected, the agent shall inform the customer they qualify for next steps and confirm a callback from a **Senior Loan Expert**.
- **FR-5.2**: The backend shall create a structured callback task in the CRM/expert queue containing all collected property, employment, valuation, loan amount, and tenure fields.

### FR-6: Call Persistence, Transcripts & Reporting
- **FR-6.1**: The backend shall ingest Retell `call_started`, `call_ended`, and `call_analyzed` webhooks.
- **FR-6.2**: Every call record shall store `call_id`, `customer_id`, call status, duration, transcript, recording URL, extracted answers, final outcome code, and handoff status.

---

## 2. Non-Functional Requirements

### NFR-1: Conversational Latency & Audio Quality
- End-to-end voice turn latency should target **< 1,000 ms** under normal network conditions using Retell AI's streaming ASR/LLM/TTS pipeline.
- Custom backend tool calls invoked mid-call (`evaluate_eligibility`, `route_loan_transfer`, `schedule_callback`) must respond within **300–500 ms** p95 so dialogue remains natural.

### NFR-2: Reliability & Idempotency
- Webhook handlers must verify Retell cryptographic signatures before processing payloads.
- Webhook and CRM sync operations must be idempotent keyed on Retell `call_id` to prevent duplicate callback tickets on retries.
- Transient CRM or database errors must use bounded retries with dead-letter logging.

### NFR-3: Security, Privacy & Compliance
- All API and webhook traffic must use HTTPS/TLS 1.2+.
- Customer PII and financial responses must be encrypted at rest and masked in application logs.
- Calls must respect regional telemarketing hours, DND registries, and opt-out requests ("do not call again").

### NFR-4: Observability & Auditability
- Every eligibility decision must be traceable to exact rule inputs and tool outputs (deterministic audit trail).
- System metrics shall track call connection rate, completion rate, qualification rate, transfer routing volume, p95 tool latency, and webhook error rate.

### NFR-5: Scalability & Maintainability
- Outbound call dispatch must support configurable concurrency limits to match Retell telephony capacity and Senior Loan Expert callback bandwidth.
- Prompt templates and rule thresholds (₹75 lakh cap, 3–15 year tenure) must be cleanly isolated in configuration/rule modules for testability.
