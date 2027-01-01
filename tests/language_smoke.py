"""Isolated Chromium language regression; requires Python Playwright + Chromium."""
from pathlib import Path
import json,re,tempfile
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
TRANSLATIONS={lang:json.loads((ROOT/'_locales'/lang/'messages.json').read_text(encoding='utf-8')) for lang in ('tr','en')}
assert set(TRANSLATIONS['en'])==set(TRANSLATIONS['tr'])
def message(lang,key):return TRANSLATIONS[lang][key]['message']
for name in ('popup.html','viewer.html'):
    html=(ROOT/name).read_text(encoding='utf-8')
    for key in re.findall(r'data-i18n(?:-title|-placeholder|-alt|-aria-label)?="([^"]+)"',html):
        assert key in TRANSLATIONS['tr'], (name,key)
# Every literal translation/action key used in JavaScript has a catalog entry.
for file in ('popup.js','viewer.js','background.js','pdf.js'):
    source=(ROOT/file).read_text(encoding='utf-8')
    for key in re.findall(r"\b(?:t|localError)\('([^']+)'",source):
        assert key in TRANSLATIONS['tr'], (file,key)
print("PASS catalog keys:",len(TRANSLATIONS['tr']))

def assert_page(page,lang):
    page.wait_for_function("(lang) => document.documentElement.lang === lang && document.documentElement.dataset.i18nReady === 'true'",arg=lang)
    values=page.evaluate("""() => [...document.querySelectorAll('[data-i18n],[data-i18n-title],[data-i18n-alt]')].flatMap(el => [['data-i18n',el.textContent],['data-i18n-title',el.title],['data-i18n-alt',el.alt]].filter(([a]) => el.hasAttribute(a)).map(([a,value]) => [el.getAttribute(a),value]))""")
    for key,val in values:
        # The viewer's record-specific dynamic text may replace its static placeholder.
        if key in ('viewerTitle','viewerWarningTruncated','viewerEmptyState'):continue
        assert val==message(lang,key),(key,val,message(lang,key))
def launch(p,profile):
    context=p.chromium.launch_persistent_context(str(profile),channel='chromium',headless=True,
        args=[f'--disable-extensions-except={ROOT}',f'--load-extension={ROOT}'],viewport={'width':430,'height':1000})
    worker=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker',timeout=15000)
    extension=worker.url.split('/')[2]
    worker.evaluate("async () => await languageReady")
    return context,worker,extension
