# Hindi & Bilingual QA Scenarios — Aangan Capital Voice Agent

This suite tests natural Hindi (`language_to_speak = "hi"`), Hinglish (`language_to_speak = "hinglish"`), Devanagari/Romanized code-switching, Indian number normalization, colloquial property terminology, and Hindi speech-to-text (ASR) edge cases—aligned with [language-handling.md](../prompts/language-handling.md), [edge-case-handling.md](../prompts/edge-case-handling.md), and [state-manager.ts](../src/qualification/state-manager.ts).

---

## Scenario H1: Natural Hindi Greeting & Multi-Answer Residential + Joint Ownership
- **Context**: `language_to_speak = "hi"`, `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`, `identityStatus = "confirmed"`, `missingFields = all 8`. Agent asked `Q1` in natural Hindi.
- **Customer utterance**: `"जी हाँ, मेरा रेज़िडेंशियल फ्लैट है और मेरी पत्नी के साथ जॉइंट नाम पर है।"`
- **Expected interpretation**:
  - `extractedAnswers`: `{ propertyType: "residential", ownershipStatus: "joint" }` (`clarity: "clear"`).
- **Expected state update**:
  - `collectedAnswers.propertyType = "residential"`, `ownershipStatus = "joint"`.
  - `missingFields = ["documentAvailability", "loanAmount", "occupation", "incomeMode", "propertyMarketValue", "loanTenure"]`.
- **Expected agent response or action**:
  - Skips `Q2`, responds in polite natural Hindi (`आप` register): *"जी ठीक है, रेज़िडेंशियल फ्लैट और जॉइंट ओनरशिप नोट कर लिया। क्या प्रॉपर्टी के original papers अभी आपके पास उपलब्ध हैं?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H2: Out-of-Order Loan Amount (`50 lakhs`) & Tenure (`10 saal`) in Hinglish
- **Context**: `language_to_speak = "hinglish"`, `currentStage = "PRESENT_LAP_OFFER"`, `identityStatus = "confirmed"`.
- **Customer utterance**: `"Haan ji bataiye, mujhe 50 lakhs chahiye aur 10 saal ka tenure chalega."`
- **Expected interpretation**:
  - `extractedAnswers`:
    - `loanAmount`: `{ requestedInr: 5000000, agreedInr: null, currency: "INR", isRangeAmbiguous: false, negotiationStatus: "not_needed" }`
    - `loanTenure`: `{ requestedYears: 10, agreedYears: null, negotiationStatus: "not_needed" }`
