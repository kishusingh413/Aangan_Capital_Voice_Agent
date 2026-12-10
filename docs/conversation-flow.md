# Conversation Architecture & Flow — Aangan Capital Voice Agent

This document defines the end-to-end conversation architecture, state machine, condition priorities, slot-filling strategy, transition table, and outcome taxonomy for the **Aangan Capital Voice Agent** (built on **Retell AI**).

> [!IMPORTANT]
> All eligibility checks and routing conditions in this flow strictly follow [eligibility-rules.md](eligibility-rules.md). The voice agent must **never** invent additional underwriting criteria (such as credit score cutoffs, minimum income amounts, LTV ratios, age limits, or geographic restrictions), and must **never** advance to final qualification (`QUALIFIED_CALLBACK`) unless all seven eligibility checklist items are answered and verified as passing.

---

## 1. Core Architectural Principles

1. **Non-Linear Slot Filling with Ordered Follow-Up**:
   - The agent maintains a 7-item eligibility checklist in conversation memory (`Q1`–`Q7`).
   - Customers rarely speak in strict checklist order. Whenever a customer answers multiple questions in a single utterance or volunteers information out of order, the agent extracts and validates all provided fields immediately and marks them complete.
   - On subsequent turns, the agent asks **only the next unanswered (or partially answered) question**, never repeating already satisfied questions.
2. **Global Interrupt Handling**:
   - Opt-out requests, existing property loan / EMI reduction mentions, busy/callback requests, and hard disqualifications can occur at **any** turn and override the normal checklist loop according to a strict priority hierarchy.
3. **Fail-Fast Disqualification**:
   - As soon as a customer provides a confirmed hard-disqualifying answer (e.g., agricultural land, non-owner, lost original documents, ineligible employment, cash/non-bank income, or refusal to adjust loan amount/tenure within limits), qualification stops immediately. The agent does not waste the customer's time asking remaining checklist questions.
4. **Deterministic Backend Verification Gate**:
   - Conversational extraction happens in the Retell AI LLM layer, while final eligibility validation and specialist task creation are enforced deterministically by the Aangan Backend API (`submit_eligibility_assessment`, `route_loan_transfer`, `schedule_senior_expert_callback`).

---

## 2. Condition Priority Hierarchy

When multiple intents, rules, or interrupts appear in the same turn or customer utterance, the agent resolves them strictly in descending priority order (**P1** highest to **P8** lowest):

| Priority | Condition / Signal | Scope | Resolution Behavior |
| :--- | :--- | :--- | :--- |
| **P1** | **DND / Opt-Out / Wrong Person** | Global (any state) | Immediately stop pitching or questioning. If DND/opt-out, record `OPT_OUT_DND` and close politely. If wrong person is confirmed, record `WRONG_NUMBER` and close politely. |
| **P2** | **Existing Property Loan / EMI Reduction / Balance Transfer** | Global (any state after greeting) | Supersedes standard new-LAP qualification (including Q3 when original documents are held by an existing lender). Invoke `route_loan_transfer`, confirm transfer/specialist callback, and end with `ROUTE_LOAN_TRANSFER`. |
| **P3** | **Busy Customer / Later Callback Request** | Global (any state) | Do not push the offer or continue the checklist. Acknowledge politely, capture preferred callback time if stated, log `INCOMPLETE_CALLBACK_REQUESTED`, and end the call. |
| **P4** | **Offer Refusal / Not Interested** | Offer & early states | Respect the refusal without pressure (max one brief value clarification only if the customer sounds confused, never pushy). Close with `NOT_INTERESTED`. |
| **P5** | **Immediate Hard Disqualification** | Checklist (`Q1`–`Q5`, `Q7`) | Triggered by agricultural property, non-Sole/non-Joint ownership, missing original documents (not held by a lender), ineligible employment, non-bank income, or explicit refusal to accept cap/tenure rules. Terminate checklist immediately and close with `DISQUALIFIED_*`. |
| **P6** | **Negotiable Boundary Violation** | Checklist (`Q4`, `Q7`) | Loan amount `> ₹75,00,000` or tenure outside `3–15` years triggers inline negotiation before any disqualification. Only becomes P5 (`DISQUALIFIED_LOAN_AMOUNT` / `DISQUALIFIED_TENURE`) if the customer refuses to adjust within allowed bounds. |
| **P7** | **Multi-Slot & Out-of-Order Extraction** | Checklist (`Q1`–`Q7`) | Extract every valid answer present in the current utterance, normalize numeric values (lakhs/crores/years), update checklist state, and evaluate P5/P6 rules on all newly populated slots. |
| **P8** | **Ask Next Unanswered Question / Clarify Ambiguity** | Checklist (`Q1`–`Q7`) | If the utterance was unclear or answered only part of a composite question (e.g., employment type without bank-income confirmation), clarify that missing piece. Otherwise, ask the lowest-numbered unanswered checklist question. |

> [!NOTE]
> **Multi-Intent Tie-Breaker Example**: If a customer says *"I already have a loan on my agricultural land and want to reduce my EMI"*, **P2** takes precedence over **P5** because an existing property loan or EMI reduction request must always be routed to a **Loan Transfer Specialist** per [eligibility-rules.md](eligibility-rules.md). Conversely, if they say *"Don't ever call me again"*, **P1** overrides everything.

---

## 3. End-to-End Call Lifecycle Flowchart

