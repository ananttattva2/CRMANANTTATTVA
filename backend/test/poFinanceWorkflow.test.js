const {test}=require('node:test');const assert=require('node:assert/strict');
const {transition,sourceSignature,termsSnapshot}=require('../src/services/poApprovalWorkflow');
const actor=role=>({_id:'507f1f77bcf86cd799439011',name:role,role});
test('PO requires Admin → Finance referral → Lead Owner request → Lead Closure Approval → Finance final decision',()=>{
 const initial=transition(null,'ADMIN_APPROVE',actor('admin'),'Initial review');assert.equal(initial.stage,'FINANCE_READY');assert.equal(initial.frozen,false);
 const direct=transition(initial,'FINANCE_APPROVE',actor('accounts'),'Finance approved directly',1);assert.equal(direct.stage,'FINALIZED');assert.equal(direct.frozen,false);assert.equal(direct.financeFinal.remarks,'Finance approved directly');
 const secondaryFinance=transition(initial,'FINANCE_APPROVE',{...actor('admin'),roles:['admin','finance']},'Secondary Finance role approved',1);assert.equal(secondaryFinance.stage,'FINALIZED');
 assert.throws(()=>transition(initial,'FINANCE_APPROVE',actor('admin'),'Approve',1),error=>error.status===403);
 assert.throws(()=>transition(initial,'FINANCE_FINAL',actor('accounts'),'Final',1),error=>error.status===409);
 assert.throws(()=>transition(initial,'FINANCE_REFER',actor('admin'),'Refer',1),error=>error.status===403);
 const referred=transition(initial,'FINANCE_REFER',actor('accounts'),'Finance remarks',1);assert.equal(referred.stage,'LEAD_OWNER_PENDING');assert.equal(referred.frozen,true);
 assert.throws(()=>transition(referred,'LEAD_OWNER_REQUEST',actor('sales'),'No payment date',2),error=>error.status===400);
 assert.throws(()=>transition(referred,'LEAD_OWNER_REQUEST',actor('sales'),'Invalid payment date',2,new Date(),'2026-02-31'),error=>error.status===400);
 assert.throws(()=>transition(referred,'FINANCE_FINAL',actor('accounts'),'Approve',2),error=>error.status===409);
 const leadRequest=transition(referred,'LEAD_OWNER_REQUEST',actor('sales'),'Lead owner remarks',2,new Date(),'2026-12-15');assert.equal(leadRequest.stage,'LEAD_CLOSURE_PENDING');assert.equal(leadRequest.frozen,true);assert.equal(leadRequest.leadOwnerRequest.paymentDate,'2026-12-15');
 for(const role of ['admin','manager','accounts','sales'])assert.throws(()=>transition(leadRequest,'LEAD_CLOSURE_APPROVE',actor(role),'Approve',3),error=>error.status===403);
 assert.throws(()=>transition(leadRequest,'FINANCE_FINAL',actor('accounts'),'Approve',3),error=>error.status===409);
 const released=transition(leadRequest,'LEAD_CLOSURE_APPROVE',actor('superadmin'),'Reviewed Finance remarks',3);assert.equal(released.frozen,false);assert.equal(released.stage,'FINANCE_RELEASED');assert.equal(released.financeReferral.remarks,'Finance remarks');
 assert.throws(()=>transition(released,'FINANCE_FINAL',actor('admin'),'Approve',4),error=>error.status===403);
 assert.throws(()=>transition(released,'FINANCE_FINAL',actor('accounts'),'Approve',3),error=>error.status===409);
 const final=transition(released,'FINANCE_FINAL',actor('accounts'),'Final approval',4);assert.equal(final.stage,'FINALIZED');assert.equal(final.history.length,5);
 assert.throws(()=>transition(final,'FINANCE_FINAL',actor('accounts'),'Replay',4),error=>error.status===409);
 assert.throws(()=>transition(initial,'FINANCE_REFER',actor('accounts'),' ',1),error=>error.status===400);
});
test('review signature detects PO, proof, terms and service changes and ignores object key order',()=>{
 const row={poStatus:'received',poYearRows:[{poNumber:'PO-1',poAmount:100,paymentTerm:'100% advance',poFileUrl:'https://example.test/po.pdf'}]};
 const hash=sourceSignature(row,{eprCategory:'Plastic'});
 assert.equal(hash,sourceSignature({poYearRows:[{poFileUrl:'https://example.test/po.pdf',paymentTerm:'100% advance',poAmount:100,poNumber:'PO-1'}],poStatus:'received'},{eprCategory:'Plastic'}));
 assert.notEqual(hash,sourceSignature({...row,poYearRows:[{...row.poYearRows[0],poAmount:200}]},{eprCategory:'Plastic'}));
 assert.notEqual(hash,sourceSignature(row,{eprCategory:'Battery'}));
 assert.notEqual(hash,sourceSignature({...row,poYearRows:[{...row.poYearRows[0],paymentTerm:'50% advance'}]},{eprCategory:'Plastic'}));
});
test('finance terms retain the user-selected payment term and every custom quotation term',()=>{
 const terms=termsSnapshot([{poNumber:'PO-1',quotationId:'quote',paymentTerm:'50% advance'}],[{_id:'quote',quotationNumber:'AT/1',paymentTerm:'100% advance',terms:['Custom delivery term','Custom tax term']}]);
 assert.equal(terms[0].paymentTerm,'50% advance');assert.deepEqual(terms[0].customTerms,['Custom delivery term','Custom tax term']);assert.equal(terms[0].quotationNumber,'AT/1');
});

