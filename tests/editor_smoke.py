"""Real Chromium extension editor regression using disposable synthetic captures.
Run: python tests/editor_smoke.py. Optional CHROMIUM_EXECUTABLE for system Chromium.
"""
from pathlib import Path
import os
import tempfile
import shutil
import json
import re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
LOCALES = {lang: json.loads((ROOT / "_locales" / lang / "messages.json").read_text(encoding="utf-8")) for lang in ("tr", "en")}
assert set(LOCALES["tr"]) == set(LOCALES["en"])
for key in re.findall(r'data-i18n(?:-title|-aria-label|-placeholder|-alt)?="([^"]+)"', (ROOT / "viewer.html").read_text(encoding="utf-8")):
    assert key in LOCALES["tr"], key

def point(page, x, y):
    box = page.locator("#editorCanvas").bounding_box()
    w, h = page.locator("#editorCanvas").evaluate("(c) => [c.width,c.height]")
    return box["x"] + x * box["width"] / w, box["y"] + y * box["height"] / h

def stroke(page, points):
    page.mouse.move(*point(page, *points[0]))
    page.mouse.down()
    for p in points[1:]:
        page.mouse.move(*point(page, *p), steps=6)
    page.mouse.up()

def pixel(page, x, y):
    return page.evaluate("([x,y]) => [...editorCanvas.getContext('2d').getImageData(x,y,1,1).data]", [x,y])

def near_color(pixel, rgb):
    return all(abs(a-b) <= 28 for a,b in zip(pixel, rgb))

def select_tool(page, tool):
    page.locator(f'[data-tool="{tool}"]').click()
    assert page.locator(f'[data-tool="{tool}"]').get_attribute("aria-pressed") == "true"

def assert_ops(page, n):
    assert page.evaluate("ed.state.ops.length") == n, page.evaluate("ed.state.ops")

