export const normalizeBtnPartnerReferenceNo = (value) => String(value || '')
  .replace(/[^a-z0-9]/gi, '')
  .toUpperCase()
  .slice(0, 40);