```mermaid
flowchart TD
    Start(["Outbound Call Connected"]) --> Greet["GREETING_AND_IDENTITY_VERIFICATION: Greet customer and confirm identity"]

    Greet -->|"Wrong person or number"| WrongNum(["END: WRONG_NUMBER"])
    Greet -->|"Do Not Call / Opt-out"| OptOut(["END: OPT_OUT_DND"])
    Greet -->|"Busy / Ask for later callback"| BusyCB["HANDLE_CALLBACK_REQUEST: Note preferred time"]
    BusyCB --> EndCB(["END: INCOMPLETE_CALLBACK_REQUESTED"])
    Greet -->|"Call dropped / Unresponsive"| Dropped(["END: INCOMPLETE_DROPPED"])

    Greet -->|"Identity confirmed"| Offer["PRESENT_LAP_OFFER: Present Aangan Capital LAP offer up to 75 lakh"]

    Offer -->|"Do Not Call / Opt-out"| OptOut
    Offer -->|"Busy / Later callback"| BusyCB
    Offer -->|"Not interested / Refusal"| NotInt(["END: NOT_INTERESTED"])
    Offer -->|"Existing property loan or EMI reduction"| Transfer["LOAN_TRANSFER_ROUTING: Invoke route_loan_transfer"]
    Offer -->|"Interested / Agrees to proceed"| Checklist["ELIGIBILITY_COLLECTION_LOOP: Parse utterance for Q1-Q7 slots"]

    Checklist -->|"Global P1: Opt-out"| OptOut
    Checklist -->|"Global P2: Existing loan or EMI reduction"| Transfer
    Checklist -->|"Global P3: Busy / Later callback"| BusyCB
    Checklist -->|"Call dropped"| Dropped

    Checklist --> Extract["Extract and normalize all answered slots in utterance"]
    Extract --> Eval{"Evaluate newly filled slots"}

    Eval -->|"Hard fail: Q1 Agri, Q2 Other, Q3 Lost docs, Q5 Ineligible/Non-bank"| Disq["IMMEDIATE_DISQUALIFICATION: Explain politely without further questions"]
    Eval -->|"Q3 Docs held by existing lender"| Transfer
    Eval -->|"Q4 Amount > 75 lakh"| NegAmt["NEGOTIATE_LOAN_AMOUNT: Explain 75 lakh cap and ask to adjust"]
    Eval -->|"Q7 Tenure < 3 or > 15 years"| NegTen["NEGOTIATE_TENURE: Explain 3-15 year range and ask to adjust"]
    Eval -->|"Q6 Market value unclear or refused"| ClarifyMV["CLARIFY_MARKET_VALUE: Prompt once for rough estimate"]
    Eval -->|"No hard fail and unanswered slots remain"| AskNext["ASK_NEXT_UNANSWERED: Ask lowest-numbered unanswered item"]
    Eval -->|"All 7 slots answered and locally valid"| GateCheck{"Gatekeeper Check: All 7 slots filled and valid?"}

    NegAmt -->|"Customer accepts <= 75 lakh"| Eval
    NegAmt -->|"Customer insists on > 75 lakh"| Disq
    NegAmt -->|"Existing loan / Busy / Opt-out"| Checklist

    NegTen -->|"Customer accepts 3-15 years"| Eval
    NegTen -->|"Customer insists outside 3-15 years"| Disq
    NegTen -->|"Existing loan / Busy / Opt-out"| Checklist

    ClarifyMV -->|"Estimate provided"| Eval
    ClarifyMV -->|"Still refuses or cannot estimate"| IncMV(["END: INCOMPLETE_MARKET_VALUE"])

    AskNext -->|"Customer responds"| Checklist

    GateCheck -->|"No - missing or unconfirmed field"| AskNext
    GateCheck -->|"Yes - 7 of 7 complete"| BackendEval["BACKEND_ELIGIBILITY_VALIDATION: Call submit_eligibility_assessment"]

    BackendEval -->|"Backend returns ROUTE_LOAN_TRANSFER"| Transfer
    BackendEval -->|"Backend returns DISQUALIFIED_*"| Disq
    BackendEval -->|"Backend returns CAP/TENURE adjustment needed"| NegAmt
    BackendEval -->|"Backend returns PASS / QUALIFIED"| ScheduleCB["FINAL_QUALIFICATION_AND_CALLBACK: Call schedule_senior_expert_callback"]

    ScheduleCB --> EndQual(["END: QUALIFIED_CALLBACK"])
    Transfer --> EndTrans(["END: ROUTE_LOAN_TRANSFER"])
    Disq --> EndDisq(["END: DISQUALIFIED_*"])
```

---

## 4. Lifecycle Stages & Behavioral Specification

### 4.1 Greeting & Customer Identity Verification (`GREETING_AND_IDENTITY_VERIFICATION`)
- **Goal**: Confirm the person on the line is the target existing Aangan Capital customer (`customer_name`) before disclosing loan offer details.
- **Agent Behavior**:
  - Greet warmly in `preferred_language`: *"Hello, am I speaking with [Customer Name]? This is calling from Aangan Capital."*
  - If the speaker asks who is calling before confirming, clarify briefly (*"I'm calling from Aangan Capital regarding a pre-targeted Loan Against Property offer for [Customer Name]. May I confirm if I'm speaking with them?"*).
  - If someone else answers and says the customer is unavailable, treat as a busy/unavailable callback (`INCOMPLETE_CALLBACK_REQUESTED`) if they can relay a time, or close politely.
  - If confirmed wrong number / unknown person, apologize and terminate (`WRONG_NUMBER`).

### 4.2 Busy Customers & Callback Requests (`HANDLE_CALLBACK_REQUEST`)
- **Goal**: Respect the customer's time whenever they say they are busy, driving, in a meeting, or ask to talk later—at **any** stage of the call.
- **Agent Behavior**:
  - Do not attempt to "squeeze in just two quick questions."
  - Acknowledge immediately: *"No problem at all. Would you prefer I arrange a callback later today or tomorrow at a specific time?"*
  - Record any stated callback preference and the last completed checklist item so a follow-up attempt can resume cleanly.
  - End with `INCOMPLETE_CALLBACK_REQUESTED`.

