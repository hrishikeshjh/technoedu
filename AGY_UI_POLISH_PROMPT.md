MASTER PROMPT: UI/UX POLISH & ANIMATION REFINEMENT
Scan the entire TechnoEdu project at /home/rishi/Desktop/TechnoEdu/technoedu and implement comprehensive UI/UX polish with smoother animations.

## SCOPE
Audit and refine:
1. Animation performance and smoothness (60fps target)
2. Micro-interactions across all interactive elements
3. Page transitions and route changes
4. Loading states and skeleton screens
5. Hover/focus/active states consistency
6. Scroll behavior and scroll-triggered animations
7. Reduced motion accessibility
8. Touch/mobile interaction feedback

## SPECIFIC TASKS

### 1. Animation System Audit
- Review existing ScrollReveal component and optimize
- Check for layout shifts during animations
- Ensure transform/opacity-only animations (GPU accelerated)
- Remove any animation on layout-triggering properties (width, height, top, left, margin, padding)
- Add will-change hints where appropriate
- Standardize easing curves (cubic-bezier(0.16, 1, 0.3, 1) for entrances, ease-out for exits)

### 2. Micro-Interactions
- Buttons: press scale (0.98), ripple effect, focus ring animation
- Cards: lift on hover (translateY(-4px)), border color transition, shadow depth
- Links: underline slide-in, color transition
- Form inputs: focus ring expand, label float, error shake
- Tabs: sliding indicator, content cross-fade
- Dropdowns: fade + scale from origin
- Modals: backdrop blur + scale + fade
- Tooltips: delayed fade-in, positioning animation

### 3. Page Transitions
- Implement route-level transitions (fade + slide)
- Shared element transitions where applicable (hero mascot, logo)
- Loading skeleton for route changes > 200ms
- Preserve scroll position on back navigation

### 4. Loading States
- Skeleton screens matching content structure
- Shimmer animation for text/image placeholders
- Progressive image loading (blur-up)
- Button loading states with spinner
- Page-level loading for slow routes

### 5. Scroll Experience
- Smooth scroll for anchor links
- ScrollReveal: stagger children, respect reduced-motion
- Parallax hero (subtle, optional, respect reduced-motion)
- Sticky header: shrink/blur on scroll
- Scroll progress indicator (optional, top bar)
- IntersectionObserver cleanup on unmount

### 5. Touch/Mobile Feedback
- Active states on touch (scale, background)
- Pull-to-refresh hint (if applicable)
- Swipe gestures for carousels/drawers
- Haptic feedback simulation (visual)
- Prevent scroll chaining on modals/drawers

### 6. Performance
- Use CSS transforms/opacity only
- Avoid layout thrashing
- Debounce scroll handlers (16ms)
- Lazy-load below-fold animations
- Preload critical animations
- Monitor FPS with requestAnimationFrame

### 7. Accessibility
- prefers-reduced-motion: disable all non-essential motion
- Focus visible states animated
- Screen reader friendly (aria-live for dynamic content)
- Keyboard navigation smooth

## EXISTING STACK
- React 18 + TypeScript + Vite
- Tailwind CSS (custom design tokens in tailwind.config.js)
- ScrollReveal component (IntersectionObserver-based)
- Lucide React icons
- No Framer Motion (keep it that way - use CSS + IntersectionObserver)

## DESIGN TOKENS (from tailwind.config.js)
- Colors: brand-red (#dc2626), darkTheme, surface
- Shadows: card, card-hover, soft, elevated, red-glow
- Radius: radius-card (18px), radius-button (999px)
- Font: SF Pro / system fonts

## DELIVERABLES
1. Optimized ScrollReveal component
2. Global animation CSS utilities
3. Consistent micro-interaction patterns
4. Route transition component
5. Skeleton components for each page type
6. Updated components with polished interactions
7. Performance verification (build passes, no console errors)

## CONSTRAINTS
- Do not break existing functionality
- Do not add Framer Motion or heavy animation libs
- Keep bundle size minimal
- Respect existing dark mode
- All changes LOCAL only
- Run build verification after changes
EOF
cat /home/rishi/Desktop/TechnoEdu/technoedu/AGY_UI_POLISH_PROMPT.md