with tempfile.TemporaryDirectory(prefix="fullsnap-editor-") as profile, sync_playwright() as p:
    args = dict(headless=True, args=[f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}","--no-sandbox"],
                viewport={"width":1260,"height":950})
    executable = os.environ.get("CHROMIUM_EXECUTABLE")
    if not executable and not Path(p.chromium.executable_path).is_file():
        executable = next((path for name in ("chromium", "chromium-browser", "google-chrome") if (path := shutil.which(name))), None)
    if executable:
        args["executable_path"] = executable
        args["ignore_default_args"] = ["--disable-extensions"]
    else:
        args["channel"] = "chromium"
    ctx = p.chromium.launch_persistent_context(profile, **args)
    errors = []
    try:
        worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=15000)
        extension = worker.url.split("/")[2]
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"chrome-extension://{extension}/viewer.html")
        page.locator("#emptyState").wait_for(state="visible")
        page.evaluate("""async () => {
            await chrome.storage.local.set({uiLanguage:'tr'});
            const c=document.createElement('canvas');c.width=800;c.height=1400;
            const g=c.getContext('2d');g.fillStyle='#ffffff';g.fillRect(0,0,800,1400);
            const b=await new Promise(r=>c.toBlob(r));
            await saveCaptureRecord({id:'synthetic-editor',title:'Synthetic editor test',url:'https://example.invalid',
              blob:b,width:800,height:1400,sizeBytes:b.size,ext:'png',outputFormat:'png',createdAt:Date.now(),autoDownload:false});
        }""")
        page.goto(f"chrome-extension://{extension}/viewer.html?id=synthetic-editor")
        page.locator("#editBtn").click()
        page.locator("#editorCanvas").wait_for(state="visible")
        page.wait_for_function("() => ed && ed.base.width === 800")
        assert page.locator('[data-tool="pen"]').get_attribute("aria-pressed") == "true"
        assert page.locator('[data-tool="pen"]').inner_text() == "Kalem"
        assert page.locator('#editorTools [data-tool]').count() == 9
        assert page.locator('#editorPalette [data-color]').count() == 6
        print("PASS default pen, 9 tools, 6 colors, TR")
        # Bent path proves freehand rather than a straight segment between endpoints.
        stroke(page, [(100,100),(220,100),(220,240)])
        assert_ops(page, 1)
        assert page.evaluate("ed.state.ops[0].points.length") > 3
        assert near_color(pixel(page, 160,100),[239,68,68]),pixel(page,160,100)
        assert near_color(pixel(page, 220,160),[239,68,68]),pixel(page,220,160)
        assert pixel(page,160,170) == [255,255,255,255]
        # A complete stroke is exactly one undo/redo command.
        page.locator("#edUndoBtn").click(); assert_ops(page,0)
        assert pixel(page,160,100) == [255,255,255,255]
        page.locator("#edRedoBtn").click(); assert_ops(page,1)
        assert near_color(pixel(page,160,100),[239,68,68])
        print("PASS actual bent-path pixels and atomic undo/redo")
        # Select a preset and thickness, tap to draw a dot.
        page.locator('[data-color="#2563eb"]').click()
        page.locator('[data-size="1.5"]').click()
        stroke(page, [(300,100)])
        assert_ops(page,2)
        assert page.evaluate("ed.state.ops[1].size") == 1.5
        assert near_color(pixel(page,300,100),[37,99,235])
        # Circle edges are antialiased: check interior and aggregate coverage, not exact boundary RGB.
        assert near_color(pixel(page,301,100),[37,99,235])
        coverage = page.evaluate("""() => {
            const rgba = editorCanvas.getContext('2d').getImageData(296,96,9,9).data;
            let count=0;for(let i=0;i<rgba.length;i+=4) if(rgba[i] < 240 && rgba[i+1] < 240) count++;
            return count;
        }""")
        assert 12 <= coverage <= 36, coverage
        # Native color input programmatic input event exercises real handler without OS dialog.
        page.locator("#editorColor").evaluate("(c) => {c.value='#8040a0';c.dispatchEvent(new Event('input',{bubbles:true}));}")
        stroke(page,[(350,100),(390,100)])
        assert near_color(pixel(page,370,100),[128,64,160])
        assert not page.locator('#editorPalette [data-color][aria-pressed="true"]').count()
        print("PASS one-click dot, swatch, thickness, custom color")
        # Native mouse drag then cancellation via Escape and synthetic pointercancel.
        page.mouse.move(*point(page,400,100));page.mouse.down();page.mouse.move(*point(page,460,100),steps=5)
        page.keyboard.press("Escape");page.mouse.up()
        assert_ops(page,3)
        assert pixel(page,430,100)==[255,255,255,255]
        page.mouse.move(*point(page,400,120));page.mouse.down();page.mouse.move(*point(page,460,120),steps=5)
        page.evaluate("editorCanvas.dispatchEvent(new PointerEvent('pointercancel',{pointerId:ed.drag.pointerId,bubbles:true}))")
        page.mouse.up();assert_ops(page,3)
        assert pixel(page,430,120)==[255,255,255,255]
        select_tool(page,"arrow")
        page.keyboard.press("p")
        assert page.locator('[data-tool="pen"]').get_attribute("aria-pressed") == "true"
        # Discard confirmation rejected, remains editing.
        page.once("dialog", lambda d: d.dismiss())
        page.locator("#edCancelBtn").click(); assert_ops(page,3)
        print("PASS Escape, pointercancel, P shortcut, discard safeguard")
        # Crop and frame must transform existing stroke but not destroy it.
        select_tool(page,"crop")
        stroke(page,[(50,50),(500,300)])
        assert page.evaluate("ed.state.crop") == {"x":50,"y":50,"w":450,"h":250}
        assert near_color(pixel(page,110,50),[239,68,68])
        page.locator("#editorFrameSelect").select_option("dark")
        metrics=page.evaluate("getFrameMetrics(ed.state,ed.base)")
        assert metrics["pad"] > 0
        assert near_color(pixel(page,110+metrics["pad"],50+metrics["pad"]+metrics["barH"]),[239,68,68])
        page.locator("#edUndoBtn").click()
        assert page.evaluate("ed.state.frame") == "none"
        page.locator("#edRedoBtn").click()
        assert page.evaluate("ed.state.frame") == "dark"
        page.evaluate("chrome.storage.local.set({uiLanguage:'en'})")
        page.wait_for_function("() => document.documentElement.lang==='en'")
        assert page.locator('[data-tool="pen"]').inner_text()=="Pen"
        assert page.locator('[data-color="#2563eb"]').get_attribute("aria-label")=="Blue"
        if os.environ.get("EDITOR_SCREENSHOT"):
            page.screenshot(path=os.environ["EDITOR_SCREENSHOT"])
        page.locator("#edApplyBtn").click()
        page.locator("#editor").wait_for(state="hidden")
        page.wait_for_function("() => currentRecord && currentRecord.original")
        result=page.evaluate("""async () => {
            const r=await getCaptureRecord('synthetic-editor');
            const b=await createImageBitmap(r.blob);
            const c=document.createElement('canvas');c.width=b.width;c.height=b.height;
            const g=c.getContext('2d');g.drawImage(b,0,0);
            return {mime:r.blob.type,w:r.width,h:r.height,original:r.original.width,pixel:[...g.getImageData(154,132,1,1).data]};
        }""")
        assert (result["w"],result["h"]) == (metrics["outW"],metrics["outH"]),result
        assert result["mime"]=="image/png" and result["original"]==800,result
        # Pixel at crop/frame adjusted original 160,100 (pad44 and bar38).
        assert near_color(result["pixel"],[239,68,68]),result
        print("PASS crop, frame, frame undo/redo, live EN, apply stored real PNG")
        # Restore and exercise actual-size scrolling at narrow viewport.
        page.once("dialog",lambda d:d.accept())
        with page.expect_navigation():
            page.locator("#restoreBtn").click()
        page.locator("#restoreBtn").wait_for(state="hidden")
        page.wait_for_function("() => currentRecord && !currentRecord.original")
        page.set_viewport_size({"width":390,"height":844})
        page.locator("#editBtn").click();page.wait_for_function("() => ed && ed.base.width===800")
        assert page.locator('[data-tool="pen"]').get_attribute("aria-pressed")=="true"
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator('[data-ed-zoom="actual"]').click()
        scroll=page.evaluate("""() => {
          const stage=document.querySelector('.editor-stage');
          const canvas=document.querySelector('#editorCanvas');
          return {w:canvas.getBoundingClientRect().width,scrollWidth:stage.scrollWidth,
            clientWidth:stage.clientWidth,reachable:canvas.getBoundingClientRect().left>=stage.getBoundingClientRect().left};
        }""")
        assert scroll["w"]==800 and scroll["scrollWidth"]>scroll["clientWidth"] and scroll["reachable"],scroll
        page.locator('[data-ed-zoom="fit"]').click()
        assert page.evaluate("document.querySelector('.editor-stage').scrollWidth <= document.querySelector('.editor-stage').clientWidth")
        assert page.locator("#edApplyBtn").is_visible() and page.locator("#edCancelBtn").is_visible()
        if os.environ.get("EDITOR_NARROW_SCREENSHOT"):
            page.screenshot(path=os.environ["EDITOR_NARROW_SCREENSHOT"])
        print("PASS narrow toolbar wrapping, Fit/100%, stage horizontal scroll, reachable actions")
        assert not errors,errors
    finally:
        ctx.close()