### 4.3 Presenting the LAP Offer & Detecting Interest vs. Refusal (`PRESENT_LAP_OFFER`)
- **Goal**: Pitch the Loan Against Property offer clearly and check consent to proceed.
- **Agent Behavior**:
  - State: *"Thank you for confirming, [Customer Name]. As an existing Aangan Capital customer, we're reaching out with a Loan Against Property offer of up to ₹75 lakh. Would you like to check your eligibility in a quick two-minute chat?"*
  - **Interested / Neutral Questions** (*"Yes, tell me more"*, *"How does it work?"*, *"Sure"*): Transition to `ELIGIBILITY_COLLECTION_LOOP` (or answer a brief general question about the offer without inventing unapproved terms, then start Q1).
  - **Refusal** (*"Not interested"*, *"I don't need a loan"*): Confirm politely and close (`NOT_INTERESTED`). Never argue or use high-pressure sales tactics.
  - **Existing Loan / EMI Mention** (*"I already have a LAP"*, *"Can you reduce my current EMI?"*): Immediately trigger **P2** (`LOAN_TRANSFER_ROUTING`).

### 4.4 Detecting Existing Loans & Loan Transfer Requests (`LOAN_TRANSFER_ROUTING`)
- **Trigger Signals (Global)**:
  - Explicit mention of an active mortgage, Loan Against Property, or home loan on the same property (*"I already have a loan running on this property"*).
  - Requests for lower interest rates, balance transfer, or EMI reduction (*"Can I transfer my loan to reduce my EMI?"*).
  - Answering Q3 (`Original Property Documents`) by saying the originals are currently pledged with another bank/NBFC.
- **Agent Behavior**:
  - Invoke `route_loan_transfer` immediately with call context and reason.
  - Inform the customer: *"Since you already have an existing property loan [or are looking to reduce your EMI], our Loan Transfer Specialist can help you with balance transfer and lower-EMI options. I'm routing your request to a specialist who will connect with you shortly."*
  - Close as `ROUTE_LOAN_TRANSFER` (or complete warm SIP transfer if live specialist routing is enabled).
- **Clarification Edge Case**: If a customer mentions an unrelated loan (e.g., *"I have a car loan EMI"* or *"credit card bill"*) and it is ambiguous whether they mean a loan on the property or are requesting EMI reduction on a property loan, ask one clarifying question before triggering transfer routing.

### 4.5 Collecting the Seven Eligibility Checklist Items (`ELIGIBILITY_COLLECTION_LOOP`)

The agent tracks a structured checklist state object throughout the call:

| Slot ID | Checklist Item | State Values / Type | Validated Pass Rule |
| :--- | :--- | :--- | :--- |
| **`Q1`** | Property Type | `Residential \| Commercial \| Industrial \| Agricultural \| Other \| null` | In `{Residential, Commercial, Industrial}` |
| **`Q2`** | Property Ownership | `Sole \| Joint \| Other \| null` | In `{Sole, Joint}` |
| **`Q3`** | Original Property Documents | `Available \| Held_By_Existing_Lender \| Unavailable \| null` | `Available` *(Note: `Held_By_Existing_Lender` triggers `ROUTE_LOAN_TRANSFER`)* |
| **`Q4`** | Required Loan Amount | `number (INR) \| null` | `0 < amount <= 7,500,000` (₹75 lakh) |
| **`Q5a`** | Employment Type | `Salaried \| Self-employed \| Other \| null` | In `{Salaried, Self-employed}` |
| **`Q5b`** | Income Credited via Bank | `true \| false \| null` | `true` |
| **`Q6`** | Property Market Value | `number (INR) \| null` | Numeric estimate collected (`> 0`) |
| **`Q7`** | Preferred Loan Tenure | `number (years) \| null` | `3 <= tenure_years <= 15` |

> [!NOTE]
> `Q5` is a composite item (`Q5a` Employment Type + `Q5b` Income via Bank). Both sub-fields must be answered and pass. If the customer only answers one sub-field, the agent asks only for the missing sub-field.

#### Multi-Answer Extraction, Out-of-Order Handling & Unanswered-Only Prompting
- **Single-Turn Multi-Extraction**: After every customer utterance, the LLM extracts all explicitly stated slots into `Q1`–`Q7`.
  - *Example*: *"I own a commercial shop solely, need 50 lakhs for 10 years, and I'm self-employed."*
  - *State Update*: `Q1=Commercial`, `Q2=Sole`, `Q4=5000000`, `Q5a=Self-employed`, `Q7=10`.
  - *Remaining Unanswered*: `Q3`, `Q5b`, `Q6`.
- **Out-of-Order Acceptance**: If the customer jumps ahead (e.g., gives market value while answering property type), store `Q6` silently, acknowledge briefly, and continue with the next unanswered slot (`Q2`).
- **Ask Only Unanswered Questions**: On each turn, the agent computes `next_slot = first slot in [Q1, Q2, Q3, Q4, Q5a, Q5b, Q6, Q7] where value is null` (after checking P1–P6). Already populated and valid slots are never re-asked.
- **Normalization & Ambiguity**:
  - Convert Indian currency phrasing accurately (`"50 lakh"` → `5000000`, `"half a crore"` → `5000000`, `"1.2 Cr"` → `12000000`).
  - If the customer gives a range (e.g., *"40 to 50 lakh"* or *"around 1 to 1.2 crore"*), confirm the specific target figure before marking `Q4` as finalized, especially if the upper bound crosses ₹75 lakh.

### 4.6 Immediate Disqualification (`IMMEDIATE_DISQUALIFICATION`)
- If any populated slot violates a hard rule (and is not a negotiable `Q4`/`Q7` boundary):
  - `Q1 == Agricultural` (or non-eligible `Other`) → `DISQUALIFIED_PROPERTY_TYPE`
  - `Q2 == Other` (not Sole or Joint) → `DISQUALIFIED_OWNERSHIP`
  - `Q3 == Unavailable` (missing/lost/no originals, and not held by an existing lender) → `DISQUALIFIED_NO_ORIGINAL_DOCS`
  - `Q5a == Other` (e.g., unemployed, retired without eligible employment, homemaker) OR `Q5b == false` (cash-only / non-bank income) → `DISQUALIFIED_EMPLOYMENT_OR_INCOME`
