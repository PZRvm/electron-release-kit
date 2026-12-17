// Keep the natural document scroll. The diagram is the only sticky part of the story.
if (window.gsap && window.ScrollTrigger) {
  gsap.registerPlugin(ScrollTrigger)
  // ScrollTrigger scrolls to the top before measuring and then trusts its cached scroll position. Chrome only
  // applies that scroll synchronously when the style before it is flushed, so flush the switch to instant
  // scrolling here. Otherwise a reload shifts every start and end by the restored scroll offset.
  ScrollTrigger.addEventListener('refreshInit', () => {
    const root = document.documentElement
    root.style.scrollBehavior = 'auto'
    void getComputedStyle(root).scrollBehavior
  })
  const media = gsap.matchMedia()
  media.add(
    {
      desktop: '(min-width:801px)',
      mobile: '(max-width:800px)',
      reduced: '(prefers-reduced-motion:reduce)'
    },
    ({ conditions }) => {
      if (conditions.reduced) return
      const { desktop } = conditions
      // The art is sticky for only the first half of the hero, then scrolls away with it. Run the story until
      // the hero's bottom edge nears the top, so the seal lands while it is still below the header instead of
      // finishing early and leaving a long static fall.
      const scene = gsap.timeline({
        defaults: { ease: 'power2.inOut' },
        scrollTrigger: {
          trigger: desktop ? '.hero' : '.art',
          start: desktop ? 'top 80px' : 'top 60%',
          endTrigger: desktop ? '.hero' : '.art',
          end: desktop ? 'bottom 480px' : 'center 26%',
          scrub: true
        }
      })
      // Open the three builds, then bring them into one release and stamp the result.
      scene
        .to('.blueprint', { scale: 1.15, svgOrigin: '350 300', opacity: 0.55, duration: 1 }, 0)
        .to('.cap', { y: -60, x: 74, duration: 0.32 }, 0)
        .to('.lower', { y: 56, x: -74, duration: 0.32 }, 0)
        .to('.assembly', { scale: 0.88, svgOrigin: '350 295', duration: 0.34 }, 0)
        .to(
          '.trace',
          {
            attr: { 'stroke-dashoffset': -1 },
            ease: 'power1.inOut',
            duration: 0.59,
            stagger: 0.05
          },
          0.03
        )
        .to('.cap', { y: 62, x: 0, duration: 0.39 }, 0.34)
        .to('.lower', { y: -62, x: 0, duration: 0.39 }, 0.31)
        .to('.assembly', { scale: 1.08, svgOrigin: '350 295', duration: 0.46 }, 0.34)
        .to('.light', { x: 830, duration: 0.6, stagger: 0.04 }, 0.19)
        .fromTo(
          '.seal',
          { scale: 0.7, opacity: 0, svgOrigin: '518 392' },
          { scale: 1, opacity: 1, duration: 0.18, ease: 'power3.out' },
          0.78
        )

      // Reveal sections once. All content stays visible when scripts are unavailable.
      for (const target of [
        '.workflow h2',
        '.platforms',
        '.start figure',
        '.guide-list',
        '.home .faq'
      ]) {
        const el = document.querySelector(target)
        const rows = el.querySelectorAll(':scope > a, :scope > details')
        const art = el.matches('figure')
        const elements = rows.length && !art ? rows : el
        ScrollTrigger.create({
          trigger: el,
          start: 'top 96%',
          once: true,
          onEnter: () => {
            gsap.from(elements, {
              duration: art ? 0.75 : 0.46,
              stagger: 0.05,
              ease: 'power3.out',
              opacity: 0,
              ...(art ? { scale: 0.95, clipPath: 'inset(0 0 55% 0 round 12px)' } : { y: 18 }),
              clearProps: 'transform,opacity,clipPath'
            })
          }
        })
      }
      // A short entrance is separate from the scroll timeline, including on history restore.
      if (!location.hash && window.scrollY === 0) {
        gsap.from('.stack-art', {
          opacity: 0.3,
          y: 18,
          duration: 0.62,
          ease: 'power3.out',
          clearProps: 'transform,opacity'
        })
      }
    }
  )
}
