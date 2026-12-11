export const DATA_ATLAS_ORIGIN = 'https://www.breadlab.ai'

// Ordinary fragments are anchors. Query-bearing URLs and explicit private/auth
// path or fragment state are browser-visible noindex without rewriting location.
export const DATA_ATLAS_ROBOTS_POLICY_SCRIPT = '(()=>{const p=location.pathname.toLowerCase(),s=location.search,h=location.hash.toLowerCase();if(s||/(?:^|\\/)(?:auth|callback|private|state)(?:\\/|$)/.test(p)||/^#(?:auth|callback|private|state)(?:[=:/]|$)/.test(h)){let m=document.querySelector(\'meta[name="robots"]\');if(!m){m=document.createElement(\'meta\');m.name=\'robots\';document.head.append(m)}m.content=\'noindex,nofollow\'}})();'

export function renderDataAtlasSeoHead({ canonical, indexable }) {
  if (typeof canonical !== 'string' || !canonical.startsWith(`${DATA_ATLAS_ORIGIN}/`)) throw new Error('invalid-data-atlas-seo-head')
  return `<link rel="canonical" href="${canonical}"><meta name="robots" content="${indexable ? 'index,follow' : 'noindex,follow'}"><script data-data-atlas-robots-policy>${DATA_ATLAS_ROBOTS_POLICY_SCRIPT}</script>`
}