- **Behavior**: Do **not** ask any remaining questions (`Q4`, `Q6`, `Q7`, etc.). Deliver a respectful, concise explanation of the specific criterion that could not be met, suppress any Senior Loan Expert callback, and close the call.

### 4.7 Loan Amount Negotiation (> ₹75 Lakh) & Tenure Adjustment
- **Loan Amount Negotiation (`NEGOTIATE_LOAN_AMOUNT`)**:
  - **Trigger**: `Q4 > 7,500,000` (₹75 lakh).
  - **Agent Prompt**: *"Our Loan Against Property offer has a maximum limit of ₹75 lakh. Would you like to proceed with a loan amount of ₹75 lakh or less?"*
  - **Outcomes**:
    - Customer agrees to ₹75 lakh or specifies a revised amount `<= ₹75,00,000` → Update `Q4` (e.g., `7500000`), mark `Q4` satisfied, and resume `ELIGIBILITY_COLLECTION_LOOP` for remaining unanswered slots.
    - Customer declines / insists on `> ₹75 lakh` → Immediately transition to `IMMEDIATE_DISQUALIFICATION` with `DISQUALIFIED_LOAN_AMOUNT`.
- **Tenure Boundary Adjustment (`NEGOTIATE_TENURE`)**:
  - **Trigger**: `Q7 < 3` or `Q7 > 15`.
  - **Agent Prompt**: *"Our Loan Against Property tenure ranges between 3 and 15 years. Would you be comfortable selecting a tenure within 3 to 15 years?"*
  - **Outcomes**:
    - Customer picks a valid tenure (`3–15` years) → Update `Q7`, mark satisfied, and proceed.
    - Customer declines → Immediately transition to `IMMEDIATE_DISQUALIFICATION` with `DISQUALIFIED_TENURE`.

### 4.8 Final Qualification Gate & Senior Loan Expert Callback (`FINAL_QUALIFICATION_AND_CALLBACK`)
- **Mandatory Pre-Condition (Hard Gate)**:
  - The agent **must verify** all 7 checklist items (`Q1`, `Q2`, `Q3`, `Q4`, `Q5a`, `Q5b`, `Q6`, `Q7`) are non-null and locally valid **before** calling `submit_eligibility_assessment`.
  - If `Q6` (market value) is still missing, the agent must prompt for it once more (`CLARIFY_MARKET_VALUE`); if the customer still refuses/cannot provide an estimate, the call ends as `INCOMPLETE_MARKET_VALUE` — **never** fabricate a valuation and **never** proceed to final qualification.
- **Backend Verification & Scheduling**:
  1. Call `submit_eligibility_assessment` with all 8 collected fields (`property_type`, `ownership_type`, `has_original_docs`, `loan_amount`, `employment_type`, `income_via_bank`, `market_value`, `tenure_years`).
  2. Only when the backend returns `QUALIFIED` / `PASS` does the agent call `schedule_senior_expert_callback`.
  3. Confirm with the customer: *"Great news, [Customer Name] — based on the details you shared, you qualify for the next steps for a ₹[Q4] Loan Against Property over [Q7] years. A Senior Loan Expert from Aangan Capital will call you back shortly to take this forward."*
  4. End with `QUALIFIED_CALLBACK`.

---

## 5. Conversation State Transition Table