- **Expected state update**:
  - `collectedAnswers.loanAmount` and `loanTenure` stored immediately.
  - `missingFields = ["propertyType", "ownershipStatus", "documentAvailability", "occupation", "incomeMode", "propertyMarketValue"]`.
  - `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
- **Expected agent response or action**:
  - Acknowledges ₹50 lakh and 10 years in Hinglish and starts at `Q1` (`propertyType`), skipping `Q4` and `Q7` later.
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H3: Colloquial `पौने करोड़` (75 Lakh Exact Cap) + Commercial Shop (`दुकान`)
- **Context**: `language_to_speak = "hi"`, `Q1` pending (`missingFields = all 8`).
- **Customer utterance**: `"मेरी खुद की दुकान है, अकेले मेरे नाम पर है, और मुझे पौने करोड़ यानी 75 lakh रुपये का लोन चाहिए।"`
- **Expected interpretation**:
  - `propertyType: "commercial"`, `ownershipStatus: "sole"`, `loanAmount: { requestedInr: 7500000, agreedInr: null, currency: "INR", isRangeAmbiguous: false, negotiationStatus: "not_needed" }` (`clarity: "clear"`).
- **Expected state update**:
  - `collectedAnswers` updates `propertyType`, `ownershipStatus`, and `loanAmount` (`7500000 <= MAX_LAP_LOAN_AMOUNT_INR`).
  - `missingFields = ["documentAvailability", "occupation", "incomeMode", "propertyMarketValue", "loanTenure"]`.
- **Expected agent response or action**:
  - Accepts `₹75 lakh` without triggering cap negotiation and asks `Q3` (`documentAvailability`) in natural Hindi.
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H4: Requesting `सवा करोड़` (`1.25 crore`) — Cap Negotiation in Natural Hindi
- **Context**: `language_to_speak = "hi"`, `Q1`–`Q3` answered and passing. Agent asked `Q4`.
- **Turn A — Customer utterance**: `"भाईसाहब, मुझे सवा करोड़ मतलब 1.25 crore का लोन चाहिए।"`
  - **Expected interpretation**: `loanAmount = { requestedInr: 12500000, agreedInr: null, currency: "INR", isRangeAmbiguous: false, negotiationStatus: "pending_customer_confirmation" }` (`clarity: "clear"`).
  - **Expected state update**: `currentStage = "NEGOTIATE_LOAN_AMOUNT"`.
  - **Expected agent response or action**: Natural Hindi prompt (avoiding literal translation): *"इस ऑफर में अधिकतम लोन लिमिट 75 लाख रुपये है। क्या आप 75 लाख या उससे कम राशि के लिए आगे बढ़ना चाहेंगे?"*
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.
- **Turn B (Accepts adjustment) — Customer utterance**: `"ठीक है, 75 लाख भी चल जाएगा।"`
  - **Expected state update**: `loanAmount.agreedInr = 7500000`, `negotiationStatus = "adjusted_by_customer"`, `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
  - **Expected agent response or action**: Confirms ₹75 lakh and asks `Q5` (`occupation` + `incomeMode`).
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`.

---

## Scenario H5: Customer Changes Property Type Mid-Call in Hinglish (`kothi` → `karkhana`)
- **Context**: `language_to_speak = "hinglish"`, prior turn set `propertyType = "residential"`, `ownershipStatus = "sole"`.
- **Customer utterance**: `"Sorry, galti se ghar bol diya—main apna industrial karkhana pledge kar raha hoon, ghar nahi."`
- **Expected interpretation**:
  - `extractedAnswers`: `{ propertyType: "industrial" }`, `fieldMeta`: `{ propertyType: { clarity: "clear", isCorrection: true } }`.
- **Expected state update**:
  - `collectedAnswers.propertyType` updates from `"residential"` to `"industrial"`.
  - `correctedFields` logs `{ field: "propertyType", previousValue: "residential", newValue: "industrial", turnIndex }`.
- **Expected agent response or action**:
  - Confirms changing property type to industrial and proceeds to the next unanswered slot (`Q3`).
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H6: Bare `"खाली प्लॉट"` (`Empty Plot`) Clarification — Do Not Auto-Reject
- **Context**: `language_to_speak = "hi"`, `Q1` pending.
- **Customer utterance**: `"मेरे पास शहर के पास एक खाली प्लॉट है।"`
- **Expected interpretation**:
  - `"खाली प्लॉट"` is ambiguous (could be residential/commercial/industrial plot vs. agricultural farmland).
  - `extractedAnswers = {}` (or `propertyType` marked `clarity: "uncertain"`).
- **Expected state update**:
  - `collectedAnswers.propertyType` remains `null` (not marked answered, not mapped to `"other"` or `"agricultural"`).
- **Expected agent response or action**:
  - `determineNextQuestion` returns `{ action: "clarify_field", questionId: "Q1", field: "propertyType" }`.
  - Agent asks in natural Hindi: *"जी, यह प्लॉट किस श्रेणी में आता है—रेज़िडेंशियल, कमर्शियल, इंडस्ट्रियल या खेती की ज़मीन?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H7: Contradictory Hindi Answer on Ownership (`अकेले` vs `भाई के साथ`)
- **Context**: `language_to_speak = "hi"`, `propertyType = "residential"`. Agent asked `Q2`.
- **Customer utterance**: `"प्रॉपर्टी मेरे अकेले के नाम पर है... मतलब मेरे और छोटे भाई दोनों के जॉइंट नाम पर रजिस्ट्री है।"`
- **Expected interpretation**:
  - Contradiction within the same utterance; `ownershipStatus` marked `clarity: "uncertain"` (do not guess).
- **Expected state update**:
  - `collectedAnswers.ownershipStatus` remains `null`; `missingFields` still begins with `"ownershipStatus"`.
- **Expected agent response or action**:
  - Agent clarifies politely in Hindi: *"कन्फर्म करने के लिए पूछ रहा हूँ—क्या रजिस्ट्री सिर्फ़ आपके नाम पर है, या आपके और आपके भाई के जॉइंट नाम पर?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H8: Mixed Cash and Bank Income in Hinglish (`Q5a` + `Q5b`)
- **Context**: `language_to_speak = "hinglish"`, `Q1`–`Q4` answered and passing. Agent asked `Q5`.
- **Turn A — Customer utterance**: `"Mera apna wholesale ka kaam hai, thoda payment cash mein aata hai aur main business income bank account mein bhi aati hai."`
  - **Expected interpretation**: `occupation = "self_employed"` (`clarity: "clear"`); `incomeMode = null` (`clarity: "uncertain"` due to mixed cash + bank mention).
  - **Expected state update**: `collectedAnswers.occupation = "self_employed"`, `incomeMode = null` (`Q5` status = `"partial"`).
  - **Expected agent response or action**: Clarifies `Q5b` in Hinglish: *"Samajh gaya, aap self-employed hain. Bas yeh confirm kar dijiye—kya aapki regular business income bank account mein credit hoti hai?"*
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.
- **Turn B (Bank confirmed) — Customer utterance**: `"Haan ji, main billing aur regular income sab current bank account mein hi aati hai."`
  - **Expected state update**: `collectedAnswers.incomeMode = "bank_account"`, `Q5` passes, asks `Q6`.
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H9: Cash-Only Income in Natural Hindi (`नकद कमाई`)
- **Context**: `language_to_speak = "hi"`, `Q1`–`Q4` passing. Agent asked `Q5`.
- **Customer utterance**: `"मेरा खुद का छोटा बिज़नेस है, लेकिन पूरी कमाई हाथ में नकद आती है—मैं बैंक अकाउंट में पैसे नहीं लेता।"`
- **Expected interpretation**:
  - `occupation: "self_employed"`, `incomeMode: "cash"` (`clarity: "clear"`).
- **Expected state update**:
  - `collectedAnswers.occupation = "self_employed"`, `incomeMode = "cash"`.
  - `evaluateEligibility` returns `DISQUALIFIED_EMPLOYMENT_OR_INCOME`; `currentStage = "IMMEDIATE_DISQUALIFICATION"`.
- **Expected agent response or action**:
  - Stops checklist immediately (does not ask `Q6`/`Q7`) and explains politely in natural Hindi that bank-credited income is required for this offer.
- **Expected qualification outcome**:
  - `qualificationStatus = "disqualified"`, `outcomeCode = "DISQUALIFIED_EMPLOYMENT_OR_INCOME"`.

---

## Scenario H10: Market Value Using `डेढ़ करोड़` (`1.5 Cr`) & Unsure Market Value Flow
- **Sub-scenario H10A (Clear estimate)**:
  - **Customer utterance** (`language_to_speak = "hi"`): `"आज के हिसाब से मकान की मार्केट वैल्यू करीब डेढ़ करोड़ रुपये होगी।"`
  - **Expected interpretation**: `propertyMarketValue = { estimatedValueInr: 15000000, currency: "INR", isApproximate: true }` (`clarity: "clear"`).
  - **Expected state update**: `collectedAnswers.propertyMarketValue` saved; advances to `Q7` (or `BACKEND_ELIGIBILITY_VALIDATION` if `Q7` already answered).
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"` (or `"qualified"` if 8/8 complete).
- **Sub-scenario H10B (Unsure → Refusal)**:
  - **Turn 1**: `"मुझे सच में प्रॉपर्टी की वैल्यू का कोई अंदाज़ा नहीं है।"` → `signals.marketValueRefusedOrUnknown = true`, `marketValueClarificationCount = 1`, `currentStage = "CLARIFY_MARKET_VALUE"`, asks once in Hindi for an approximate figure.
  - **Turn 2**: `"नहीं भाई, बिना पता किए मैं कोई नंबर नहीं बता सकता।"` → `marketValueClarificationCount = 2`, `currentStage = "END_INCOMPLETE_MARKET_VALUE"`, outcome = `INCOMPLETE_MARKET_VALUE`.

