import { useCallback, useEffect, useRef, useState } from 'react'

const globalLinks = [
  { label: 'Lab', href: '/lab/' },
  { label: 'Blog', href: '/blog/' },
  { label: 'Community', href: '/community/' },
  { label: 'Data Atlas', href: '/data/' },
  { label: 'app: kkorinote', href: '/kkorinote/' },
  { label: 'app: nextick', href: '/nextick/' },
  { label: 'Shop', href: '/shop/' },
  { label: 'About', href: '/about' },
] as const

export function AppHeader() {
  const pathname = window.location.pathname
  const isRouteFamily = (root: string) => pathname === root || pathname.startsWith(`${root}/`)
  const onDataAtlasRoute = isRouteFamily('/data')
    || isRouteFamily('/benefits')
    || isRouteFamily('/community/benefits')
  const onCommunityRoute = isRouteFamily('/community') && !onDataAtlasRoute
  const [menuOpen, setMenuOpen] = useState(false)
  const [mobileNavigation, setMobileNavigation] = useState(() => window.matchMedia?.('(max-width: 1023px)').matches ?? true)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const navigationRef = useRef<HTMLElement>(null)
  const wasModalOpen = useRef(false)

  const closeMenu = useCallback(() => setMenuOpen(false), [])

  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 1023px)')
    if (!media) return
    const handleChange = (event: MediaQueryListEvent) => {
      setMobileNavigation(event.matches)
      if (!event.matches) closeMenu()
    }
    setMobileNavigation(media.matches)
    media.addEventListener('change', handleChange)
    return () => media.removeEventListener('change', handleChange)
  }, [closeMenu])

  useEffect(() => {
    const modalOpen = mobileNavigation && menuOpen
    if (wasModalOpen.current && !modalOpen) toggleRef.current?.focus()
    wasModalOpen.current = modalOpen
  }, [menuOpen, mobileNavigation])

  useEffect(() => {
    if (!mobileNavigation || !menuOpen) return
    const navigation = navigationRef.current
    const toggle = toggleRef.current
    const links = navigation ? Array.from(navigation.querySelectorAll<HTMLAnchorElement>('a[href]')) : []
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    links[0]?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu()
        return
      }
      if (event.key !== 'Tab' || !toggle || links.length === 0) return
      const first = links[0]
      const last = links[links.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        toggle.focus()
      } else if (event.shiftKey && document.activeElement === toggle) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        toggle.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [closeMenu, menuOpen, mobileNavigation])

  return (
    <header className="community-header">
      <div className="community-header__wrap community-wrap">
        <a className="community-brand" href="/">Ria &amp; Seoa PaPa</a>
        <button
          ref={toggleRef}
          className="menu-toggle"
          type="button"
          aria-controls="global-navigation"
          aria-expanded={mobileNavigation && menuOpen}
          aria-label={mobileNavigation && menuOpen ? '주요 메뉴 닫기' : '주요 메뉴 열기'}
          onClick={() => { if (mobileNavigation) setMenuOpen((open) => !open) }}
        >
          <span className="menu-toggle__icon" aria-hidden="true"><span /></span>
        </button>
        <nav ref={navigationRef} id="global-navigation" className={mobileNavigation && menuOpen ? 'global-navigation is-open' : 'global-navigation'} aria-label="주요 메뉴">
          <ul className="global-navigation__list">
            {globalLinks.map((link) => {
              const current = link.href === '/data/'
                ? onDataAtlasRoute
                : link.href === '/community/' && onCommunityRoute
              return (
                <li key={link.href}>
                  <a
                    className={current ? 'active-link' : undefined}
                    href={link.href}
                    aria-current={current ? 'page' : undefined}
                    onClick={closeMenu}
                  >
                    {link.label}
                  </a>
                </li>
              )
            })}
          </ul>
        </nav>
      </div>
    </header>
  )
}