| Current State | Trigger / Condition | Priority | Agent Action / Tool Call | Next State | Guardrail / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CALL_INITIATED` | Outbound call answered by recipient | — | Play greeting & ask to confirm `customer_name` | `GREETING_AND_IDENTITY_VERIFICATION` | Pass dynamic variables (`customer_id`, `customer_name`, `preferred_language`). |
| `CALL_INITIATED` | No answer / voicemail / immediate drop | — | Log call status via `call_ended` webhook | `END_INCOMPLETE_DROPPED` | Eligible for campaign retry policy. |
| `GREETING_AND_IDENTITY_VERIFICATION` | Confirmed wrong person / wrong number | P1 | Apologize and close call politely | `END_WRONG_NUMBER` | Do not disclose offer details to third party. |
| `GREETING_AND_IDENTITY_VERIFICATION` | Explicit DND / "do not call again" | P1 | Acknowledge opt-out, mark DND flag | `END_OPT_OUT_DND` | Suppress all future outbound retries. |
| `GREETING_AND_IDENTITY_VERIFICATION` | Customer is busy / asks for later call | P3 | Capture preferred callback time if given | `HANDLE_CALLBACK_REQUEST` | Do not push LAP pitch. |
| `GREETING_AND_IDENTITY_VERIFICATION` | Identity confirmed (`customer_name` matched) | — | Present LAP offer up to ₹75 lakh & ask consent | `PRESENT_LAP_OFFER` | Keep offer concise and voice-friendly. |
| `PRESENT_LAP_OFFER` | Explicit DND / opt-out | P1 | Acknowledge opt-out, close politely | `END_OPT_OUT_DND` | Suppress future calls. |
| `PRESENT_LAP_OFFER` | Mentions existing property loan / EMI reduction | P2 | Call `route_loan_transfer`, inform customer | `LOAN_TRANSFER_ROUTING` | Stops standard new-LAP path immediately. |
| `PRESENT_LAP_OFFER` | Busy / asks to call back later | P3 | Capture callback window & confirm | `HANDLE_CALLBACK_REQUEST` | Log stage as `PRESENT_LAP_OFFER`. |
| `PRESENT_LAP_OFFER` | Declines offer / not interested | P4 | Thank customer and close politely | `END_NOT_INTERESTED` | Max one gentle acknowledgment; no pressure. |
| `PRESENT_LAP_OFFER` | Expresses interest / agrees to proceed | — | Ask Q1 (or parse any slots already given) | `ELIGIBILITY_COLLECTION_LOOP` | If customer gave Q1–Q7 info while accepting, extract immediately (P7). |
| `HANDLE_CALLBACK_REQUEST` | Callback time captured or customer confirms hangup | P3 | Log preferred time + last completed slot | `END_CALLBACK_REQUESTED` | Webhook persists follow-up task. |
| `ELIGIBILITY_COLLECTION_LOOP` | Explicit DND / opt-out | P1 | Acknowledge opt-out, close politely | `END_OPT_OUT_DND` | Overrides all partially collected slots. |
| `ELIGIBILITY_COLLECTION_LOOP` | Mentions existing property loan / EMI reduction / lender-held docs (`Q3`) | P2 | Call `route_loan_transfer`, explain specialist handoff | `LOAN_TRANSFER_ROUTING` | Evaluates on every turn across Q1–Q7. |
| `ELIGIBILITY_COLLECTION_LOOP` | Busy / requests later callback | P3 | Acknowledge and capture callback time | `HANDLE_CALLBACK_REQUEST` | Save partial checklist progress. |
| `ELIGIBILITY_COLLECTION_LOOP` | Customer withdraws / not interested anymore | P4 | Thank customer and close politely | `END_NOT_INTERESTED` | Record partial answers for audit. |
| `ELIGIBILITY_COLLECTION_LOOP` | Hard fail on `Q1`, `Q2`, `Q3` (lost/no docs), or `Q5a`/`Q5b` | P5 | Stop checklist; explain reason politely | `IMMEDIATE_DISQUALIFICATION` | Do not ask remaining unanswered questions. |
| `ELIGIBILITY_COLLECTION_LOOP` | `Q4 > 7,500,000` (₹75 lakh) | P6 | Explain ₹75 lakh cap; ask if willing to adjust | `NEGOTIATE_LOAN_AMOUNT` | Do not disqualify before offering adjustment. |
| `ELIGIBILITY_COLLECTION_LOOP` | `Q7 < 3` or `Q7 > 15` years | P6 | Explain 3–15 year range; ask to pick valid tenure | `NEGOTIATE_TENURE` | Do not disqualify before offering adjustment. |
| `ELIGIBILITY_COLLECTION_LOOP` | Customer refuses/unsure on `Q6` (market value) | P8 | Clarify once that a rough estimate is sufficient | `CLARIFY_MARKET_VALUE` | Never invent or guess a property value. |
| `ELIGIBILITY_COLLECTION_LOOP` | Valid partial/out-of-order slots filled; `>0` slots still `null` | P7/P8 | Store extracted slots; ask next `null` slot only | `ELIGIBILITY_COLLECTION_LOOP` | Skip all already-populated valid slots. |
| `ELIGIBILITY_COLLECTION_LOOP` | All 7 checklist slots (`Q1`–`Q7`) populated & locally valid | — | Verify 7/7 completeness; call `submit_eligibility_assessment` | `BACKEND_ELIGIBILITY_VALIDATION` | Strict gate: blocked if any slot is `null`. |
| `NEGOTIATE_LOAN_AMOUNT` | Customer accepts `<= ₹75 lakh` | P6 | Update `Q4` (`<= 7500000`) | `ELIGIBILITY_COLLECTION_LOOP` | Resume next unanswered slot (or gate if 7/7 done). |
| `NEGOTIATE_LOAN_AMOUNT` | Customer declines / insists `> ₹75 lakh` | P5 | Explain max limit politely; stop checklist | `IMMEDIATE_DISQUALIFICATION` | Outcome code: `DISQUALIFIED_LOAN_AMOUNT`. |
| `NEGOTIATE_TENURE` | Customer selects `3–15` years | P6 | Update `Q7` (`3 <= Q7 <= 15`) | `ELIGIBILITY_COLLECTION_LOOP` | Resume next unanswered slot (or gate if 7/7 done). |
| `NEGOTIATE_TENURE` | Customer declines / insists outside `3–15` years | P5 | Explain tenure policy politely; stop checklist | `IMMEDIATE_DISQUALIFICATION` | Outcome code: `DISQUALIFIED_TENURE`. |
| `CLARIFY_MARKET_VALUE` | Customer provides numeric market value estimate | P7 | Store `Q6` | `ELIGIBILITY_COLLECTION_LOOP` | Resume next unanswered slot (usually `Q7` or gate). |
| `CLARIFY_MARKET_VALUE` | Customer still refuses or cannot provide any value | — | Explain specialist review requires an estimate; close | `END_INCOMPLETE_MARKET_VALUE` | Do not proceed to `BACKEND_ELIGIBILITY_VALIDATION`. |
| `BACKEND_ELIGIBILITY_VALIDATION` | Backend returns `PASS` / `QUALIFIED` | — | Call `schedule_senior_expert_callback`, confirm with user | `FINAL_QUALIFICATION_AND_CALLBACK` | Tool failure falls back to webhook reconciliation. |
| `BACKEND_ELIGIBILITY_VALIDATION` | Backend returns `ROUTE_LOAN_TRANSFER` | P2 | Call `route_loan_transfer`, inform customer | `LOAN_TRANSFER_ROUTING` | Ensures backend parity if LLM missed cue. |
| `BACKEND_ELIGIBILITY_VALIDATION` | Backend returns `DISQUALIFIED_*` | P5 | Explain disqualification reason politely | `IMMEDIATE_DISQUALIFICATION` | Exact backend failure code persisted. |
| `LOAN_TRANSFER_ROUTING` | Transfer queued or live warm transfer initiated | — | Confirm Loan Transfer Specialist follow-up | `END_LOAN_TRANSFER` | Suppress Senior Loan Expert callback. |
| `FINAL_QUALIFICATION_AND_CALLBACK` | Callback task created & confirmed to customer | — | Thank customer and close call | `END_QUALIFIED` | Outcome code: `QUALIFIED_CALLBACK`. |
| `IMMEDIATE_DISQUALIFICATION` | Polite closing statement delivered | — | Persist exact `DISQUALIFIED_*` code | `END_DISQUALIFIED` | Suppress Senior Loan Expert callback. |
| `ANY_ACTIVE_STATE` | Unexpected disconnect / silence timeout | — | Webhook records last completed slot | `END_INCOMPLETE_DROPPED` | Do not mark `QUALIFIED_CALLBACK`. |

---

## 6. Possible Conversation Outcomes

Every completed or terminated call maps to one deterministic outcome code grouped under the four campaign categories defined in [README.md](../README.md) and [eligibility-rules.md](eligibility-rules.md):

| Outcome Code | Campaign Category | Trigger Condition | Backend & CRM Action | Retry Eligible |
| :--- | :--- | :--- | :--- | :--- |
| **`QUALIFIED_CALLBACK`** | **Qualified** | All 7 checklist items answered (`Q1`–`Q7`), all rules satisfied, market value collected, and no existing property loan / EMI reduction redirect. | Persist 7-field payload + create **Senior Loan Expert** callback task. | No (handed off) |
| **`ROUTE_LOAN_TRANSFER`** | **Loan Transfer Routing** | Customer mentions an existing property loan, requests EMI reduction / balance transfer, or states original documents are held by an existing lender. | Trigger warm transfer or create priority **Loan Transfer Specialist** routing ticket with transcript summary. | No (handed off) |
| **`DISQUALIFIED_PROPERTY_TYPE`** | **Disqualified** | Property type is `Agricultural` or otherwise outside `Residential`, `Commercial`, `Industrial`. | Persist failure code; suppress Senior Loan Expert callback. | No |
| **`DISQUALIFIED_OWNERSHIP`** | **Disqualified** | Ownership is neither `Sole` nor `Joint` (e.g., third-party/non-owner). | Persist failure code; suppress Senior Loan Expert callback. | No |
| **`DISQUALIFIED_NO_ORIGINAL_DOCS`** | **Disqualified** | Original property documents are unavailable/lost (and **not** held by an existing lender). | Persist failure code; suppress Senior Loan Expert callback. | No |
| **`DISQUALIFIED_LOAN_AMOUNT`** | **Disqualified** | Customer requires `> ₹75 lakh` and declines to reduce request to `≤ ₹75 lakh`. | Persist failure code; suppress Senior Loan Expert callback. | No |
| **`DISQUALIFIED_EMPLOYMENT_OR_INCOME`** | **Disqualified** | Customer is neither `Salaried` nor `Self-employed`, **or** income is not credited through a bank account. | Persist failure code; suppress Senior Loan Expert callback. | No |
| **`DISQUALIFIED_TENURE`** | **Disqualified** | Customer requires tenure `< 3` or `> 15` years and declines to adjust within `3–15` years. | Persist failure code; suppress Senior Loan Expert callback. | No |
| **`INCOMPLETE_CALLBACK_REQUESTED`** | **Incomplete / Follow-up** | Customer is busy or asks to be called back at a later time before completing qualification. | Persist `last_completed_slot` + preferred callback timestamp; schedule campaign retry. | Yes (at requested time) |
| **`INCOMPLETE_MARKET_VALUE`** | **Incomplete / Follow-up** | Customer passes Rules 1–5 & 7 (or reaches Q6) but refuses/cannot provide any market value estimate after clarification. | Persist partial record; flag for campaign follow-up policy. | Policy-dependent |
| **`INCOMPLETE_DROPPED`** | **Incomplete / Follow-up** | Call unanswered, voicemail, network drop, or prolonged silence before reaching a terminal decision. | Persist call drop stage and partial answers via `call_ended` webhook. | Yes (per retry limit) |
| **`NOT_INTERESTED`** | **Incomplete / Follow-up** *(Closed Lost)* | Verified customer declines the LAP offer or exits voluntarily mid-call without disqualification. | Mark lead `NOT_INTERESTED` for current campaign; stop retries. | No |
| **`WRONG_NUMBER`** | **Incomplete / Follow-up** *(Invalid Contact)* | Recipient confirms they are not the target customer / wrong number. | Flag phone number invalid in CRM; stop retries. | No |
| **`OPT_OUT_DND`** | **Incomplete / Follow-up** *(Compliance Opt-Out)* | Customer explicitly requests not to be called again (DND/opt-out). | Set permanent DND/opt-out flag in CRM; block all outbound calls. | Never |

---

## 7. Example Conversations (Normal & Unexpected)

### Example 1: Normal Linear Conversation (`QUALIFIED_CALLBACK`)
*Tests sequential Q1–Q7 collection, backend validation, and Senior Loan Expert callback scheduling.*

- **Agent** (`GREETING_AND_IDENTITY_VERIFICATION`): Hello, am I speaking with Rajesh Sharma? This is calling from Aangan Capital.
- **Customer**: Yes, this is Rajesh speaking.
- **Agent** (`PRESENT_LAP_OFFER`): Thank you for confirming, Rajesh. As an existing Aangan Capital customer, we're reaching out with a Loan Against Property offer of up to ₹75 lakh. Would you like to check your eligibility in a quick two-minute chat?
- **Customer**: Sure, go ahead.
- **Agent** (`ELIGIBILITY_COLLECTION_LOOP` — Ask `Q1`): What type of property are you looking to pledge—residential, commercial, or industrial?
- **Customer**: It's a residential flat. → *[`Q1 = Residential`]*
- **Agent** (Ask `Q2`): Got it. Is the property under your sole ownership or joint ownership?
- **Customer**: Joint ownership with my wife. → *[`Q2 = Joint`]*
- **Agent** (Ask `Q3`): Do you have the original property documents available with you?
- **Customer**: Yes, I have all the originals at home. → *[`Q3 = Available`]*
- **Agent** (Ask `Q4`): How much loan amount are you looking for?
- **Customer**: Around 55 lakhs. → *[`Q4 = 5500000`]*
- **Agent** (Ask `Q5a` + `Q5b`): Are you salaried or self-employed, and is your income credited to a bank account?
- **Customer**: I'm salaried, and yes, salary comes directly into my bank account. → *[`Q5a = Salaried`, `Q5b = true`]*
- **Agent** (Ask `Q6`): What is the estimated current market value of the property?
- **Customer**: Roughly 1.1 crore. → *[`Q6 = 11000000`]*
- **Agent** (Ask `Q7`): Finally, what repayment tenure in years would you prefer?
- **Customer**: 12 years works for me. → *[`Q7 = 12`]*
- *[`BACKEND_ELIGIBILITY_VALIDATION`: Gate confirms 7/7 complete → calls `submit_eligibility_assessment` → returns `PASS` → calls `schedule_senior_expert_callback`]*
- **Agent** (`FINAL_QUALIFICATION_AND_CALLBACK`): Thank you, Rajesh. Based on what you've shared, you qualify for the next steps for a ₹55 lakh Loan Against Property over 12 years. A Senior Loan Expert from Aangan Capital will call you back shortly to help with the next steps. Have a great day! → **[Outcome: `QUALIFIED_CALLBACK`]**

---

### Example 2: Multi-Answer & Out-of-Order Utterances (`QUALIFIED_CALLBACK`)
*Tests extracting multiple answers from one utterance, accepting out-of-order inputs, and asking only unanswered questions.*

- **Agent** (`PRESENT_LAP_OFFER`): Hello Priya, thank you for confirming. As an existing Aangan Capital customer, we have a Loan Against Property offer of up to ₹75 lakh. Would you like to check your eligibility?
- **Customer**: Yes, actually I'm looking for 40 lakhs for 8 years against my commercial shop, which I own solely. My shop is worth about 90 lakhs.
  - *[`P7 Extraction`: `Q1 = Commercial`, `Q2 = Sole`, `Q4 = 4000000`, `Q6 = 9000000`, `Q7 = 8`]*
  - *[Unanswered remaining: `Q3`, `Q5a`, `Q5b`]*
- **Agent** (`ELIGIBILITY_COLLECTION_LOOP` — Skip `Q1`, `Q2`; ask `Q3`): Thank you for sharing those details, Priya—a ₹40 lakh loan for 8 years on your sole-owned commercial shop valued around ₹90 lakh is noted. Do you have the original property documents available with you?
- **Customer**: Yes, the original registry is with me. → *[`Q3 = Available`]*
- **Agent** (Skip `Q4`; ask `Q5a` + `Q5b`): Great. Are you salaried or self-employed, and do you receive your income through a bank account?
- **Customer**: I'm self-employed. → *[`Q5a = Self-employed`, `Q5b = null`]*
- **Agent** (Ask only missing sub-item `Q5b`): And is your business income received through a bank account?
- **Customer**: Yes, everything goes through my current account. → *[`Q5b = true`]*
- *[`BACKEND_ELIGIBILITY_VALIDATION`: Gate confirms 7/7 complete (`Q6` & `Q7` already captured out of order, not re-asked) → `submit_eligibility_assessment` (`PASS`) → `schedule_senior_expert_callback`]*
- **Agent** (`FINAL_QUALIFICATION_AND_CALLBACK`): Wonderful, Priya—you qualify for the next steps. A Senior Loan Expert from Aangan Capital will call you back shortly to guide you further. → **[Outcome: `QUALIFIED_CALLBACK`]**

---

### Example 3: Loan Amount Negotiation (> ₹75 Lakh) & Tenure Adjustment
*Tests negotiating amounts above ₹75 lakh and tenures outside 3–15 years without premature disqualification.*

- **Agent** (`ELIGIBILITY_COLLECTION_LOOP` — Ask `Q4`): How much Loan Against Property are you looking for?
- **Customer**: I need around 1 crore. → *[`Q4 = 10000000` > ₹75L → triggers P6 `NEGOTIATE_LOAN_AMOUNT`]*
- **Agent** (`NEGOTIATE_LOAN_AMOUNT`): Under this offer, our maximum loan limit is ₹75 lakh. Would you like to proceed with a loan amount of ₹75 lakh or less?
- **Customer**: Hmm, okay, ₹75 lakh works for me. → *[`Q4 = 7500000` (Valid) → resume loop]*
- **Agent** (Ask `Q5a` + `Q5b`): Got it, I've noted ₹75 lakh. Are you salaried or self-employed, and is your income credited to a bank account?
- **Customer**: Salaried, credited to my bank. Worth around 1.8 crore, and I want it for 20 years. → *[`Q5a = Salaried`, `Q5b = true`, `Q6 = 18000000`, `Q7 = 20` (> 15) → triggers P6 `NEGOTIATE_TENURE`]*
- **Agent** (`NEGOTIATE_TENURE`): Thank you. For repayment tenure, we offer between 3 and 15 years. Would you be comfortable choosing a tenure within 3 to 15 years, such as 15 years?
- **Customer**: Yes, 15 years is fine. → *[`Q7 = 15` (Valid)]*
- *[`BACKEND_ELIGIBILITY_VALIDATION`: 7/7 complete → `PASS` → `schedule_senior_expert_callback`]*
- **Agent** (`FINAL_QUALIFICATION_AND_CALLBACK`): Perfect—we've recorded ₹75 lakh for 15 years. You qualify for the next steps, and a Senior Loan Expert will call you back shortly. → **[Outcome: `QUALIFIED_CALLBACK`]**

> [!TIP]
> **Refusal Branch**: If at `NEGOTIATE_LOAN_AMOUNT` the customer had said *"No, I definitely need 1 crore, 75 lakh won't help"*, the agent immediately moves to `IMMEDIATE_DISQUALIFICATION` (`DISQUALIFIED_LOAN_AMOUNT`) without asking `Q5`–`Q7`.

---

### Example 4: Unexpected Mid-Call Existing Loan & EMI Reduction (`ROUTE_LOAN_TRANSFER`)
*Tests global P2 interrupt triggered mid-checklist when original documents are with an existing lender.*

- **Agent** (`ELIGIBILITY_COLLECTION_LOOP` — Ask `Q1`): What type of property are you looking to pledge?
- **Customer**: Residential house, jointly owned with my brother. → *[`Q1 = Residential`, `Q2 = Joint`]*
- **Agent** (Skip `Q2`; ask `Q3`): Thanks. Do you have the original property documents with you?
- **Customer**: No, they're with SBI right now because I already have a loan on this house. Actually, if your interest rate is lower, can you reduce my EMI?
  - *[`Q3 = Held_By_Existing_Lender` + explicit EMI reduction request → triggers **P2** `LOAN_TRANSFER_ROUTING`]*
- *[`route_loan_transfer` called with reason `"existing_property_loan_and_emi_reduction"`]*
- **Agent** (`LOAN_TRANSFER_ROUTING`): Since you already have an existing loan on this property and are looking to reduce your EMI, our Loan Transfer Specialist can help you with balance transfer options. I'm routing your request to a Loan Transfer Specialist who will connect with you shortly. Thank you for your time! → **[Outcome: `ROUTE_LOAN_TRANSFER`]**

---

### Example 5: Immediate Disqualification (`DISQUALIFIED_PROPERTY_TYPE` / `DISQUALIFIED_EMPLOYMENT_OR_INCOME`)
*Tests fail-fast P5 termination so no unnecessary questions are asked after a hard failure.*

**Scenario 5A — Agricultural Property (`Q1`):**
- **Agent** (`ELIGIBILITY_COLLECTION_LOOP` — Ask `Q1`): What type of property are you looking to pledge—residential, commercial, or industrial?
- **Customer**: It's agricultural farmland near Nashik, worth about 80 lakhs. → *[`Q1 = Agricultural` (P5 Hard Fail), `Q6 = 8000000`]*
- **Agent** (`IMMEDIATE_DISQUALIFICATION`): Thank you for letting me know. At this time, our Loan Against Property offer applies only to residential, commercial, or industrial properties, and does not cover agricultural land. I appreciate your time today—have a good day! → **[Outcome: `DISQUALIFIED_PROPERTY_TYPE`]**

**Scenario 5B — Non-Bank Income (`Q5b`):**
- **Agent** (Ask `Q5a` + `Q5b`): Are you salaried or self-employed, and do you receive your income through a bank account?
- **Customer**: I run a small shop, self-employed, but all my earnings are in cash—I don't take business income in a bank account. → *[`Q5a = Self-employed`, `Q5b = false` (P5 Hard Fail)]*
- **Agent** (`IMMEDIATE_DISQUALIFICATION`): Thank you for sharing that. Because this offer requires income to be received through a bank account, we won't be able to proceed further at this time. Thank you for speaking with Aangan Capital today! → **[Outcome: `DISQUALIFIED_EMPLOYMENT_OR_INCOME`]**

---

### Example 6: Busy Customer & Callback Request (`INCOMPLETE_CALLBACK_REQUESTED`)
*Tests global P3 interrupt when the customer is unavailable during the call.*

- **Agent** (`PRESENT_LAP_OFFER`): Hello Vikram, thank you for confirming. As an existing Aangan Capital customer, we're reaching out with a Loan Against Property offer of up to ₹75 lakh. Would you like to check your eligibility?
- **Customer**: Listen, I'm driving right now and heading into a meeting. Can you call me back after 6 PM?
  - *[Triggers **P3** `HANDLE_CALLBACK_REQUEST`]*
- **Agent** (`HANDLE_CALLBACK_REQUEST`): Of course, Vikram—drive safely! I've noted your request for a callback after 6 PM. Thank you, and we'll speak with you then. → **[Outcome: `INCOMPLETE_CALLBACK_REQUESTED`]**

---

### Example 7: Wrong Person / Offer Refusal / Uncollected Market Value
*Tests edge cases around identity mismatch, polite refusal, and refusing to fabricate `Q6`.*

- **Scenario 7A — Wrong Number (`WRONG_NUMBER`)**:
  - **Agent**: Hello, am I speaking with Meera Nair? This is calling from Aangan Capital.
  - **Customer**: No, you've got the wrong number. Nobody named Meera lives here.
  - **Agent**: I apologize for the inconvenience. I'll update our records right away. Have a nice day! → **[Outcome: `WRONG_NUMBER`]**
- **Scenario 7B — Market Value Refusal (`INCOMPLETE_MARKET_VALUE`)**:
  - *(Q1–Q5 and Q7 passed; `Q6` unanswered)*
  - **Agent** (Ask `Q6`): Could you share an estimated current market value for your property?
  - **Customer**: I really have no idea, I don't want to guess a number.
  - **Agent** (`CLARIFY_MARKET_VALUE`): No problem—even an approximate ballpark figure helps our specialist team review your request. Would you have a rough estimate in mind?
  - **Customer**: No, I can't give any figure right now.
  - **Agent**: Understood. Since we need a property valuation estimate to complete the eligibility check, I'll mark this as pending for now. Thank you for your time today! → **[Outcome: `INCOMPLETE_MARKET_VALUE`]**