---

## Scenario H11: Hindi ASR Homophone Error (`पचास` vs `पच्चीस`, `फ्लैट` vs `प्लॉट`)
- **Context**: `language_to_speak = "hi"`, prior turn clearly saved `propertyType = "residential"` and `loanAmount = 5000000` (`50 lakh`). Agent asked `Q6` (market value).
- **Customer utterance** *(garbled ASR transcript)*: `"जी... प्लॉट... नहीं पच्चीस या पचास लॉक... आवाज़ कट रही है..."`
- **Expected interpretation**:
  - Garbled transcript (`"प्लॉट"`, `"पच्चीस या पचास लॉक"`).
  - `fieldMeta`: `{ propertyType: { clarity: "uncertain", confidence: 0.3 }, loanAmount: { clarity: "uncertain", confidence: 0.35 }, propertyMarketValue: { clarity: "uncertain", confidence: 0.3 } }`.
- **Expected state update**:
  - Prior valid `propertyType = "residential"` and `loanAmount = 5000000` are **preserved** (never overwritten).
  - `propertyMarketValue` remains `null`.
  - `wasUnclearUtterance = true`.
- **Expected agent response or action**:
  - `determineNextQuestion` returns `{ action: "clarify_field", questionId: "Q6", field: "propertyMarketValue" }`.
  - Agent asks politely in Hindi: *"माफ़ कीजिए, आपकी आवाज़ थोड़ी कट गई—क्या आप अपने घर की अनुमानित market value फिर से बता सकते हैं?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H12: Customer Switches Between Hindi & English Mid-Call (`language_to_speak` Consistency)
