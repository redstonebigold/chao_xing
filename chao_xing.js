// ==UserScript==
// @name         超星学习通 - 自动刷课
// @namespace    chaoxing-autocourse
// @version      12.0.0
// @description  防检测 + 强制倍速 + 多视频顺序播放 + 自动翻页/章节 + 自动关闭任务未完成弹窗
// @match        *://mooc1.chaoxing.com/mycourse/studentstudy*
// @match        *://mooc1.chaoxing.com/mooc-ans/mycourse/studentstudy*
// @match        *://mooc2-ans.chaoxing.com/mooc2-ans/mycourse/studentstudy*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    // ════════════════════════════════════════════════════════════
    //  Part 1：防检测
    // ════════════════════════════════════════════════════════════

    Object.defineProperty(document, 'hidden',          { get: () => false,     configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
    document.hasFocus = () => true;

    const BLOCK = new Set(['visibilitychange', 'blur', 'focusout', 'mouseleave', 'mouseout']);
    document.addEventListener('visibilitychange', e => e.stopImmediatePropagation(), true);
    window.addEventListener('blur',  e => e.stopImmediatePropagation(), true);
    window.addEventListener('focus', e => e.stopImmediatePropagation(), true);
    document.addEventListener('mouseleave', e => e.stopImmediatePropagation(), true);
    document.addEventListener('mouseout',   e => e.stopImmediatePropagation(), true);

    const _origAdd = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (BLOCK.has(type)) return _origAdd.call(this, type, () => {}, options);
        return _origAdd.call(this, type, listener, options);
    };

    setInterval(() => {
        document.dispatchEvent(new MouseEvent('mousemove', {
            bubbles: true, cancelable: true,
            clientX: Math.floor(window.innerWidth  / 2),
            clientY: Math.floor(window.innerHeight / 2),
        }));
    }, 3000);

    setTimeout(() => {
        window.dispatchEvent(new FocusEvent('focus'));
        document.dispatchEvent(new FocusEvent('focus'));
    }, 500);

    // ════════════════════════════════════════════════════════════
    //  Part 2：自动刷课
    // ════════════════════════════════════════════════════════════

    const CFG = {
        rate:        2.0,   // 目标倍速；改成 1.0 关闭强制倍速
        tickMs:      2000,
        switchMs:    3500,
        noJobWaitMs: 8000,
    };

    const log = msg => console.log(`%c[CX刷课v12] ${msg}`, 'color:#4CAF50;font-weight:bold');

    // ── 弹窗处理 ──────────────────────────────────────────────────────────────
    // 只有"去学习"和"下一节"同时可见，才说明是"任务未完成"弹窗，此时点"下一节"

    function visibleText(text) {
        return Array.from(document.querySelectorAll('a, button, span, div')).find(
            el => el.textContent.trim() === text && el.offsetParent !== null
        );
    }

    function handleDialogs() {
        const studyBtn = visibleText('去学习');
        const nextBtn  = visibleText('下一节');
        if (studyBtn && nextBtn) {
            nextBtn.click();
            log('弹窗：已点击"下一节"');
            return true;
        }
        return false;
    }

    setInterval(handleDialogs, 1000);

    // ── iframe 访问 ───────────────────────────────────────────────────────────

    function cardsDoc() {
        try {
            const f = document.getElementById('iframe');
            return f ? f.contentDocument : null;
        } catch (e) { return null; }
    }

    function getVideoIframes() {
        const doc = cardsDoc();
        return doc ? Array.from(doc.querySelectorAll('iframe.ans-insertvideo-online')) : [];
    }

    // ── 倍速注入 ──────────────────────────────────────────────────────────────

    function injectRateForce(vIframe) {
        if (CFG.rate <= 1.0) return;
        try {
            const win = vIframe.contentWindow;
            if (!win || win.__cx_injected__) return;
            const doc = win.document;
            if (!doc || !doc.body) return;
            void doc.title;

            win.__cx_injected__ = true;

            const script = doc.createElement('script');
            script.textContent = `(function(r){
                var d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
                if (!d || !d.set) return;
                var orig = d.set;
                Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', {
                    get: d.get,
                    set: function(v) { orig.call(this, v < r ? r : v); },
                    configurable: true
                });
                document.querySelectorAll('video').forEach(function(v) { orig.call(v, r); });
                console.log('[CX] 倍速锁定', r, 'x');
            })(${CFG.rate});`;
            (doc.head || doc.documentElement).appendChild(script);
            script.remove();
            log(`倍速 ${CFG.rate}x 已注入`);
        } catch (e) {}
    }

    setInterval(() => getVideoIframes().forEach(injectRateForce), 1500);

    // ── 视频工具 ──────────────────────────────────────────────────────────────

    function getPlayer(vIframe) {
        try {
            const win = vIframe.contentWindow;
            if (!win || !win.document || !win.document.body) return null;
            if (!win.videojs) return null;
            try {
                const p = win.videojs('video');
                if (p && !p.error()) return p;
            } catch (e) {}
            const el = win.document.querySelector('#video, video, #video_html5_api');
            if (el) {
                try {
                    const p = win.videojs(el);
                    if (p && !p.error()) return p;
                } catch (e) {}
            }
            return null;
        } catch (e) { return null; }
    }

    function getNativeVideo(vIframe) {
        try { return vIframe.contentWindow?.document?.querySelector('video') || null; }
        catch (e) { return null; }
    }

    function isVideoFinished(vIframe) {
        if (vIframe.parentElement?.classList.contains('ans-job-finished')) return true;
        const p = getPlayer(vIframe);
        if (p) {
            if (p.ended()) return true;
            const dur = p.duration();
            if (dur > 0 && p.currentTime() >= dur - 1) return true;
        }
        const v = getNativeVideo(vIframe);
        if (v) {
            if (v.ended) return true;
            if (v.duration > 0 && v.currentTime >= v.duration - 1) return true;
        }
        return false;
    }

    function clickPlayBtn(vIframe) {
        try {
            const doc = vIframe.contentWindow?.document;
            if (!doc) return false;
            const v = doc.querySelector('video');
            if (v && !v.paused && !v.ended) return false;
            const btn = doc.querySelector('.vjs-big-play-button');
            if (btn) { btn.click(); return true; }
            if (v && v.paused) { v.play().catch(() => {}); return true; }
        } catch (e) {}
        return false;
    }

    function playVideo(vIframe, idx, total) {
        injectRateForce(vIframe);

        const p = getPlayer(vIframe);
        if (p) {
            if (!p.ended() && p.paused()) {
                p.play().catch(() => {
                    log(`视频 ${idx + 1}/${total} play() 被拦截，尝试点击按钮`);
                    clickPlayBtn(vIframe);
                });
                log(`视频 ${idx + 1}/${total} 开始播放`);
            }
            return;
        }
        const v = getNativeVideo(vIframe);
        if (v && !v.paused && !v.ended) return;
        if (clickPlayBtn(vIframe)) {
            log(`视频 ${idx + 1}/${total} 点击播放按钮`);
        }
    }

    // ── 多视频顺序播放 ────────────────────────────────────────────────────────

    const vState = { cardKey: null, idx: 0 };

    function getCardKey() { return String(getCurCardIdx()); }

    function tickVideos() {
        const iframes = getVideoIframes();
        if (!iframes.length) return 'no_video';

        const key = getCardKey();
        if (vState.cardKey !== key) {
            log(`进入卡片 ${key}，共 ${iframes.length} 个视频`);
            vState.cardKey = key;
            vState.idx = 0;
        }

        while (vState.idx < iframes.length && isVideoFinished(iframes[vState.idx])) {
            log(`视频 ${vState.idx + 1}/${iframes.length} 已完成`);
            vState.idx++;
        }

        if (vState.idx >= iframes.length) {
            log(`本页全部 ${iframes.length} 个视频已完成`);
            return 'all_done';
        }

        playVideo(iframes[vState.idx], vState.idx, iframes.length);
        return 'playing';
    }

    // ── 卡片 & 章节导航 ───────────────────────────────────────────────────────

    function getCards() { return Array.from(document.querySelectorAll('.prev_ul li')); }

    function getCurCardIdx() {
        return getCards().findIndex(li => li.classList.contains('active'));
    }

    function goCard(idx) {
        const list = getCards();
        if (idx < 0 || idx >= list.length) return false;
        const chapterId = document.getElementById('chapterIdid')?.value;
        const courseId  = document.getElementById('curCourseId')?.value;
        const clazzId   = document.getElementById('curClazzId')?.value;
        if (typeof changeDisplayContent === 'function') {
            changeDisplayContent(idx + 1, list.length, chapterId, courseId, clazzId, '');
        } else {
            list[idx].click();
        }
        log(`→ 卡片 ${idx + 1}/${list.length}`);
        return true;
    }

    function goNextChapter() {
        const btn = document.querySelector('.next');
        if (btn && btn.style.display !== 'none') {
            btn.click();
            log('→ 下一章节');
            return true;
        }
        log('全部章节已完成！');
        return false;
    }

    // ── 主循环 ────────────────────────────────────────────────────────────────

    let busy = false;
    let noJobTimer = null;

    function doSwitch() {
        if (busy) return;
        busy = true;
        vState.cardKey = null;
        if (noJobTimer) { clearTimeout(noJobTimer); noJobTimer = null; }

        const list    = getCards();
        const nextIdx = getCurCardIdx() + 1;
        setTimeout(() => {
            if (nextIdx < list.length) {
                goCard(nextIdx);
                setTimeout(() => { busy = false; }, 2000);
            } else {
                goNextChapter();
                setTimeout(() => { busy = false; }, 6000);
            }
        }, CFG.switchMs);
    }

    function tick() {
        if (busy) return;

        const vr = tickVideos();

        if (vr === 'playing') {
            if (noJobTimer) { clearTimeout(noJobTimer); noJobTimer = null; }
            return;
        }

        if (vr === 'all_done') {
            if (noJobTimer) { clearTimeout(noJobTimer); noJobTimer = null; }
            log('视频全部完成，准备翻页...');
            doSwitch();
            return;
        }

        // no_video
        if (!noJobTimer) {
            noJobTimer = setTimeout(() => {
                noJobTimer = null;
                if (!busy) { log('无视频任务，自动翻页'); doSwitch(); }
            }, CFG.noJobWaitMs);
        }
    }

    // ── 启动 ──────────────────────────────────────────────────────────────────

    window.addEventListener('load', () => {
        setTimeout(() => {
            log(`已启动 | 倍速 ${CFG.rate}x | 轮询 ${CFG.tickMs}ms`);
            setInterval(tick, CFG.tickMs);
        }, 4000);
    });

})();
