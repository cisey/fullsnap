"""Synthetic, real Chromium extension + generated PDF regression. No personal data/profile.
Run: python tests/pdf_privacy_smoke.py [optional CHROMIUM_EXECUTABLE].
"""
from pathlib import Path
import base64
import os
import re
import shutil
import tempfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
MASK_URL = 'https://example.invalid/secret-redacted-127'
CROP_URL = 'https://example.invalid/secret-cropped-342'
OUTSIDE_URL = 'https://example.invalid/secret-outside-489'
GOOD_URL = 'https://example.invalid/visible-page?ok=1'
MAIL_URL = 'mailto:legitimate@example.invalid'
EDGE_URL = 'https://example.invalid/secret-frame-corner-853'
LEGACY_URL = 'https://example.invalid/legacy-secret-654'
url_markers = [MASK_URL, CROP_URL, OUTSIDE_URL, GOOD_URL, MAIL_URL, EDGE_URL, LEGACY_URL]
LINKS = [
    dict(x=110, y=100, w=80, h=30, url=MASK_URL),
    dict(x=310, y=100, w=80, h=30, url=MASK_URL), # duplicate hidden target
    dict(x=35, y=250, w=40, h=30, url=CROP_URL), # partial crop
    dict(x=20, y=350, w=20, h=30, url=OUTSIDE_URL), # entirely outside crop
    dict(x=250, y=300, w=80, h=30, url=GOOD_URL), # remains visible
    dict(x=220, y=170, w=70, h=30, url=MAIL_URL), # remains visible
    dict(x=52, y=383, w=12, h=12, url=EDGE_URL), # bottom rounded frame corner
    dict(x=250, y=180, w=40, h=30, url='javascript:alert(1)'),
    dict(x=250, y=220, w=40, h=30, url='https://account:secret@example.invalid/cred'),
]

def point(page, x, y):
    box = page.locator('#editorCanvas').bounding_box()
    w, h = page.locator('#editorCanvas').evaluate('(c) => [c.width,c.height]')
    return box['x'] + x * box['width'] / w, box['y'] + y * box['height'] / h

def drag(page, tool, start, end):
    page.locator(f'[data-tool="{tool}"]').click()
    page.mouse.move(*point(page, *start)); page.mouse.down()
    page.mouse.move(*point(page, *end), steps=8); page.mouse.up()

def open_editor(page):
    page.locator('#editBtn').click()
    page.locator('#editorCanvas').wait_for(state='visible')
    page.wait_for_function('() => ed && ed.base.width > 0')

def apply(page):
    with page.expect_navigation():
        page.locator('#edApplyBtn').click()
    page.wait_for_function('() => currentRecord && currentRecord.original')

def open_record(page, ext, ident):
    page.goto(f'chrome-extension://{ext}/viewer.html?id={ident}')
    page.wait_for_function('() => currentRecord')

def download_pdf(page, mode):
    # Intercept only the final download boundary, preserving actual UI and PDF builder.
    page.evaluate("""() => {
      window.pdfBytesForTest = null;
      triggerBlobDownload = async blob => {
        const b = new Uint8Array(await blob.arrayBuffer());
        let s=''; for(const x of b) s+=String.fromCharCode(x);
        window.pdfBytesForTest = btoa(s);
      };
      window.stampTextsForTest=[];
      const make=makeStampJpeg;
      makeStampJpeg=(left,right,...rest)=>{window.stampTextsForTest.push(left);return make(left,right,...rest)};
    }""")
    page.locator('#downloadPdfSingleBtn' if mode == 'single' else '#downloadPdfA4Btn').click()
    page.wait_for_function('() => typeof window.pdfBytesForTest === "string"')
    data = base64.b64decode(page.evaluate('window.pdfBytesForTest'))
    assert data.startswith(b'%PDF-1.4') and data.endswith(b'%%EOF\n')
    return data

def check_pdf(data, permitted):
    for url in url_markers:
        assert (url.encode() in data) == (url in permitted), (url, permitted)
    assert b'javascript:' not in data and b'account:secret' not in data
    annotations = re.findall(rb'/Subtype /Link /Border \[0 0 0\] /Rect \[([^]]+)\] /A << /Type /Action /S /URI /URI \(([^)]*)\)', data)
    assert set(a[1].decode() for a in annotations) == set(permitted), annotations
    # Coordinates are valid non-empty PDF rectangles.
    for rect, _ in annotations:
        x1,y1,x2,y2 = map(float, rect.split())
        assert 0 <= x1 < x2 and 0 <= y1 < y2

