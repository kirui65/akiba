/* Presentation behavior shared by the standard and Google sign-in pages. */
(function () {
    'use strict';

    document.querySelectorAll('[data-current-year]').forEach(function (element) {
        element.textContent = new Date().getFullYear();
    });

    var previewTabs = Array.from(document.querySelectorAll('[data-preview]'));
    function selectPreview(tab) {
        previewTabs.forEach(function (item) {
            var selected = item === tab;
            item.setAttribute('aria-selected', String(selected));
            item.tabIndex = selected ? 0 : -1;
            document.getElementById(item.getAttribute('aria-controls')).classList.toggle('hidden', !selected);
        });
    }
    previewTabs.forEach(function (tab, index) {
        tab.addEventListener('click', function () { selectPreview(tab); });
        tab.addEventListener('keydown', function (event) {
            var target;
            if (event.key === 'ArrowRight') target = previewTabs[(index + 1) % previewTabs.length];
            if (event.key === 'ArrowLeft') target = previewTabs[(index + previewTabs.length - 1) % previewTabs.length];
            if (event.key === 'Home') target = previewTabs[0];
            if (event.key === 'End') target = previewTabs[previewTabs.length - 1];
            if (target) {
                event.preventDefault();
                selectPreview(target);
                target.focus();
            }
        });
    });

    document.addEventListener('keydown', function (event) {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('a[role="button"]')) {
            event.preventDefault();
            event.target.click();
        }
    });

    var dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    var openers = new Map();
    var wasOpen = new Map();
    function isVisible(element) { return element.getClientRects().length > 0; }
    function focusableElements(dialog) {
        return Array.from(dialog.querySelectorAll('button:not([disabled]), a[href], [tabindex="0"], input:not([disabled]), select:not([disabled])')).filter(isVisible);
    }
    function activeDialog() { return dialogs.filter(isVisible).pop(); }
    function closeDialog(dialog) {
        if (dialog.id === 'authModal') window.closeAuthModal();
        if (dialog.id === 'resetModal') window.closeResetModal();
        if (dialog.id === 'depositConfirmModal') window.closeDepositConfirm();
    }
    dialogs.forEach(function (dialog) {
        wasOpen.set(dialog, false);
        new MutationObserver(function () {
            var open = isVisible(dialog);
            if (open && !wasOpen.get(dialog)) {
                openers.set(dialog, document.activeElement);
            }
            if (open && (!wasOpen.get(dialog) || !dialog.contains(document.activeElement) || !isVisible(document.activeElement))) {
                var input = Array.from(dialog.querySelectorAll('input')).find(isVisible);
                var target = input || focusableElements(dialog)[0];
                if (target) target.focus({ preventScroll: true });
            }
            if (!open && wasOpen.get(dialog) && !activeDialog()) {
                var opener = openers.get(dialog);
                if (opener && isVisible(opener)) opener.focus({ preventScroll: true });
            }
            wasOpen.set(dialog, open);
        }).observe(dialog, { attributes: true, attributeFilter: ['style'], subtree: true });
        // Payment confirmations stay open until the user explicitly cancels.
        if (dialog.id !== 'depositConfirmModal') {
            dialog.addEventListener('click', function (event) {
                if (event.target === dialog) closeDialog(dialog);
            });
        }
    });
    document.addEventListener('keydown', function (event) {
        var dialog = activeDialog();
        if (!dialog) return;
        if (event.key === 'Escape' && dialog.id !== 'depositConfirmModal') closeDialog(dialog);
        if (event.key === 'Tab') {
            var items = focusableElements(dialog);
            var first = items[0];
            var last = items[items.length - 1];
            if (!items.length) { event.preventDefault(); return; }
            if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
                event.preventDefault();
                first.focus();
            }
        }
    });

    document.addEventListener('input', function (event) {
        if (event.target.id !== 'depositAmount') return;
        var value = Number(event.target.value);
        document.querySelectorAll('.preset-btn').forEach(function (button) {
            var selected = Number(button.textContent.replace(/[^\d]/g, '')) === value;
            button.classList.toggle('selected', selected);
            button.setAttribute('aria-pressed', String(selected));
        });
    });

    // Keep skip navigation useful for both the public and signed-in views.
    var skipLink = document.querySelector('.skip-link');
    if (skipLink) {
        skipLink.addEventListener('click', function (event) {
            var main = document.querySelector('main.page.active');
            if (main) {
                event.preventDefault();
                main.focus();
                main.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    }
}());
