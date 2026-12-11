# Sample Transcripts — Aangan Capital Voice Agent

> [!IMPORTANT]
> **Simulated Reference Transcripts Only**: Live Retell AI voice calls have **not** been executed in this repository yet. The dialogues below are simulated reference walkthroughs constructed from [master-prompt.md](../prompts/master-prompt.md), [conversation-scenarios.md](../tests/conversation-scenarios.md), and [hindi-scenarios.md](../tests/hindi-scenarios.md) to guide Retell dashboard QA. Live call transcript links belong in [final-submission.md](../submission/final-submission.md) once recorded.

---

## 1. Simulated English Call — Out-of-Order Slots + ₹75 Lakh Negotiation (`QUALIFIED_CALLBACK`)

- **Dynamic Variables**: `customer_name = "Aarav Mehta"`, `language_to_speak = "en"`
- **Agent (`GREETING_AND_IDENTITY_VERIFICATION`)**: Hello, am I speaking with Aarav Mehta? This is calling from Aangan Capital.
- **Customer**: Yes, this is Aarav speaking.
- **Agent (`PRESENT_LAP_OFFER`)**: Thank you for confirming, Aarav. As an existing Aangan Capital customer, we have a Loan Against Property offer of up to ₹75 lakh. Would you like to check your eligibility in a quick two-minute chat?
- **Customer**: Sure. I actually need 1 crore on my residential flat, which I own jointly with my wife.
  - *State Update*: `propertyType = "residential"`, `ownershipStatus = "joint"`, `loanAmount.requestedInr = 10000000` → triggers `NEGOTIATE_LOAN_AMOUNT`.
- **Agent (`NEGOTIATE_LOAN_AMOUNT`)**: Thanks, Aarav. Under this offer, our maximum loan limit is ₹75 lakh. Would you like to proceed with ₹75 lakh or less?
- **Customer**: Okay, ₹75 lakh works for me.
  - *State Update*: `loanAmount.agreedInr = 7500000`, `negotiationStatus = "adjusted_by_customer"` → resumes loop at `Q3` (skips `Q1`, `Q2`, `Q4`).
- **Agent (`ELIGIBILITY_COLLECTION_LOOP` — `Q3`)**: Got it, I've noted ₹75 lakh. Do you have the original property documents available with you?
- **Customer**: Yes, the original registry is with me at home.
- **Agent (`Q5a` + `Q5b`)**: Great. Are you salaried or self-employed, and is your income received through a bank account?
- **Customer**: I'm salaried, and salary comes directly into my bank account.
- **Agent (`Q6`)**: What is the estimated current market value of the property?
- **Customer**: Around 1.4 crore.
- **Agent (`Q7`)**: Finally, what repayment tenure in years would you prefer?
- **Customer**: 12 years.
- **Agent (`FINAL_QUALIFICATION_AND_CALLBACK`)**: Thank you, Aarav. Based on the details you shared, you qualify for the next steps for a ₹75 lakh Loan Against Property over 12 years. A Senior Loan Expert from Aangan Capital will call you back shortly. Have a great day!
- **Final Outcome**: `QUALIFIED_CALLBACK`

---

## 2. Simulated Hindi / Hinglish Call — Existing Loan & EMI Reduction (`ROUTE_LOAN_TRANSFER`)

- **Dynamic Variables**: `customer_name = "Priya Sharma"`, `language_to_speak = "hi"`
- **Agent (`GREETING_AND_IDENTITY_VERIFICATION`)**: नमस्ते, क्या मेरी बात Priya Sharma जी से हो रही है? मैं आँगन कैपिटल से बात कर रहा हूँ।
- **Customer**: हाँ जी, प्रिया बोल रही हूँ।
- **Agent (`PRESENT_LAP_OFFER`)**: कन्फर्म करने के लिए धन्यवाद, प्रिया जी। आँगन कैपिटल के हमारे मौजूदा ग्राहकों के लिए 75 लाख रुपये तक का Loan Against Property ऑफर है। क्या आप दो मिनट में अपनी eligibility चेक करना चाहेंगे?
- **Customer**: जी हाँ, मेरी कमर्शियल दुकान है और मेरे अकेले के नाम पर है।
  - *State Update*: `propertyType = "commercial"`, `ownershipStatus = "sole"`.
- **Agent (`ELIGIBILITY_COLLECTION_LOOP` — `Q3`)**: जी ठीक है, कमर्शियल दुकान और सिंगल ओनरशिप नोट कर लिया। क्या प्रॉपर्टी के original papers अभी आपके पास उपलब्ध हैं?
- **Customer**: नहीं, original papers तो HDFC बैंक में जमा हैं क्योंकि पहले से लोन चल रहा है। अगर आप EMI कम कर सकते हैं तो बताइए?
  - *State Update*: `documentAvailability = "held_by_existing_lender"`, `existingPropertyLoanMentioned = true`, `emiReductionRequested = true` → triggers `P2` `LOAN_TRANSFER_ROUTING`.
- **Agent (`LOAN_TRANSFER_ROUTING`)**: चूँकि इस प्रॉपर्टी पर पहले से लोन चल रहा है और आप EMI कम करवाना चाहती हैं, हमारे Loan Transfer Specialist आपको balance transfer और कम EMI के बेहतर विकल्प बता पाएंगे। मैं आपकी रिक्वेस्ट उन्हें ट्रांसफर कर रहा हूँ, वे जल्द ही आपसे संपर्क करेंगे। धन्यवाद!
- **Final Outcome**: `ROUTE_LOAN_TRANSFER`

---

## 3. Simulated Hinglish Call — ASR Recovery + Mixed Cash/Bank Income (`Q5b`)

- **Dynamic Variables**: `customer_name = "Rajesh Verma"`, `language_to_speak = "hinglish"`
- **Prior State**: `propertyType = "residential"`, `ownershipStatus = "sole"`, `documentAvailability = "available"`, `loanAmount = 5000000`, currently asking `Q5`.
- **Agent (`Q5`)**: Rajesh ji, aap salaried hain ya self-employed, aur kya aapki income bank account mein aati hai?
- **Customer** *(noisy ASR)*: *"Mera... kirana ka business... kuch cash... aur bank... pachas lock..."*
  - *State Update*: `occupation` / `incomeMode` uncertain; existing `loanAmount = 5000000` is **preserved** without overwrite.
- **Agent (Clarify `Q5`)**: माफ़ कीजिए, आपकी आवाज़ थोड़ी कट गई—आपने बताया आप अपना बिज़नेस करते हैं, क्या आपकी रेगुलर बिज़नेस इनकम बैंक अकाउंट में आती है?
- **Customer**: Haan, main self-employed hoon—thoda counter cash hota hai par meri main business income aur billing regular current bank account mein hi credit hoti hai.
  - *State Update*: `occupation = "self_employed"`, `incomeMode = "bank_account"` (eligible, proceeds to `Q6`).

---

## 4. Live Retell Dashboard Transcripts (Pending Manual Testing)

| Language | Scenario | Retell `call_id` | Transcript Status | Link |
| :--- | :--- | :--- | :--- | :--- |
| English (`en`) | End-to-End Qualification / Edge Case | `<PENDING_RETELL_CALL_ID_EN>` | Pending manual Retell test | `<PENDING_RETELL_TRANSCRIPT_URL_EN>` |
| Hindi (`hi`) | Bilingual Qualification / Loan Transfer | `<PENDING_RETELL_CALL_ID_HI>` | Pending manual Retell test | `<PENDING_RETELL_TRANSCRIPT_URL_HI>` |
