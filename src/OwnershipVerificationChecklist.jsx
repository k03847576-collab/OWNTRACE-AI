import { ShieldCheck } from 'lucide-react';
import { emptyOwnershipVerification } from '../shared/ownership-verification.js';

export function newOwnershipVerification() {
  return emptyOwnershipVerification();
}

export function OwnershipVerificationChecklist({ value, onChange, approving = false, disabled = false }) {
  const set = (field, nextValue) => onChange({ ...value, [field]: nextValue });
  return <fieldset className="ownership-verification-checklist" disabled={disabled}>
    <legend><ShieldCheck size={16}/> Genuine ownership review</legend>
    <p>Possible matches, customer messages, and photos are review leads only. They never prove ownership or approve collection by themselves.</p>
    <label><input type="checkbox" checked={value.claimantDescriptionConfirmed} onChange={(event) => set('claimantDescriptionConfirmed', event.target.checked)}/> I verified the claimant’s distinctive description or identifier.</label>
    <label><input type="checkbox" checked={value.itemDetailsConfirmed} onChange={(event) => set('itemDetailsConfirmed', event.target.checked)}/> I verified item details such as brand, model, colour, or category.</label>
    <label><input type="checkbox" checked={value.lossContextConfirmed} onChange={(event) => set('lossContextConfirmed', event.target.checked)}/> I verified the loss location, date, or contextual details.</label>
    <label className="ownership-verification-input">Proof reference, if applicable<input value={value.proofReference} maxLength="240" disabled={value.proofNotRequired} onChange={(event) => set('proofReference', event.target.value)} placeholder="Receipt, serial comparison, or in-person check reference"/></label>
    <label><input type="checkbox" checked={value.proofNotRequired} onChange={(event) => set('proofNotRequired', event.target.checked)}/> A proof reference is not applicable; I completed verification in person or through an approved process.</label>
    <label className="ownership-verification-input">Internal reviewer note<textarea required rows="3" minLength="8" maxLength="1000" value={value.reviewerNote} onChange={(event) => set('reviewerNote', event.target.value)} placeholder="Record the decision basis without copying unnecessary sensitive details."/></label>
    {approving && <small>Approval requires all three checks, an applicable proof reference or the explicit not-applicable attestation, and an internal reviewer note.</small>}
  </fieldset>;
}
