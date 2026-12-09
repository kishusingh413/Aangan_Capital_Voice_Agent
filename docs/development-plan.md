# Development Plan — Aangan Capital Voice Agent

This roadmap breaks delivery into five sequential, verifiable phases from foundation setup to production rollout.

---

## Phase 1: Foundation, Contracts & Environment Setup

**Objective**: Align conversation design, data contracts, and Retell AI telephony prerequisites before writing service code.

### Key Deliverables
- Provision Retell AI account, API credentials, and outbound phone number / SIP trunk.
- Finalize voice script, pronunciation rules (e.g., INR lakh/crore, Aangan Capital), and call-closing templates.
- Define JSON schemas for:
  - Retell dynamic variables (`customer_id`, `customer_name`, `preferred_language`)
  - Mid-call tool payloads (`submit_eligibility_assessment`, `route_loan_transfer`, `schedule_senior_expert_callback`)
  - Post-call analysis extraction fields matching [eligibility-rules.md](eligibility-rules.md)
- Define PostgreSQL schema (`campaign_leads`, `calls`, `qualification_records`, `handoff_tasks`).

### Exit Criteria
- Approved JSON contracts and database schema.
- Test outbound call successfully placed from Retell AI dashboard to a test handset.

---

## Phase 2: Backend API, Rule Engine & Persistence

**Objective**: Implement deterministic eligibility evaluation, Retell tool endpoints, and signed webhook processing.

### Key Deliverables
- Scaffold backend REST service and PostgreSQL migrations.
- Implement deterministic rule evaluator covering all 7 eligibility rules and global loan-transfer detection without extra unapproved criteria.
- Implement Retell tool endpoints:
  - `/api/retell/tools/route-loan-transfer`
  - `/api/retell/tools/submit-eligibility`
  - `/api/retell/tools/schedule-callback`
- Implement signature-verified, idempotent `/api/retell/webhooks` handler (`call_started`, `call_ended`, `call_analyzed`).
- Build comprehensive unit tests covering:
  - All eligible/ineligible property types (Residential, Commercial, Industrial vs. Agricultural)
  - Sole & Joint ownership
  - Original document availability (and lender-held document redirect)
  - ₹75 lakh maximum cap boundary
  - Salaried / Self-employed + bank-credited income requirement
  - Market value collection
  - 3–15 year tenure boundaries (3, 15, <3, >15)
  - Existing loan / EMI reduction routing

### Exit Criteria
- 100% unit test pass rate on rule engine and webhook idempotency.
- Verified webhook signature validation and sub-500 ms tool response latency locally/in staging.

---

## Phase 3: Retell AI Agent Configuration & Dialogue Tuning

**Objective**: Build and refine the Retell conversational flow so the voice agent collects accurate inputs naturally and triggers tools reliably.

### Key Deliverables
- Configure Retell agent prompt / Conversation Flow, voice selection, interruption sensitivity, and ASR settings.
- Bind custom tool schemas to staging backend endpoints.
- Configure Retell post-call analysis fields as a secondary reconciliation check.
- Execute structured scenario testing across edge cases:
  - Mid-call mention of existing property loan or EMI reduction
  - Loan request above ₹75 lakh (negotiating down vs. declining)
  - Tenure outside 3–15 years (adjusting within range vs. declining)
  - Ambiguous numbers ("fifty lakhs", "half a crore", "ten years")
  - Early hang-ups and callback-later requests

### Exit Criteria
- All scripted and adversarial call simulations achieve accurate field extraction and correct routing decisions.

---

## Phase 4: CRM Integration & Outbound Campaign Dispatcher

**Objective**: Connect lead ingestion, calling-window/DND controls, and specialist callback queues.

### Key Deliverables
- Build outbound campaign dispatcher with:
  - DND / opt-out filtering
  - Regional calling-hour enforcement
  - Configurable concurrency pacing and retry backoff for unanswered calls
- Integrate handoff adapters:
  - **Senior Loan Expert Queue**: Push `QUALIFIED_CALLBACK` leads with full 7-field summary and transcript link.
  - **Loan Transfer Specialist Queue / Warm Transfer**: Push `ROUTE_LOAN_TRANSFER` leads immediately (or trigger Retell call transfer if live staffing is enabled).
- Add operational logging, metrics, and failure alerts (webhook errors, CRM sync failures).

### Exit Criteria
- End-to-end staging run from mock CRM lead feed -> live Retell test call -> PostgreSQL persistence -> specialist queue delivery.

---

## Phase 5: End-to-End UAT, Controlled Pilot & Production Launch

**Objective**: Validate real-world voice quality, extraction accuracy, and specialist SLA before scaling outbound volume.

### Key Deliverables
- Conduct UAT with Aangan Capital stakeholders reviewing call recordings, transcripts, and CRM dispositions.
- Launch limited pilot batch to existing customers under close monitoring.
- Review pilot metrics: connection rate, completion rate, tool-call accuracy, turn latency, and false disqualification rate.
- Tune prompts/ASR keywords based on pilot call recordings, then scale concurrency for full rollout.

### Exit Criteria
- Stakeholder sign-off on pilot accuracy, compliance disclosures, and specialist callback handoff SLA.