with tempfile.TemporaryDirectory(prefix='fullsnap-privacy-') as profile, sync_playwright() as p:
    args = dict(headless=True, args=[f'--disable-extensions-except={ROOT}', f'--load-extension={ROOT}', '--no-sandbox'],
                viewport={'width':1260,'height':950})
    executable = os.environ.get('CHROMIUM_EXECUTABLE')
    if not executable and not Path(p.chromium.executable_path).is_file():
        executable = next((path for name in ('chromium','chromium-browser','google-chrome') if (path:=shutil.which(name))), None)
    if executable:
        args['executable_path']=executable; args['ignore_default_args']=['--disable-extensions']
    else:
        args['channel']='chromium'
    ctx = p.chromium.launch_persistent_context(profile, **args)
    errors=[]
    try:
        worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=15000)
        ext = worker.url.split('/')[2]
        page = ctx.new_page()
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(f'chrome-extension://{ext}/viewer.html')
        page.locator('#emptyState').wait_for(state='visible')

        page.evaluate("""async links => {
          await chrome.storage.local.set({uiLanguage:'en'});
          const c=document.createElement('canvas');c.width=400;c.height=600;
          const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
          g.fillStyle='#222'; g.fillText('FAKE PRIVATE LINK',120,115);
          const blob=await new Promise(r=>c.toBlob(r));
          const base={title:'Synthetic capture',url:'https://user:pw@example.invalid/page?secret-token=123#private',
              blob,width:400,height:600,sizeBytes:blob.size,filename:'synthetic.png',ext:'png',
              outputFormat:'png',createdAt:1700000000000,autoDownload:false};
          await saveCaptureRecord({...base,id:'new',pdfLinkPolicy:1,links});
          await saveCaptureRecord({...base,id:'legacy',links:[{x:50,y:50,w:60,h:30,url:'https://example.invalid/legacy-secret-654'}]});
          await saveCaptureRecord({...base,id:'legacy-edit',links:[{x:50,y:50,w:60,h:30,url:'https://example.invalid/legacy-secret-654'}],original:{blob,width:400,height:600,sizeBytes:blob.size,links:[{x:50,y:50,w:60,h:30,url:'https://example.invalid/legacy-secret-654'}]}});
        }""",LINKS)
        open_record(page,ext,'new')
        assert page.locator('#pdfLinksCheck').is_checked()
        assert not page.locator('#pdfLinksCheck').is_disabled()
        for mode in ('single','a4'):
            check_pdf(download_pdf(page,mode),{MASK_URL,CROP_URL,OUTSIDE_URL,GOOD_URL,MAIL_URL,EDGE_URL})
        page.locator('#pdfLinksCheck').uncheck()
        for mode in ('single','a4'):
            check_pdf(download_pdf(page,mode),set())
        print('PASS ordinary new capture hyperlinks, URI scheme policy, and both modes image-only option')

        open_editor(page)
        drag(page,'blur',(105,95),(145,125)) # even partial intersection, duplicate removed
        assert page.evaluate('ed.state.ops[0].t')=='blur'
        page.locator('#edUndoBtn').click()
        assert page.evaluate('ed.state.ops.length')==0
        page.locator('#edRedoBtn').click()
        assert page.evaluate('ed.state.ops[0].t')=='blur'
        apply(page)
        for mode in ('single','a4'):
            check_pdf(download_pdf(page,mode),{CROP_URL,OUTSIDE_URL,GOOD_URL,MAIL_URL,EDGE_URL})
        assert MASK_URL not in str(page.evaluate('currentRecord.links'))
        assert MASK_URL in str(page.evaluate('currentRecord.original.links')), 'Restore intentionally retains original locally'
        print('PASS actual drag/undo/redo/apply: partial blur and duplicate URI removed from saved PDF metadata')

        open_editor(page)
        drag(page,'crop',(50,50),(390,400))
        page.locator('#editorFrameSelect').select_option('light')
        metrics=page.evaluate('getFrameMetrics(ed.state,ed.base)')
        apply(page)
        assert page.evaluate('currentRecord.pdfLinkPolicy')==1
        links=page.evaluate('currentRecord.links')
        assert {lk['url'] for lk in links} == {GOOD_URL,MAIL_URL}, links
        expected_x=250-50+metrics['pad']; expected_y=300-50+metrics['pad']+metrics['barH']
        good=next(lk for lk in links if lk['url']==GOOD_URL)
        assert abs(good['x']-expected_x)<2 and abs(good['y']-expected_y)<2,good
        page.locator('#pdfStampCheck').check()
        for mode in ('single','a4'):
            check_pdf(download_pdf(page,mode),{GOOD_URL,MAIL_URL})
            assert set(page.evaluate('window.stampTextsForTest'))=={'https://example.invalid/page'}
        print('PASS second edit crop+frame: clipping/corner/old redactions do not restore; valid annotation coordinates & sanitized footer')

        # Explicit restore returns the unredacted original (and original links), by design.
        page.once('dialog',lambda d:d.accept())
        with page.expect_navigation():
            page.locator('#restoreBtn').click()
        page.wait_for_function('() => currentRecord && !currentRecord.original')
        check_pdf(download_pdf(page,'single'),{MASK_URL,CROP_URL,OUTSIDE_URL,GOOD_URL,MAIL_URL,EDGE_URL})
        print('PASS explicit restore returns original; no phantom automatic restoration')

        for ident in ('legacy','legacy-edit'):
            open_record(page,ext,ident)
            assert page.locator('#pdfLinksCheck').is_disabled() and not page.locator('#pdfLinksCheck').is_checked()
            assert 'older capture' in page.locator('#pdfLinksText').inner_text()
            page.evaluate('pdfLinksCheck.checked=true') # even forcing checkbox must fail closed
            check_pdf(download_pdf(page,'single'),set())
        page.once('dialog',lambda d:d.accept())
        with page.expect_navigation():
            page.locator('#restoreBtn').click()
        page.wait_for_function('() => currentRecord && !currentRecord.original')
        check_pdf(download_pdf(page,'a4'),set())
        open_editor(page)
        drag(page,'pen',(20,20),(35,35))
        apply(page)
        assert page.locator('#pdfLinksCheck').is_disabled()
        check_pdf(download_pdf(page,'a4'),set())
        print('PASS old unedited/edited records, forced checkbox, restore/re-edit all fail closed')

        # Real background finalizer creates a new synthetic record with auto-mask.
        # The caller-provided metadata must be discarded even if it contains a link.
        result=worker.evaluate("""async links => {
          const c=new OffscreenCanvas(400,600);
          const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,400,600);
          return await finalizeAndOpenViewer({canvas:c,links,tab:{title:'Synthetic auto-mask',url:'https://example.invalid'},format:'png',quality:.9,autoDownload:false,maskSensitive:true,truncated:false});
        }""",LINKS)
        open_record(page,ext,result['id'])
        assert page.evaluate("currentRecord.pdfLinkPolicy===1 && currentRecord.pdfLinksDisabledReason==='mask' && currentRecord.links.length===0")
        assert page.locator('#pdfLinksCheck').is_disabled()
        for mode in ('single','a4'):
            check_pdf(download_pdf(page,mode),set())
        print('PASS actual background finalizer with auto-mask discards supplied URLs and exports no annotations')
        result=worker.evaluate("""async links => {
          const c=new OffscreenCanvas(400,600);
          const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,400,600);
          return await finalizeAndOpenViewer({canvas:c,links,tab:{title:'Synthetic ordinary',url:'https://example.invalid'},format:'png',quality:.9,autoDownload:false,maskSensitive:false,truncated:false});
        }""",LINKS)
        open_record(page,ext,result['id'])
        assert page.evaluate("currentRecord.pdfLinkPolicy===1 && currentRecord.pdfLinksDisabledReason===null")
        assert page.locator('#pdfLinksCheck').is_checked()
        check_pdf(download_pdf(page,'single'),{MASK_URL,CROP_URL,OUTSIDE_URL,GOOD_URL,MAIL_URL,EDGE_URL})
        check_pdf(download_pdf(page,'a4'),{MASK_URL,CROP_URL,OUTSIDE_URL,GOOD_URL,MAIL_URL,EDGE_URL})
        print('PASS actual ordinary background finalizer retains valid clickable PDF annotations')
        assert not errors,errors
    finally:
        ctx.close()