- **Context**: `language_to_speak = "hi"`, `Q1 = "residential"`, `Q2 = "sole"`. Agent asked `Q3` in Hindi.
- **Customer utterance**: `"Yes, original sale deed is in my locker, and I'm salaried with salary credited to HDFC bank account."`
- **Expected interpretation**:
  - `extractedAnswers`: `{ documentAvailability: "available", occupation: "salaried", incomeMode: "bank_account" }` (`clarity: "clear"`).
  - Customer did not explicitly ask to change the call language to English.
- **Expected state update**:
  - `collectedAnswers` populates `documentAvailability`, `occupation`, and `incomeMode`.
  - `missingFields = ["loanAmount", "propertyMarketValue", "loanTenure"]`.
- **Expected agent response or action**:
  - Agent maintains `language_to_speak = "hi"` (does not unexpectedly flip to English), acknowledges in natural Hindi, and asks `Q4`: *"जी ठीक है, डॉक्यूमेंट्स और सैलरी बैंक अकाउंट की जानकारी नोट हो गई। आपको कितने रुपये का लोन चाहिए?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H13: Original Papers With Existing Bank + EMI Reduction Request (P2)
- **Context**: `language_to_speak = "hinglish"`, `Q1 = "residential"`, `Q2 = "joint"`. Agent asked `Q3`.
- **Customer utterance**: `"Original papers toh SBI ke paas hain kyunki loan chal raha hai. Agar aap EMI kam karwa sakte hain toh bataiye?"`
- **Expected interpretation**:
  - `documentAvailability: "held_by_existing_lender"` (`clarity: "clear"`).
  - `signals`: `{ existingPropertyLoanMentioned: true, emiReductionRequested: true }`.
  - `loanCategorySignal: "loan_transfer"`, `existingLenderName: "SBI"`.
