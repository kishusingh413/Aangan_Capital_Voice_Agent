# Retell AI Agent Setup & Functional Testing Guide — Aangan Capital Voice Agent

This guide provides step-by-step instructions to configure, test, and inspect the **Aangan Capital Loan Against Property (LAP) Voice Agent** inside the **Retell AI** dashboard.

> [!IMPORTANT]
> **Testing Scope Distinction**:
> - **Local Automated Tests (`npm test`)** verify only our local, offline TypeScript eligibility engine ([eligibility.ts](../src/qualification/eligibility.ts)) and conversation state manager ([state-manager.ts](../src/qualification/state-manager.ts)) using synthetic fixtures.
> - **Retell AI Voice-Agent Testing** (Steps 8–9 below) tests live LLM dialogue, ASR, TTS, dynamic variables, and end-call / webhook behavior in Retell's dashboard. **Live Retell AI integration has not been executed automatically in this repository** and must be verified manually in your Retell workspace after configuring your agent and backend endpoints.

> [!CAUTION]
> **Security & Privacy**: Never paste live Retell API keys, webhook signing secrets, or real customer PII into prompts, docs, or version-controlled files. Use placeholders (such as `<RETELL_API_KEY>`) and synthetic test fixtures only.

---

## 1. Create a Single Prompt Agent
1. Sign in to your **Retell AI Dashboard** and open **Agents** → **Create Agent**.
2. Select **Single Prompt Agent** (recommended for natural non-linear slot filling across `Q1`–`Q7` and global `P1`–`P8` interrupts).
3. Name the agent clearly (e.g., `Aangan Capital — LAP Outbound Qualification Agent`).
4. Select a low-latency conversational LLM supported by your Retell workspace and set **Temperature** low (e.g., `0.1–0.2`) so number normalization, enum adherence, and rule boundaries remain deterministic.

---

## 2. Configure the Professional Voice
1. Under **Voice & Speech**, select a warm, clear, polite **Indian English / Hindi-capable professional voice** (neutral pace, crisp pronunciation of Indian currency terms like *"lakh"* and *"crore"*).
2. Tune **Speech Settings** for outbound financial calls:
   - **Voice Speed**: `0.95–1.0` (measured, trustworthy pace; never rushed).
   - **Responsiveness / Interruption Sensitivity**: Enable **barge-in / interruption handling** at moderate sensitivity so callers can interrupt or answer multiple questions early without cutting off mid-word on brief background noise.
   - **Backchanneling**: Keep minimal or disabled if it overlaps short numeric answers (`"50 lakh"`, `"10 years"`).
   - **Ambient Noise / Denoising**: Enable telephony noise suppression for callers driving or in busy environments.

---

## 3. Configure English and Hindi Behavior
1. Under **Language / ASR Settings**, configure **Multilingual (English + Hindi)** recognition so the ASR accurately transcribes Indian English, Devanagari/Hindi, and Hinglish code-switched utterances.
2. Add **Boosted Keywords / Custom Vocabulary** (if supported in your Retell plan) for terms prone to ASR errors:
   - `Aangan Capital`, `Loan Against Property`, `lakh`, `lakhs`, `crore`, `residency` / `residential`, `commercial`, `industrial`, `agricultural`, `sole ownership`, `joint ownership`, `registry`, `bank account`, `EMI`, `balance transfer`.
3. Enforce `{{language_to_speak}}` consistency:
   - Pass `language_to_speak` (`en`, `hi`, or `hinglish`) as a dynamic variable per call.
   - Follow the natural Hindi, Hinglish, and Indian English rules in [language-handling.md](../prompts/language-handling.md) so the agent avoids literal English-to-Hindi translations and never flips languages mid-call unless the customer explicitly asks to switch.

---

## 4. Insert the Master System Prompt
Paste the consolidated master system prompt from [master-prompt.md](../prompts/master-prompt.md) into Retell's **System Prompt** editor. It already combines the repository specifications without duplicating long reference tables:

