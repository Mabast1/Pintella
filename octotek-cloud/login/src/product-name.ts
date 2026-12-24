// The product name lives in src/shared/branding/brand.json, shared with the desktop and phone apps.
import brand from '../../../src/shared/branding/brand.json'

/** The app's name on these pages, with its trademark sign (Pintella™); the organization (OctoTEK) and its hosts stay as they are. */
export const PRODUCT_NAME: string = `${brand.productName}${brand.trademark ?? ''}`
/** Without the trademark sign, for names other services may refuse symbols in. */
export const PRODUCT_PLAIN_NAME: string = brand.productName