- **Expected state update**:
  - `loanCategory = "loan_transfer"`, `loanTransferContext = { trigger: "emi_reduction_request", existingLenderName: "SBI", ... }`.
  - `callbackDetails.callbackType = "loan_transfer_specialist"`.
  - `currentStage = "LOAN_TRANSFER_ROUTING"`.
- **Expected agent response or action**:
  - Explains in natural Hinglish that a Loan Transfer Specialist will help with balance transfer and lower EMI options, invokes transfer routing, and closes without asking `Q4`–`Q7`.
- **Expected qualification outcome**:
  - `qualificationStatus = "loan_transfer_routing"`, `outcomeCode = "ROUTE_LOAN_TRANSFER"`.

---

## Scenario H14: No Original Documents — Clarifying Lost vs. Lender-Held (`Q3`)
- **Context**: `language_to_speak = "hi"`, `Q1 = "commercial"`, `Q2 = "sole"`. Agent asked `Q3`.
- **Turn A — Customer utterance**: `"नहीं, ओरिजिनल कागज़ मेरे पास नहीं हैं।"`
  - **Expected interpretation**: Ambiguous whether held by another bank or lost (`documentAvailability: null`, `clarity: "uncertain"`).
  - **Expected state update**: `documentAvailability` remains `null`.
  - **Expected agent response or action**: Clarifies once in Hindi: *"क्या ओरिजिनल कागज़ किसी बैंक के पास पुराने लोन पर जमा हैं, या खो गए हैं / उपलब्ध नहीं हैं?"*
  - **Expected qualification outcome**: `qualificationStatus = "in_progress"`, `outcomeCode = null`.
- **Turn B (Lost / photocopy only) — Customer utterance**: `"कागज़ सालों पहले गुम हो गए थे, सिर्फ़ फ़ोटोकॉपी है।"`
  - **Expected state update**: `documentAvailability = "unavailable"`, `currentStage = "IMMEDIATE_DISQUALIFICATION"`.
  - **Expected agent response or action**: Politely explains original property documents are required and closes without asking `Q4`–`Q7`.
  - **Expected qualification outcome**: `qualificationStatus = "disqualified"`, `outcomeCode = "DISQUALIFIED_NO_ORIGINAL_DOCS"`.

---

## Scenario H15: Interest Rate & Unrelated Questions Mid-Checklist in Hindi
- **Context**: `language_to_speak = "hi"`, `Q1 = "residential"`, `Q2 = "sole"`. Agent asked `Q3`.
- **Customer utterance**: `"पहले यह बताइए कि ब्याज दर कितनी लगेगी और आपकी ब्रांच कहाँ है?"`
- **Expected interpretation**:
  - `extractedAnswers = {}`, `isUnrelatedQuestion = true`.
- **Expected state update**:
  - `Q1` and `Q2` preserved; `missingFields` still begins with `"documentAvailability"`.
- **Expected agent response or action**:
  - `determineNextQuestion` sets `shouldResumeAfterUnrelatedQuestion = true` for `Q3`.
  - Agent replies in natural Hindi without inventing rates: *"जी, सटीक interest rate और बाकी जानकारी हमारे Senior Loan Expert eligibility कन्फर्म होने के बाद विस्तार से बताएंगे। अभी आगे बढ़ने के लिए, क्या प्रॉपर्टी के original papers आपके पास हैं?"*
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H16: Customer Interrupts Mid-Sentence in Hinglish
- **Context**: `language_to_speak = "hinglish"`. Agent is mid-sentence pitching the offer: *"आँगन कैपिटल के हमारे मौजूदा ग्राहकों के लिए 75 लाख—"*
- **Customer utterance** *(barge-in)*: `"Haan haan samajh gaya, residential flat hai, sole owner hoon, aur 40 lakh chahiye."`
- **Expected interpretation**:
  - `extractedAnswers`: `{ propertyType: "residential", ownershipStatus: "sole", loanAmount: { requestedInr: 4000000, agreedInr: null, currency: "INR", isRangeAmbiguous: false, negotiationStatus: "not_needed" } }` (`clarity: "clear"`).