test('saved quotation ID takes priority over another quotation with the same display number',()=>{
 const terms=termsSnapshot([{poNumber:'PO-2',quotationId:'selected',quotationNumber:'AT/1'}],[{_id:'other',quotationNumber:'AT/1',terms:['Wrong version']},{_id:'selected',quotationNumber:'AT/1',terms:['Selected version']}]);
 assert.deepEqual(terms[0].customTerms,['Selected version']);
});

test('Finance can send a direct referral with a payment date for Super Admin review', () => {
 const ready = transition(null, 'ADMIN_APPROVE', actor('admin'), 'Reviewed');
 assert.throws(() => transition(ready, 'FINANCE_REFER_DIRECT', actor('finance'), 'Refer', 1), error => error.status === 400);
 const direct = transition(ready, 'FINANCE_REFER_DIRECT', actor('finance'), 'Refer', 1, new Date(), '2026-12-15');
 assert.equal(direct.stage, 'LEAD_CLOSURE_PENDING');
 assert.equal(direct.leadOwnerRequest.paymentDate, '2026-12-15');
 assert.equal(direct.leadOwnerRequest.submittedByFinance, true);
 assert.equal(direct.history.length, 2);
 const released = transition(direct, 'LEAD_CLOSURE_APPROVE', actor('superadmin'), 'Approved', 2);
 assert.equal(released.stage, 'FINANCE_RELEASED');
 assert.equal(transition(released, 'FINANCE_FINAL', actor('finance'), 'Final decision', 3).stage, 'FINALIZED');
});


test('PO signature ignores bookkeeping but rejects changed commercial details', () => {
 const assignment = { poStatus: 'received', quotationSent: 'yes', poYearRows: [{ poNumber: 'AT/26-27/525', poAmount: 100, paymentTerm: '50% advance', poFileUrl: 'https://example.test/proof.pdf' }] };
 const service = { eprCategory: 'Plastic' };
 const { requireUnchanged } = require('../src/controllers/poFinanceController')._test;
 const approval = { poReview: { sourceSignature: 'legacy-hash' }, payload: { ...assignment, service } };
 delete approval.payload.poStatus;
 const live = { ...assignment, poYearRows: assignment.poYearRows.map(row => ({ ...row, paymentStatus: 'PENDING', updatedAt: new Date() })) };
 requireUnchanged(approval, live, service);
 assert.equal(approval.poReview.sourceSignature, sourceSignature(live, service));
 assert.throws(() => requireUnchanged(approval, { ...live, poYearRows: [{ ...live.poYearRows[0], poAmount: 200 }] }, service), error => error.status === 409);
 assert.throws(() => requireUnchanged(approval, { ...live, poYearRows: [{ ...live.poYearRows[0], poFileUrl: 'https://example.test/new.pdf' }] }, service), error => error.status === 409);
});


test('Finance explicitly reviews PO-number-only correction; financial changes still require Admin', () => {
 const { requireUnchanged } = require('../src/controllers/poFinanceController')._test;
 const service = { servicesOffered: 'New Registration' };
 const original = { poStatus: 'received', poYearRows: [{ poNumber: 'AT/26-27/525', poAmount: 28300, paymentTerm: '50% advance', poFileUrl: 'https://example.test/po.pdf' }] };
 const makeApproval = () => ({ payload: { ...original, service }, poReview: { adminApproval: { name: 'Admin' }, sourceSignature: 'old', history: [], terms: [{ poNumber: 'AT/26-27/525' }] } });
 const live = { ...original, poYearRows: [{ ...original.poYearRows[0], poNumber: 'ATPL/Nov/01' }] };
 const approval = makeApproval();
 assert.throws(() => requireUnchanged(approval, live, service), error => error.status === 409 && error.poNumberCorrection.changes[0].current === 'ATPL/Nov/01');
 assert.throws(() => requireUnchanged(approval, live, service, 'stale'), error => error.status === 409);
 requireUnchanged(approval, live, service, sourceSignature(live, service));
 assert.equal(approval.poReview.terms[0].poNumber, 'ATPL/Nov/01');
 assert.equal(approval.poReview.history[0].event, 'PO_NUMBER_CORRECTION_REVIEWED');
 assert.equal(approval.payload.poYearRows[0].poNumber, 'ATPL/Nov/01');
 const changed = { ...live, poYearRows: [{ ...live.poYearRows[0], poAmount: 30000 }] };
 assert.throws(() => requireUnchanged(makeApproval(), changed, service, sourceSignature(changed, service)), error => error.status === 409 && !error.poNumberCorrection);
 const proofChanged = { ...live, poYearRows: [{ ...live.poYearRows[0], poFileUrl: 'https://example.test/different.pdf' }] };
 assert.throws(() => requireUnchanged(makeApproval(), proofChanged, service, sourceSignature(proofChanged, service)), error => error.status === 409 && !error.poNumberCorrection);
});
