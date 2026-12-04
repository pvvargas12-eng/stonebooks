// Payment terms by the kind of work (Paul 2026-12-04: "inscription contracts
// are saying 50% deposit is due, those should be paid in full").
// ONE rule, the contract PDF's own: work that places a new memorial (new
// stone, bronze, civic, mausoleum) takes a 50% deposit; everything else
// (inscription, acid wash, repair, photo, other) is paid in full before work.
export const DEPOSIT_SERVICES = ['NEW_STONE', 'BRONZE', 'BRONZE_MARKER', 'CIVIC_MEMORIAL', 'MAUSOLEUM']
export const takesDeposit = (serviceTypes) => (Array.isArray(serviceTypes) ? serviceTypes : []).some(c => DEPOSIT_SERVICES.includes(c))
