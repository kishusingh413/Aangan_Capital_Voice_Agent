# Eligibility Rules — Loan Against Property (LAP)

This document defines the seven eligibility questions, strict validation rules, and routing outcomes for the Aangan Capital Voice Agent.

> [!IMPORTANT]
> Evaluation is strictly limited to the rules documented below. Do **not** apply or invent additional eligibility criteria (such as credit score cutoffs, minimum income amounts, LTV ratios, age limits, or geographic restrictions).

---

## Global Routing Rule (Evaluated Throughout the Call)

- **Existing Property Loan / EMI Reduction Check**:
  - **Condition**: The customer currently has an existing loan on the property **or** requests an EMI reduction / balance transfer / lower interest rate on an existing property loan.
  - **Action**: Stop standard new-LAP qualification (or mark as transfer intent) and route the customer to a **Loan Transfer Specialist**.
  - **Outcome Code**: `ROUTE_LOAN_TRANSFER`

---

## The Seven Eligibility Questions

| # | Question Topic | Collected Input | Business Rule | Failure Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **Property Type** | `Residential`, `Commercial`, `Industrial`, `Agricultural`, or `Other` | **Residential**, **Commercial**, and **Industrial** properties are eligible. **Agricultural** properties are **not eligible**. | `DISQUALIFIED_PROPERTY_TYPE` |
| **2** | **Property Ownership** | `Sole`, `Joint`, or `Other` | **Sole** and **Joint** ownership are eligible. | `DISQUALIFIED_OWNERSHIP` |
| **3** | **Original Property Documents** | `Available` (`Yes`) / `Not Available` (`No`) | **Original property documents must be available.** *(If documents are held by an existing lender due to an active property loan, apply `ROUTE_LOAN_TRANSFER`.)* | `DISQUALIFIED_NO_ORIGINAL_DOCS` |
| **4** | **Required Loan Amount** | Numeric amount in INR (₹) | **Maximum loan amount is ₹75 lakh** (`≤ ₹75,00,000`). If the customer asks for more than ₹75 lakh, inform them of the ₹75 lakh maximum cap; proceed only if they opt for `≤ ₹75 lakh`. | `DISQUALIFIED_LOAN_AMOUNT` |
| **5** | **Employment & Bank-Credited Income** | Employment type (`Salaried`, `Self-employed`, `Other`) + Income via bank (`Yes` / `No`) | **Salaried** and **Self-employed** customers are eligible, **and** income **must be received through a bank**. | `DISQUALIFIED_EMPLOYMENT_OR_INCOME` |
| **6** | **Property Market Value** | Numeric estimate in INR (₹) | **Market value must be collected** and recorded for specialist review. No minimum valuation threshold or LTV cap is applied by the voice agent. | `INCOMPLETE_MARKET_VALUE` *(prompt until collected)* |
| **7** | **Loan Tenure** | Tenure in years (integer/numeric) | **Loan tenure must be between 3 and 15 years** (inclusive). If outside 3–15 years, inform the customer of the allowed range; proceed only if they select a tenure within `3–15 years`. | `DISQUALIFIED_TENURE` |

---

## Question-by-Question Conversation & Validation Specification

### 1. Property Type
- **Prompt Goal**: Ask what type of property the customer is looking to pledge.
- **Validation**:
  - `Residential`, `Commercial`, `Industrial` → **Pass**, proceed.
  - `Agricultural` → **Disqualify** politely (`DISQUALIFIED_PROPERTY_TYPE`) and end call.

### 2. Property Ownership
- **Prompt Goal**: Ask whether the property is under sole ownership or joint ownership.
- **Validation**:
  - `Sole` or `Joint` → **Pass**, proceed.
  - Neither sole nor joint ownership (e.g., third-party/non-owner) → **Disqualify** (`DISQUALIFIED_OWNERSHIP`).

### 3. Original Property Documents
- **Prompt Goal**: Confirm whether the customer has the original property documents available.
- **Validation**:
  - `Yes` (original documents available) → **Pass**, proceed.
  - `No` because pledged with an existing property loan lender → **Route** to Loan Transfer Specialist (`ROUTE_LOAN_TRANSFER`).
  - `No` (original documents unavailable/lost/not held) → **Disqualify** (`DISQUALIFIED_NO_ORIGINAL_DOCS`).

### 4. Required Loan Amount
- **Prompt Goal**: Ask how much Loan Against Property the customer is looking for.
- **Validation**:
  - `amount <= 75,00,000` (₹75 lakh) → **Pass**, record amount and proceed.
  - `amount > 75,00,000` → Explain the ₹75 lakh maximum limit. If the customer agrees to ₹75 lakh or less, record the revised amount and **Pass**; otherwise **Disqualify** (`DISQUALIFIED_LOAN_AMOUNT`).

### 5. Employment Type & Bank-Credited Income
- **Prompt Goal**: Ask whether the customer is salaried or self-employed, and confirm that their income is received through a bank account.
- **Validation**:
  - (`Salaried` OR `Self-employed`) AND `income_via_bank == true` → **Pass**, proceed.
  - Any other employment status OR `income_via_bank == false` → **Disqualify** (`DISQUALIFIED_EMPLOYMENT_OR_INCOME`).

### 6. Property Market Value
- **Prompt Goal**: Ask for the estimated current market value of the property.
- **Validation**:
  - Numeric/clear valuation collected → Record value and **Pass**, proceed.
  - Customer refuses or cannot provide any estimate → Clarify once; if still uncollected, mark as `INCOMPLETE` rather than fabricating a number.

### 7. Loan Tenure
- **Prompt Goal**: Ask what repayment tenure (in years) the customer prefers.
- **Validation**:
  - `3 <= tenure_years <= 15` → **Pass**, record tenure.
  - `tenure_years < 3` or `tenure_years > 15` → Explain the 3 to 15 year tenure range. If the customer selects a value within 3–15 years, record it and **Pass**; otherwise **Disqualify** (`DISQUALIFIED_TENURE`).

---

## Final Decision & Handoff Outcomes

| Outcome | Trigger Condition | System Action |
| :--- | :--- | :--- |
| **`QUALIFIED_CALLBACK`** | All 7 rules satisfied and market value collected, with no existing property loan / EMI reduction redirect. | Confirm callback with customer and create a **Senior Loan Expert** callback task with full extracted payload. |
| **`ROUTE_LOAN_TRANSFER`** | Customer mentions an existing property loan or asks for EMI reduction at any point. | Route/transfer (or queue priority handoff) to a **Loan Transfer Specialist** with call context. |
| **`DISQUALIFIED_*`** | Customer fails any hard eligibility criterion (Rules 1–5 or 7). | Politely close the call, record the exact failure code, and suppress Senior Loan Expert callback. |
| **`INCOMPLETE`** | Call disconnected, customer unreachable, or customer requested a later callback before completing all questions. | Log last completed question and schedule retry per campaign policy. |
