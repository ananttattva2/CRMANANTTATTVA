# Aapke side ka Microsoft Teams setup

**Abhi integration local code mein hai, production par deploy/activate nahi hua. Koi real Teams message ya email nahi bheja gaya.**

Temporary testing preference (latest request): roz **4:45 PM IST** report generation; Sales, Operations, IT aur baaki departments ke alag channels; Admin/Super Admin ko sab departments ka consolidated view. Delivery queue aur Flow ki availability ke hisaab se messages kuch minutes baad aa sakte hain.

1. **Microsoft 365 work account/licence check:** Teams aur Power Automate available hone chahiye. HTTP actions wale flows ke liye applicable Premium/Process licence ko apne Microsoft tenant/licensing admin se confirm karayein. Shared login ko licensing workaround na banayein.
2. **Teams structure:** Ek `Ananttattva CRM` Team banayein/choose karein. Usmein `Sales`, `Operations`, `IT`, `Finance`, `Compliance`, `Legal` channels rakhein. `Management` ke liye private channel ya alag restricted Team rakhein; usmein sirf authorized Admin/Super Admin hon. Department channel ka audience CRM department ke authorized audience se match kare.
3. **Workflows allow karein:** Teams admin centre mein Workflows app allowed honi chahiye. Ek approved Flow owner/connector account aur trusted backup owner nominate karein. Ordinary channel members ko Flow edit rights ya application secret access na dein.
4. **Do Entra app registrations:** `CRM Teams API` resource aur `CRM Teams Flow Caller` client. Exact steps POWER-AUTOMATE.md mein hain. Resource par application role `CRM.Teams.Worker`, caller ko isi API ka role aur admin consent chahiye. Existing Outlook email app/secret/permissions ko mat badlein.
5. **Do cloud flows:** Ek reports/documents/events post karega; doosra CEO/Admin quotation response handle karega. Dono dedicated app token se CRM API call karenge. POWER-AUTOMATE.md aur api-contracts.json mein exact request/response mapping hai. Secret sirf protected Microsoft connection/secure HTTP settings mein rahega; chat ya frontend mein nahi.
6. **CRM configuration (approved deployment ke baad):** `Communication & Planning → Teams Reports` kholein. CRM teams ko Sales/Operations/IT destinations se map karein, Microsoft Team/Channel IDs fill karein, audience verify karein. Time `16:45` aur TEST mode rakhein. Management row ko consolidated configure karein.
7. **CEO identity mapping:** Super Admin, CEO ke active CRM Admin/Super Admin account ko usi tenant ke verified Microsoft user Object ID aur Teams work sign-in email se map kare. Sirf role ya display name se Teams identity verify nahi hoti. Aapne role Admin/Super Admin bataya hai; actual Microsoft work email/Object ID abhi setup mein fill karna baaki hai.
8. **Approved TEST:** Pehle preview dekhein; preview send nahi karta. Naya explicit approval milne par ek labelled TEST report/document aur TEST quotation card chalayein. Approve/Reject ka response verify karein; TEST card actual quotation status nahi badalta. Recipient delivery confirm karein.
9. **LIVE approval:** Test evidence aur nayi explicit production activation approval ke baad hi live mode enable hoga. Live CEO Super Admin approval final status badlega; Admin approval existing rules ke mutabik preliminary reh sakta hai. Unregistered user, wrong tenant, old/revised card ya revoked CRM role ka action reject hoga.

**Aapko mujhe password/secret/token nahi dena hai.** Non-secret Tenant ID, Team/Channel IDs aur verified CEO work identity setup ke liye chahiye. CRM roles Microsoft tenant admin rights ke barabar nahi hote; Entra/consent/licensing ke liye aapke Microsoft administrator ki zarurat ho sakti hai.

PDF/XLSX reports generate hote hain. PDF, XLS/XLSX, DOC/DOCX, PNG/JPEG/WEBP (8 MB tak) private CRM links se share ho sakte hain. Public file links ya mailbox ke sab emails automatically forward nahi hote. Existing quotation PDF endpoint aur its permissions reuse hote hain. Payment events route ho sakte hain; invoice amount ko received payment bolkar report nahi kiya jata.

Detailed setup: [POWER-AUTOMATE.md](POWER-AUTOMATE.md). Deployment/testing/rollback: [RUNBOOK.md](RUNBOOK.md).

Existing saved configuration automatically overwrite nahi hoti: approved setup ke waqt Report time (IST) ko `16:45` save karein. Yeh local default change hai; live delivery activate nahi ki gayi. Testing ke baad time UI se `09:00` wapas set kar sakte hain.

Sales daily report ke liye optional webhook adapter: [SALES-WEBHOOK.md](SALES-WEBHOOK.md). Yeh local addition abhi deploy/activate nahi hua. CEO approval aur baaki department flows alag rahenge. Secret URL form/Git mein paste na karein.