with tempfile.TemporaryDirectory(prefix='fullsnap-lang-') as tmp,sync_playwright() as p:
    ctx,worker,eid=launch(p,Path(tmp))
    try:
        popup=ctx.new_page()
        errors=[]
        popup.on('pageerror',lambda exc:errors.append(str(exc)))
        popup.goto(f'chrome-extension://{eid}/popup.html')
        popup.locator('#languageSelect').wait_for()
        popup.wait_for_function("() => !document.querySelector('#languageSelect').disabled")
        browser_lang=popup.evaluate("chrome.i18n.getUILanguage()")
        # Open viewer before switching to exercise live update of existing tabs.
        empty=ctx.new_page();empty.on('pageerror',lambda exc:errors.append(str(exc)))
        empty.goto(f'chrome-extension://{eid}/viewer.html')
        empty.locator('#emptyState').wait_for(state='visible')
        popup.bring_to_front()
        for lang in ('tr','en','tr','en'):
            popup.select_option('#languageSelect',lang)
            popup.wait_for_function("() => !document.querySelector('#languageSelect').disabled")
            assert_popup=popup.locator('#captureFullBtn').inner_text().strip()
            assert_page(popup,lang);assert_page(empty,lang)
            assert assert_popup==message(lang,'btnCaptureFull'),assert_popup
            assert empty.locator('#pageTitle').inner_text()==message(lang,'imageNotFound')
            assert empty.locator('#pdfLinksText').inner_text()==message(lang,'pdfLinksNone')
            assert popup.evaluate("async () => (await chrome.storage.local.get('uiLanguage')).uiLanguage")==lang
            popup.wait_for_function("async (expected) => (await chrome.action.getTitle({})) === expected",arg=message(lang,'actionTitle'))
            # Observe actual contextMenus.create calls on the real extension service worker,
            # while still invoking the native API. Chrome does not expose a menu list API.
            menu=worker.evaluate("""async () => { const original=chrome.contextMenus.create;const labels=[];chrome.contextMenus.create=(opts,cb)=>{labels.push(opts.title);return original(opts,cb)};try{await createContextMenus();return labels}finally{chrome.contextMenus.create=original} }""")
            assert menu==['FullSnap',*[message(lang,k) for k in ('menuFull','menuVisible','menuRegion','menuElement','menuCopyVisible')]],menu
            status=popup.evaluate("chrome.runtime.sendMessage({type:'CANCEL_CAPTURE'})")
            assert not status['ok'] and status['error']==message(lang,'errNoActiveCapture')
            assert status['errorKey']=='errNoActiveCapture'
            progress=worker.evaluate("([key,sub]) => t(key,sub)",['statusCapturingSection',['2','6']])
            assert progress==message(lang,'statusCapturingSection').replace('$1','2').replace('$2','6')
            # Exercise the actual picker functions in a synthetic page, via their
            # function bodies serialized by the isolated service worker.
            sample=ctx.new_page();sample.set_content('<main style="height:1100px">Test fixture only</main>')
            for picker,hintkey,selector in [('pickRegionInPage','hintRegionPicker','#__ts_region_overlay'),('pickElementInPage','hintElementPicker','#__ts_element_overlay')]:
                body=worker.evaluate(f'() => {picker}.toString()')
                hint=worker.evaluate('key => t(key)',hintkey)
                sample.evaluate("([body,hint]) => { window.pickerResult = (new Function('return (' + body + ')'))()(hint); }",[body,hint])
                sample.locator(selector).wait_for()
                assert hint in sample.locator(selector).text_content(), (picker,lang)
                sample.keyboard.press('Escape')
                assert sample.evaluate("window.pickerResult") is None
            sample.close();popup.bring_to_front()
            # Actual popup interaction on an extension-owned tab: restricted page
            # must report a translated error rather than a native-language exception.
            popup.locator('#captureFullBtn').click()
            popup.locator('#errorBox').wait_for(state='visible')
            assert popup.locator('#errorBox').inner_text()==message(lang,'errRestrictedUrl')
            popup.wait_for_function("() => !document.querySelector('#languageSelect').disabled")
            popup.evaluate("clearMessages()")
            popup.locator('body').screenshot(path=str(ROOT/'docs'/f'popup-{lang}.png'))
            print('PASS popup/viewer/menu/action/errors/pickers:',lang,'browser locale:',browser_lang)
        # Change language in popup and verify opened populated viewer remains in place;
        # use synthetic local capture data, never real browser profile captures.
        empty.evaluate("""async () => {
            const c=document.createElement('canvas');c.width=40;c.height=60;
            const g=c.getContext('2d');g.fillStyle='#396a88';g.fillRect(0,0,40,60);
            const b=await new Promise(r=>c.toBlob(r));
            await saveCaptureRecord({id:'test-lang',title:'Synthetic test',url:'https://example.invalid',blob:b,parts:[{blob:b,width:40,height:60},{blob:b,width:40,height:60}],width:40,height:120,sizeBytes:b.size*2,ext:'png',outputFormat:'pdf',createdAt:Date.now(),autoDownload:false,partial:true});
        }""")
        empty.goto(f'chrome-extension://{eid}/viewer.html?id=test-lang')
        empty.wait_for_function("() => document.querySelectorAll('img.preview-img').length===2")
        assert empty.locator('#warningBanner').inner_text()==message('en','viewerWarningPartial')
        assert empty.locator('img.preview-img').nth(1).get_attribute('alt')=='Full page screenshot (part 2)'
        popup.bring_to_front();popup.select_option('#languageSelect','tr')
        assert_page(popup,'tr');assert_page(empty,'tr')
        assert empty.locator('#pageTitle').inner_text()=='Synthetic test'
        assert empty.locator('#warningBanner').inner_text()==message('tr','viewerWarningPartial')
        assert empty.locator('img.preview-img').nth(1).get_attribute('alt')=='Tam sayfa ekran görüntüsü (parça 2)'
        popup.select_option('#languageSelect','en');assert_page(empty,'en')
        pdf=empty.evaluate("""async () => {const record=await getCaptureRecord('test-lang'); const observed=[];const original=makeStampJpeg;makeStampJpeg=(left,right,...rest)=>{observed.push(right);return original(left,right,...rest)};try{const blob=await createPdfFromImageParts(record.parts,{mode:'a4',stamp:{url:record.url,date:1700000000000}});return {header:await blob.slice(0,5).text(),stamp:observed}} finally{makeStampJpeg=original}}""")
        assert pdf['header']=='%PDF-' and any('Page 1/' in s for s in pdf['stamp']),pdf
        print('PASS populated viewer language switch retains record and actual PDF page stamp:',pdf['stamp'])
        assert not errors,errors
    finally:ctx.close()
    # Reload the exact isolated profile: setting must survive service-worker/browser restart.
    ctx,worker,eid=launch(p,Path(tmp))
    try:
        popup=ctx.new_page();popup.goto(f'chrome-extension://{eid}/popup.html')
        assert_page(popup,'en')
        assert popup.evaluate("getLanguage()")=='en'
        assert worker.evaluate("getLanguage()")=='en'
        print('PASS persistent language after complete browser restart')
    finally:ctx.close()