1. **Role & Offer Scope**: Existing-customer outbound LAP screening up to **₹75 lakh**, strictly enforcing the 7 questions and global loan transfer rule in [eligibility-rules.md](./eligibility-rules.md) with **zero invented criteria** (no CIBIL, LTV, age, minimum income, or geo cutoffs).
2. **State Flow & Priority Hierarchy (`P1`–`P8`)**: Follow [conversation-flow.md](./conversation-flow.md) for non-linear multi-slot extraction, asking only unanswered questions, ₹75 lakh negotiation, 3–15 year tenure adjustment, and 1-retry market value clarification.
3. **Bilingual Reference Directive**: Include the concise language directive from [language-handling.md](../prompts/language-handling.md#L9-L19) referencing `{{language_to_speak}}` and Indian currency/property normalization.
4. **Edge-Case Directive**: Include the guardrails from [edge-case-handling.md](../prompts/edge-case-handling.md) (clarify contradictory/unclear/ASR-garbled answers, bare `"plot"`, unqualified `"no originals"`, unrelated loans, and mixed cash + bank income before rejecting).
5. **Custom Tool Bindings** *(when backend is deployed)*: Bind the three custom functions documented in [architecture.md](./architecture.md):
   - `route_loan_transfer`
   - `submit_eligibility_assessment`
   - `schedule_senior_expert_callback`
   *(For initial prompt-only dashboard testing prior to backend deployment, instruct the agent to summarize the structured outcome cleanly before ending the call.)*

---

## 5. Configure Dynamic Variables
In Retell's **Dynamic Variables** panel (used both in dashboard test runs and via the `create-phone-call` API `retell_llm_dynamic_variables` field), define placeholder defaults with **synthetic test values only**:

| Variable | Purpose | Synthetic Test Placeholder |
| :--- | :--- | :--- |
| `customer_id` | CRM lead identifier for backend & webhook correlation | `CUST_TEST_001` |
| `customer_name` | Verified customer name used in greeting | `Aarav Mehta` |
| `preferred_language` | CRM language preference (`en`, `hi`, `hinglish`) | `en` |
| `language_to_speak` | Active spoken language enforced by the prompt | `en` |
| `campaign_id` | Outbound campaign identifier | `CAMP_LAP_TEST` |

> [!NOTE]
> Never embed phone numbers, account numbers, or real customer names inside the default dashboard variable presets.

---

## 6. Configure the Opening Message
Set **Begin Message** (Agent speaks first on outbound pickup) to greet politely and verify identity before disclosing LAP offer details (`GREETING_AND_IDENTITY_VERIFICATION`):

- **Dynamic English / Multilingual Template**:
  - For `en`: *"Hello, am I speaking with {{customer_name}}? This is calling from Aangan Capital."*
  - For `hi` / `hinglish` (or via LLM-generated first message conditioned on `{{language_to_speak}}`): *"नमस्ते, क्या मेरी बात {{customer_name}} जी से हो रही है? मैं आँगन कैपिटल से बात कर रहा हूँ।"*
- Keep the opening message short so identity is confirmed before presenting the ₹75 lakh LAP offer. If the respondent is `wrong_person` or requests DND, close immediately without pitching.

---

## 7. Configure Call Ending Behavior
1. **Enable the `end_call` Built-in Tool** in Retell so the agent terminates cleanly immediately after delivering the final closing statement for any terminal outcome:
   - `QUALIFIED_CALLBACK`
   - `ROUTE_LOAN_TRANSFER` *(or `transfer_call` SIP warm transfer if live specialists are staffed)*
   - `DISQUALIFIED_*` (immediate polite exit without remaining questions)
   - `INCOMPLETE_CALLBACK_REQUESTED`
   - `INCOMPLETE_MARKET_VALUE`
   - `NOT_INTERESTED`, `WRONG_NUMBER`, `OPT_OUT_DND`
2. **Silence & Max Duration Guardrails**:
   - **End Call on Silence**: `15–20 seconds` (after one gentle *"Are you still there?"* / *"क्या आप लाइन पर हैं?"* check).
   - **Max Call Duration**: `5–7 minutes` (sufficient for bilingual Q1–Q7 collection + clarification).
   - **Voicemail Detection**: Enable voicemail detection on outbound campaigns to hang up cleanly and log `INCOMPLETE_DROPPED` for retry policy.
3. **Post-Call Webhooks & Analysis** *(for backend integration)*:
   - Configure your signed webhook URL (`https://<your-backend-domain>/api/retell/webhooks`) using `<RETELL_API_KEY>` / webhook secret stored strictly in environment variables (never in git).
   - Add **Post-Call Analysis** extraction fields matching the 8 checklist slots (`property_type`, `ownership_type`, `has_original_docs`, `loan_amount`, `employment_type`, `income_via_bank`, `market_value`, `tenure_years`), `loan_transfer_requested`, and `outcome_code`.

---

## 8. Test the Agent Through Retell's Test Interface
1. Open your agent in the **Retell AI Dashboard** and click **Test** (**Test Web Call** for live microphone ASR/TTS testing, or **Test LLM / Chat** for fast prompt-only simulation).
2. Enter synthetic dynamic variable values (e.g., `customer_name = "Aarav Mehta"`, `language_to_speak = "en"` or `"hi"`).
3. Run manual test calls covering both [conversation-scenarios.md](../tests/conversation-scenarios.md) and [hindi-scenarios.md](../tests/hindi-scenarios.md), verifying at minimum:
   - Linear qualified flow (`Q1`–`Q7` → `QUALIFIED_CALLBACK`).
   - Multi-answer and out-of-order utterances (e.g., `Q1` + `Q2` + `Q4` in one sentence; verify skipped questions).
   - Mid-call correction (changing property type or loan amount).
   - `> ₹75 lakh` negotiation (accepting ₹75 lakh vs. insisting on `> ₹75 lakh`).
   - Existing property loan / EMI reduction routing (`ROUTE_LOAN_TRANSFER`).
   - Mixed cash + bank income clarification and `"no original docs"` disambiguation.
   - Hindi / Hinglish natural phrasing, `पौने करोड़` / `सवा करोड़`, and noisy/unclear speech recovery.
   - Busy callback (`INCOMPLETE_CALLBACK_REQUESTED`), wrong number (`WRONG_NUMBER`), and DND (`OPT_OUT_DND`).

---

## 9. Access Call Logs, Transcripts and Recordings
1. In the **Retell AI Dashboard**, navigate to **Call History** (or **Logs / Analytics**).
2. Filter by **Agent**, **Date Range**, or **Disconnection Reason** to inspect any test or pilot call.
3. Click an individual `call_id` entry to review:
   - **Full Diarized Transcript**: Check turn-by-turn ASR accuracy (especially Hindi/Hinglish numbers like `50 lakh`, `75 lakh`, `1.25 crore`) and verify the agent stayed consistent with `language_to_speak`.
   - **Audio Recording**: Listen for voice naturalness, pronunciation of Indian terms, interruption/barge-in smoothness, and turn latency.
   - **Tool Calls & Dynamic Variables**: Confirm dynamic variables were injected properly and custom tools / `end_call` fired at the right step.
   - **Post-Call Analysis & Latency Metrics**: Verify extracted fields match [eligibility-rules.md](./eligibility-rules.md) and confirm turn latency targets (`< 1,000 ms` per [requirements.md](./requirements.md)).
