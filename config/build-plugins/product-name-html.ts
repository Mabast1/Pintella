import type { Plugin } from 'vite'
import brand from '../../src/shared/branding/brand.json'
import { createViteCacheRetentionPlugin } from './vite-cache-retention'

/** Fills %PRODUCT_NAME% in renderer HTML (window titles) from brand.json, so a rename needs no HTML edit. */
export function createProductNameHtmlPlugin(): Plugin {
  return {
    name: 'product-name-html',
    transformIndexHtml(html) {
      return html.replaceAll('%PRODUCT_NAME%', `${brand.productName}${brand.trademark ?? ''}`)
    }
  }
}

/** The renderer's last plugins: upstream's cache retention, then the product name. */
export function createRendererTailPlugins(): Plugin[] {
  return [createViteCacheRetentionPlugin(), createProductNameHtmlPlugin()]
}
