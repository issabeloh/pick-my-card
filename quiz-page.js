// quiz.html（選卡問卷的獨立說明頁，2026-12-13）用的小腳本：手機側選單、回到頂部、記錄「開始」點擊。
// 問卷本身不在這頁：「開始做問卷」連到 /?quiz=start，由首頁的 js/card-quiz.js 打開問卷第一題。
// 側選單與回到頂部比照 faq.js 的同名函式（這頁不載 faq.js，因為它會去抓 FAQ 資料）。

(function () {
    try {
        if (!new URLSearchParams(location.search).has('debug')) {
            console.log = function () {};
            console.warn = function () {};
        }
    } catch (e) { /* ignore */ }
})();

function setupSidebarDrawer() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    const closeBtn = document.getElementById('sidebar-close-btn');
    if (!sidebar || !overlay || !toggleBtn || !closeBtn) return;
    const open = () => { sidebar.classList.add('open'); overlay.classList.add('active'); document.body.style.overflow = 'hidden'; };
    const close = () => { sidebar.classList.remove('open'); overlay.classList.remove('active'); document.body.style.overflow = ''; };
    toggleBtn.addEventListener('click', open);
    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', close);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && sidebar.classList.contains('open')) close(); });
}

function setupBackToTopButton() {
    const btn = document.getElementById('back-to-top-btn');
    if (!btn) return;
    const toggle = () => btn.classList.toggle('is-visible', (window.pageYOffset || document.documentElement.scrollTop) > 300);
    let ticking = false;
    window.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => { toggle(); ticking = false; });
    }, { passive: true });
    btn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    toggle();
}

// 「開始做問卷」點擊記一筆（GA4 經 Firebase），讓站長看得到從這頁進問卷的人數
function setupStartTracking() {
    document.querySelectorAll('[data-quiz-start]').forEach(a => a.addEventListener('click', () => {
        try {
            if (window.logEvent && window.firebaseAnalytics) {
                window.logEvent(window.firebaseAnalytics, 'quiz_page_start', { from: a.dataset.quizStart || '' });
            }
        } catch (e) { /* ignore */ }
    }));
}

document.addEventListener('DOMContentLoaded', () => {
    setupSidebarDrawer();
    setupBackToTopButton();
    setupStartTracking();
});
