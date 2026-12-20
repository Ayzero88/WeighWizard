// One codebase, two brands. The rebuild file sets REACT_APP_BRAND at build
// time: WeighWiz (own product) or AveryWeigh (Avery Nigeria Limited edition).
// Anything unset or unknown falls back to WeighWiz, so a plain build is
// exactly what it was before.
export const BRAND = process.env.REACT_APP_BRAND === 'AveryWeigh' ? 'AveryWeigh' : 'WeighWiz';
export const BRAND_FIRST = BRAND === 'AveryWeigh' ? 'Avery' : 'Weigh';
export const BRAND_SECOND = BRAND === 'AveryWeigh' ? 'Weigh' : 'Wiz';
