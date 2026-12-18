/* Frictionless Operations: the page's only script.
   Built by build.mjs: minified, inlined in <head> and allowed by its sha256 hash
   (strict CSP with Trusted Types, so no innerHTML, eval or inline style attributes).

   First statement: mark JS as running. Content is hidden for reveal animations only
   under html.js, so with JS off, failing or blocked, everything stays visible. */
document.documentElement.classList.add('js');

document.addEventListener('DOMContentLoaded', () => {
    'use strict';

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    /* ─────────────────────────────────────────────────────
       SCROLL LOCK: iOS-compatible, reference-counted
       overflow:hidden on <body> does not stop touch scrolling in
       iOS Safari, so the body is pinned with position:fixed at the
       current offset and the exact position is restored on release.
       The scrollbar gutter is padded so desktop layout doesn't shift.
    ───────────────────────────────────────────────────── */
    let scrollLocks = 0;
    let scrollLockY = 0;

    function lockScroll() {
        if (scrollLocks === 0) {
            scrollLockY = window.scrollY || 0;
            const gutter = window.innerWidth - document.documentElement.clientWidth;
            const body = document.body;
            body.style.position = 'fixed';
            body.style.top = `-${scrollLockY}px`;
            body.style.left = '0';
            body.style.right = '0';
            body.style.width = '100%';
            if (gutter > 0) body.style.paddingRight = `${gutter}px`;
        }
        scrollLocks++;
    }

    function unlockScroll() {
        if (scrollLocks === 0) return;
        scrollLocks--;
        if (scrollLocks === 0) {
            const body = document.body;
            body.style.position = '';
            body.style.top = '';
            body.style.left = '';
            body.style.right = '';
            body.style.width = '';
            body.style.paddingRight = '';
            /* 'instant' overrides page-wide smooth scrolling, which would
               otherwise replay the page from the top on every close. */
            window.scrollTo({ top: scrollLockY, left: 0, behavior: 'instant' });
        }
    }

    /* ─────────────────────────────────────────────────────
       MOBILE MENU (WCAG 2.1.2, 2.4.3, 4.1.2)
       Closed: inert and visibility:hidden, so no hidden tab stops.
       Open: the rest of the page is inert, Tab cycles inside the
       drawer, Escape closes it, focus returns to the hamburger.
    ───────────────────────────────────────────────────── */
    const hamburger = document.getElementById('nav-hamburger');
    const mobileMenu = document.getElementById('mobile-menu');
    const mobileBackdrop = document.getElementById('mobile-backdrop');
    const pageRegions = ['site-header', 'main']
        .map((id) => document.getElementById(id))
        .concat([...document.querySelectorAll('body > footer, #sticky-cta')])
        .filter(Boolean);
    const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';
    let menuOpen = false;

    function setPageInert(on) {
        pageRegions.forEach((el) => {
            if (el.id === 'sticky-cta') {
                /* The sticky CTA manages its own inert state; only add to it. */
                if (on) el.inert = true;
                else el.inert = el.getAttribute('aria-hidden') === 'true';
                return;
            }
            el.inert = on;
        });
    }

    function openMobileMenu() {
        if (menuOpen) return;
        menuOpen = true;
        mobileMenu.inert = false;
        mobileBackdrop.inert = false;
        mobileMenu.classList.add('open');
        mobileBackdrop.classList.add('open');
        lockScroll();
        setPageInert(true);
        hamburger.setAttribute('aria-expanded', 'true');
        const first = mobileMenu.querySelector('a[href]');
        if (first) first.focus();
    }

    function closeMobileMenu(returnFocus = true) {
        if (!menuOpen) return;
        menuOpen = false;
        mobileMenu.classList.remove('open');
        mobileBackdrop.classList.remove('open');
        mobileMenu.inert = true;
        mobileBackdrop.inert = true;
        setPageInert(false);
        unlockScroll();
        hamburger.setAttribute('aria-expanded', 'false');
        if (returnFocus) hamburger.focus();
    }

    if (hamburger && mobileMenu && mobileBackdrop) {
        hamburger.addEventListener('click', openMobileMenu);
        mobileBackdrop.addEventListener('click', () => closeMobileMenu());
        document.getElementById('mobile-close-btn').addEventListener('click', () => closeMobileMenu());
        /* In-page links: close without pulling focus back, so the jump lands. */
        mobileMenu.querySelectorAll('a[href]').forEach((link) =>
            link.addEventListener('click', () => closeMobileMenu(false)));

        document.addEventListener('keydown', (e) => {
            if (!menuOpen) return;
            if (e.key === 'Escape') { e.preventDefault(); closeMobileMenu(); return; }
            if (e.key !== 'Tab') return;
            const items = [...mobileMenu.querySelectorAll(FOCUSABLE)];
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        });

        /* Growing past the md breakpoint hides the drawer with CSS: release it. */
        window.matchMedia('(min-width: 768px)').addEventListener('change', (mq) => {
            if (mq.matches) closeMobileMenu(false);
        });
    }

    /* ─────────────────────────────────────────────────────
       SCROLL-AWARE NAVIGATION
    ───────────────────────────────────────────────────── */
    const nav = document.getElementById('main-nav');

    function updateNav() {
        if (scrollLocks > 0) return; /* scrollY reads 0 while the page is pinned */
        nav.classList.toggle('scrolled', window.scrollY > 60);
    }
    if (nav) {
        window.addEventListener('scroll', updateNav, { passive: true });
        updateNav();
    }

    /* ─────────────────────────────────────────────────────
       SCROLL PROGRESS BAR: transform scaleX (composited),
       rAF-throttled to one update per frame.
    ───────────────────────────────────────────────────── */
    const progressBar = document.getElementById('scroll-progress');

    if (progressBar) {
        let progressQueued = false;

        const renderProgress = () => {
            progressQueued = false;
            if (scrollLocks > 0) return;
            const doc = document.documentElement;
            const max = doc.scrollHeight - doc.clientHeight;
            const ratio = max > 0 ? Math.min(doc.scrollTop / max, 1) : 0;
            progressBar.style.transform = `scaleX(${ratio})`;
        };

        window.addEventListener('scroll', () => {
            if (!progressQueued) {
                progressQueued = true;
                requestAnimationFrame(renderProgress);
            }
        }, { passive: true });
        window.addEventListener('resize', renderProgress, { passive: true });
        renderProgress();
    }

    /* ─────────────────────────────────────────────────────
       STICKY CTA: shown between the hero and the contact
       section. It hides over the form (where it is redundant and
       could cover the focused field, WCAG 2.4.11) and the footer.
       aria-hidden, inert and visibility change together, so the
       link is never focusable while invisible (WCAG 4.1.2).
    ───────────────────────────────────────────────────── */
    const stickyCta = document.getElementById('sticky-cta');
    const stickyHiders = [document.getElementById('hero'), document.getElementById('contact'),
        document.querySelector('body > footer')].filter(Boolean);

    if (stickyCta && stickyHiders.length && 'IntersectionObserver' in window) {
        const inView = new Set();
        const io = new IntersectionObserver((entries) => {
            entries.forEach((e) => (e.isIntersecting ? inView.add(e.target) : inView.delete(e.target)));
            const hide = inView.size > 0;
            stickyCta.classList.toggle('visible', !hide);
            stickyCta.setAttribute('aria-hidden', String(hide));
            stickyCta.inert = hide || menuOpen;
        }, { threshold: 0 });
        stickyHiders.forEach((el) => io.observe(el));
    }

    /* ─────────────────────────────────────────────────────
       REVEAL CASCADE
       Each .reveal gets --reveal-index = its position among its
       reveal siblings, so every grid runs its own stagger. Without
       IntersectionObserver, or with reduced motion, everything
       is shown at once.
    ───────────────────────────────────────────────────── */
    const reveals = [...document.querySelectorAll('.reveal')];

    if (reducedMotion.matches || !('IntersectionObserver' in window)) {
        reveals.forEach((el) => el.classList.add('visible'));
        document.querySelectorAll('.process-grid').forEach((el) => el.classList.add('in-view'));
    } else {
        reveals.forEach((el) => {
            const group = [...el.parentElement.children].filter((c) => c.classList.contains('reveal'));
            el.style.setProperty('--reveal-index', Math.max(group.indexOf(el), 0));
        });

        const revealObserver = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                const el = entry.target;
                el.classList.add('visible');
                revealObserver.unobserve(el);
                /* Once the blur resolves, drop the filter so resting text is
                   crisp and no idle layer is held. */
                el.addEventListener('transitionend', function done(ev) {
                    if (ev.target !== el || ev.propertyName !== 'filter') return;
                    el.style.filter = 'none';
                    el.removeEventListener('transitionend', done);
                });
            });
        }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
        reveals.forEach((el) => revealObserver.observe(el));
        /* Keyboard users can reach a link before its section scrolls into
           the reveal zone: show that section as soon as focus lands in it. */
        document.addEventListener('focusin', (e) => {
            const r = e.target.closest && e.target.closest('.reveal:not(.visible)');
            if (r) { r.classList.add('visible'); revealObserver.unobserve(r); }
        });

        const processGrid = document.querySelector('.process-grid');
        if (processGrid) {
            const processObserver = new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) return;
                    entry.target.classList.add('in-view');
                    processObserver.unobserve(entry.target);
                });
            }, { threshold: 0.2 });
            processObserver.observe(processGrid);
        }
    }

    /* ─────────────────────────────────────────────────────
       COUNTERS: the animated number is aria-hidden; a
       screen-reader copy beside it always holds the final value.
       Skipped entirely with reduced motion.
    ───────────────────────────────────────────────────── */
    function animateCounter(el, target, prefix, suffix, duration) {
        const start = performance.now();
        (function tick(now) {
            const t = Math.min((now - start) / duration, 1);
            const eased = 1 - Math.pow(1 - t, 3);
            el.textContent = prefix + Math.round(eased * target) + suffix;
            if (t < 1) {
                requestAnimationFrame(tick);
            } else {
                el.classList.add('counter-complete');
                el.addEventListener('animationend', () => el.classList.remove('counter-complete'), { once: true });
            }
        })(start);
    }

    if (!reducedMotion.matches && 'IntersectionObserver' in window) {
        const counterObserver = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                const el = entry.target;
                animateCounter(el, parseInt(el.dataset.target, 10), el.dataset.prefix || '', el.dataset.suffix || '', 900);
                counterObserver.unobserve(el);
            });
        }, { threshold: 0.5 });
        document.querySelectorAll('.stat-value[data-target]').forEach((el) => {
            if (parseInt(el.dataset.target, 10) > 0) counterObserver.observe(el);
        });
    }

    /* ─────────────────────────────────────────────────────
       INTAKE FORM: Formspree over fetch.
       With JS off the form posts natively and the browser's own
       validation applies; with JS on, our validation takes over.
    ───────────────────────────────────────────────────── */
    const form = document.getElementById('audit-form');
    if (!form) return;

    const submitBtn = document.getElementById('audit-submit-btn');
    const statusEl = document.getElementById('form-status');
    const errorBanner = document.getElementById('fs-error');
    const successPanel = document.getElementById('fs-success');
    const SUBMIT_LABEL = 'Submit Audit Request';
    form.noValidate = true;

    const fieldByName = (name) => form.querySelector(`[name="${CSS.escape(name)}"]`);
    const errorByName = (name) => form.querySelector(`[data-fs-error="${CSS.escape(name)}"]`);

    /** Clear every field error, its aria-invalid and its description link. */
    function clearFieldErrors() {
        form.querySelectorAll('[data-fs-error]').forEach((el) => {
            el.textContent = '';
            el.classList.add('hidden');
        });
        form.querySelectorAll('[data-fs-field]').forEach((el) => {
            el.removeAttribute('aria-invalid');
            el.removeAttribute('aria-describedby');
        });
        statusEl.textContent = '';
    }

    /** Show a field error: text in its span, the span linked to the field. */
    function showFieldError(fieldName, message) {
        const errorEl = errorByName(fieldName);
        const fieldEl = fieldByName(fieldName);
        let text = message ? message.charAt(0).toUpperCase() + message.slice(1) : 'This field has an error.';
        if (!text.endsWith('.')) text += '.';
        if (errorEl) {
            errorEl.textContent = text;
            errorEl.classList.remove('hidden');
        }
        if (fieldEl) {
            fieldEl.setAttribute('aria-invalid', 'true');
            if (errorEl && errorEl.id) fieldEl.setAttribute('aria-describedby', errorEl.id);
        }
        return Boolean(errorEl || fieldEl);
    }

    /* Client-side rules, in focus-priority order. Each returns an error or ''. */
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const PHONE_RE = /^[\d\s()+.\-]+$/;
    const RULES = [
        { name: 'Full_Name', validate: (v) => (v.length >= 2 ? '' : 'Please enter your full name.') },
        { name: 'Company_Name', validate: (v) => (v ? '' : 'Please enter your company name.') },
        {
            name: 'email',
            validate: (v) => {
                if (!v) return 'Please enter your business email.';
                return EMAIL_RE.test(v) ? '' : 'Please enter a valid email address.';
            },
        },
        {
            name: 'Phone', /* optional, but if given it must look like a phone number */
            validate: (v) => {
                if (!v) return '';
                const digits = (v.match(/\d/g) || []).length;
                return PHONE_RE.test(v) && digits >= 7 ? '' : 'Enter a valid phone number, or leave it blank.';
            },
        },
        { name: 'Annual_Spend', validate: (v) => (v ? '' : 'Please select your estimated annual freight spend.') },
        { name: 'NDA_Authorization', validate: (v, f) => (f.checked ? '' : 'Please confirm the NDA requirement to proceed.') },
    ];

    const valueOf = (f) => (f.type === 'checkbox' ? (f.checked ? f.value || 'on' : '') : (f.value || '').trim());

    function validateForm() {
        let firstInvalid = null;
        let count = 0;
        RULES.forEach((rule) => {
            const field = fieldByName(rule.name);
            if (!field) return;
            const message = rule.validate(valueOf(field), field);
            if (message) {
                showFieldError(rule.name, message);
                count++;
                if (!firstInvalid) firstInvalid = field;
            }
        });
        if (!firstInvalid) return true;
        statusEl.textContent = count === 1
            ? 'The form has 1 error. Please correct the highlighted field.'
            : `The form has ${count} errors. Please correct the highlighted fields.`;
        firstInvalid.focus({ preventScroll: true });
        firstInvalid.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'center' });
        return false;
    }

    function setBusy(busy) {
        submitBtn.disabled = busy;
        form.setAttribute('aria-busy', String(busy));
        if (busy) {
            const spinner = document.createElement('span');
            spinner.className = 'btn-spinner';
            spinner.setAttribute('aria-hidden', 'true');
            submitBtn.replaceChildren(spinner, document.createTextNode('Submitting Request…'));
        } else {
            submitBtn.textContent = SUBMIT_LABEL;
        }
    }

    function showFailure() {
        errorBanner.classList.remove('hidden');
        setBusy(false);
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        clearFieldErrors();
        errorBanner.classList.add('hidden');
        if (!validateForm()) return;

        setBusy(true);
        statusEl.textContent = 'Submitting your request…';

        try {
            const response = await fetch(form.action, {
                method: 'POST',
                body: new FormData(form),
                headers: { Accept: 'application/json' },
            });
            const data = await response.json().catch(() => ({}));

            if (response.ok) {
                form.reset();
                setBusy(false);
                document.getElementById('contact-grid-wrapper').classList.add('hidden');
                successPanel.classList.remove('hidden');
                statusEl.textContent = '';
                const title = document.getElementById('fs-success-title');
                title.focus({ preventScroll: true });
                successPanel.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'center' });
                return;
            }

            /* Formspree's structured errors: field errors inline, anything else in the banner. */
            let shown = 0;
            if (Array.isArray(data.errors)) {
                data.errors.forEach((err) => {
                    if (err && typeof err.field === 'string' && err.field !== '_form' && showFieldError(err.field, err.message)) shown++;
                });
            }
            statusEl.textContent = shown ? 'The form could not be sent. Please correct the highlighted fields.' : '';
            showFailure();
        } catch (err) {
            console.warn('Form submission failed:', err);
            statusEl.textContent = '';
            showFailure();
        }
    });
});