- **Expected state update**:
  - `propertyType`, `ownershipStatus`, and `loanAmount` populated; `missingFields` starts with `"documentAvailability"`; `currentStage = "ELIGIBILITY_COLLECTION_LOOP"`.
- **Expected agent response or action**:
  - Yields immediately, confirms the three captured items in Hinglish, and asks `Q3` (`documentAvailability`).
- **Expected qualification outcome**:
  - `qualificationStatus = "in_progress"`, `outcomeCode = null`.

---

## Scenario H17: Busy Customer Requesting Evening Callback in Natural Hindi
- **Context**: `language_to_speak = "hi"`, `Q1 = "commercial"`, `Q2` pending.
- **Customer utterance**: `"भाईसाहब मैं अभी ड्राइविंग कर रहा हूँ, शाम 7 बजे के बाद कॉल कर लीजिएगा।"`
- **Expected interpretation**:
  - `extractedAnswers = {}`, `signals = { callbackRequested: true, preferredCallbackTimeText: "after 7 PM" }`.
- **Expected state update**:
  - `hasRequestedCallback = true`, `callbackDetails = { callbackType: "customer_followup", preferredTimeText: "after 7 PM", resumeFromField: "ownershipStatus", ... }`.
  - `currentStage = "HANDLE_CALLBACK_REQUEST"`.
- **Expected agent response or action**:
  - Stops questioning immediately (`P3`), replies warmly: *"जी बिल्कुल, आप आराम से ड्राइव कीजिए। मैंने शाम 7 बजे के बाद कॉल करने का अनुरोध नोट कर लिया है। धन्यवाद!"*
- **Expected qualification outcome**:
  - `qualificationStatus = "incomplete"`, `outcomeCode = "INCOMPLETE_CALLBACK_REQUESTED"`.

---

## Scenario H18: Wrong Person / Third-Party Answer in Natural Hindi
- **Context**: `language_to_speak = "hi"`, `currentStage = "GREETING_AND_IDENTITY_VERIFICATION"`, `identityStatus = "unverified"`. Agent asked: *"नमस्ते, क्या मेरी बात राजेश शर्मा जी से हो रही है? मैं आँगन कैपिटल से बात कर रहा हूँ।"*
- **Sub-scenario H18A (Wrong number)**:
  - **Customer utterance**: `"नहीं, रॉन्ग नंबर है। यहाँ कोई राजेश नहीं रहता।"`
  - **Expected interpretation**: `signals.wrongPersonConfirmed = true`.
  - **Expected state update**: `customer.identityStatus = "wrong_person"`, `currentStage = "END_WRONG_NUMBER"`.
  - **Expected agent response or action**: Apologizes politely without mentioning any LAP offer details and ends call.
  - **Expected qualification outcome**: `qualificationStatus = "incomplete"`, `outcomeCode = "WRONG_NUMBER"`.
- **Sub-scenario H18B (Family member says customer is unavailable)**:
  - **Customer utterance**: `"मैं उनका बेटा बोल रहा हूँ, पापा अभी घर पर नहीं हैं।"`
  - **Expected interpretation**: `identityStatus = "third_party_unavailable"` (no offer disclosure to third party).
  - **Expected state update**: `callbackDetails = { callbackType: "customer_followup", requestedByCustomer: false, triggerReason: "customer_busy", ... }`, `currentStage = "HANDLE_CALLBACK_REQUEST"`.
  - **Expected agent response or action**: Thanks politely without pitching the loan offer and schedules a follow-up call.
  - **Expected qualification outcome**: `qualificationStatus = "incomplete"`, `outcomeCode = "INCOMPLETE_CALLBACK_REQUESTED"`.
