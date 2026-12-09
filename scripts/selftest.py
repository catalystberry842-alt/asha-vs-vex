#!/usr/bin/env python3
"""
Step 11 Self-Test Runner: Playwright WebKit with iPhone 13 landscape device profile.
Serves dist/ locally, checks console errors, fonts, runs window.__selftest(),
and captures screenshots of Title, Side-by-Side Fighters (ASHA vs VEX), and Fight HUD.
"""
import json
import os
import subprocess
import sys
import time
from playwright.sync_api import sync_playwright

ROOT = "/home/antigravity/asha-vs-vex"
DIST = os.path.join(ROOT, "dist")
ART_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/4daac551-89ee-4706-be01-ba2ca55c6230"
PORT = 4177

srv = subprocess.Popen(
    [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1", "--directory", DIST],
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)

try:
    time.sleep(0.8)
    with sync_playwright() as p:
        device = dict(p.devices["iPhone 13 landscape"])
        browser = p.webkit.launch(headless=True)
        context = browser.new_context(**device)
        page = context.new_page()

        console_errors = []
        page_errors = []
        warnings = []

        page.on("console", lambda m: (
            console_errors.append(m.text) if m.type == "error"
            else warnings.append(m.text) if m.type == "warning"
            else None
        ))
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        t0 = time.time()
        page.goto(f"http://127.0.0.1:{PORT}/?stats=1", wait_until="domcontentloaded", timeout=30000)
        page.wait_for_function("() => document.body.dataset.gameReady === '1'", timeout=45000)
        load_sec = time.time() - t0
        print(f"LOADED in {load_sec:.2f}s (WebKit iPhone 13 landscape)")

        # Let a few frames render for title screen & font loading
        page.wait_for_timeout(700)
        font_info = page.evaluate("""async () => {
            try { await document.fonts.ready; } catch {}
            const loaded = [];
            for (const f of document.fonts) {
                if (f.status === 'loaded') loaded.push(f.family);
            }
            const titleStyle = getComputedStyle(document.querySelector('.game-title'));
            return { loaded: [...new Set(loaded)], computedFont: titleStyle.fontFamily };
        }""")
        print("FONTS:", json.dumps(font_info))

        # Screenshot 1: Title screen
        title_shot = os.path.join(ROOT, "selftest_title.png")
        page.screenshot(path=title_shot)

        # Run full __selftest() with side-by-side fighter close-up camera
        report = page.evaluate("() => window.__selftest({ sideBySideCamera: true })")

        # Hide HUD immediately for crisp unobstructed side-by-side fighter verification screenshot
        page.evaluate("""() => {
            for (const id of ['fight-hud', 'touch-controls', 'corner-menu', 'banner-wrap', 'stats-overlay']) {
                document.getElementById(id).style.display = 'none';
            }
            window.__selftestHoldSideBySide && window.__selftestHoldSideBySide();
        }""")
        page.wait_for_timeout(120)
        side_shot = os.path.join(ROOT, "selftest_fighters_side_by_side.png")
        page.screenshot(path=side_shot)
        subprocess.run(["cp", side_shot, os.path.join(ART_DIR, "selftest_fighters_side_by_side.png")], check=True)

        # Restore HUD and switch to Fight HUD view, measure live frame times over 30 frames
        page.evaluate("""() => {
            for (const id of ['fight-hud', 'touch-controls', 'corner-menu', 'banner-wrap', 'stats-overlay']) {
                document.getElementById(id).style.display = '';
            }
            window.__setFightView();
            document.getElementById('fight-hud').classList.add('active');
            document.getElementById('touch-controls').classList.add('active');
            document.getElementById('corner-menu').classList.add('active');
            document.getElementById('stats-overlay').classList.add('visible');
        }""")
        frame_stats = page.evaluate("""() => new Promise(resolve => {
            const times = [];
            let last = performance.now();
            function tick(now) {
                times.push(now - last);
                last = now;
                if (times.length >= 30) {
                    const avg = times.reduce((a,b)=>a+b,0) / times.length;
                    const sorted = [...times].sort((a,b)=>a-b);
                    resolve({
                        frames: times.length,
                        avgMs: +avg.toFixed(2),
                        p50Ms: +sorted[Math.floor(sorted.length*0.5)].toFixed(2),
                        p95Ms: +sorted[Math.floor(sorted.length*0.95)].toFixed(2),
                        statsText: document.getElementById('stats-overlay').textContent,
                    });
                } else {
                    requestAnimationFrame(tick);
                }
            }
            requestAnimationFrame(tick);
        })""")

        fight_shot = os.path.join(ROOT, "selftest_fight_hud.png")
        page.screenshot(path=fight_shot)
        subprocess.run(["cp", fight_shot, os.path.join(ART_DIR, "selftest_fight_hud.png")], check=True)
        subprocess.run(["cp", title_shot, os.path.join(ART_DIR, "selftest_title.png")], check=True)

        browser.close()

        summary = {
            "loadSec": round(load_sec, 2),
            "consoleErrors": console_errors,
            "pageErrors": page_errors,
            "fonts": font_info,
            "frameStats": frame_stats,
            "selftest": report,
        }
        print("=== SELFTEST JSON ===")
        print(json.dumps(summary, indent=2))

        if console_errors or page_errors or not report.get("allPassed"):
            print("SELFTEST FAILED!")
            sys.exit(1)
        print("SELFTEST 100% PASSED!")
finally:
    srv.terminate()
    srv.wait()
