# FullSnap

**Dil / Language:** [Türkçe](#tr) | [English](#en)

---

<div align="center">
  <img src="icons/icon128.png" width="88" height="88" alt="FullSnap logo">

  ![Version](https://img.shields.io/badge/version-1.6.1-2563eb)
  ![Manifest](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4)
  ![License](https://img.shields.io/badge/license-MIT-16a34a)
  ![Local processing](https://img.shields.io/badge/processing-local-0f766e)
</div>

<a id="tr"></a>

## Türkçe

**Ekranın görünen kısmıyla yetinmeyin.**

Tam sayfa ekran görüntüsü, seçili alan, HTML öğesi ve PDF yakalama eklentisi.

<div align="center">
  <img src="docs/popup-tr.png" alt="FullSnap 1.6.1 gerçek Türkçe yakalama menüsü" width="320">
</div>

### Özellikler

| Yakalama | Düzenleme ve çıktı |
| --- | --- |
| Tam sayfa, görünür alan, seçili bölge veya HTML öğesi | PNG, JPEG, WebP ve PDF (A4 veya tek sayfa) |
| Kaydırılan içerikleri ve sabit menüleri yönetme | PDF'e tıklanabilir bağlantılar ve isteğe bağlı tarih/adres |
| 3 veya 5 saniye gecikmeli yakalama; iptal veya erken bitir | Kırpma, bulanıklaştırma, ok, kutu, fosforlu vurgulama, büyüteç, metin ve adım numarası |
| İsteğe bağlı çerez uyarısı gizleme ve form alanı maskeleme | Panoya kopyalama, çerçeve, son 10 yakalama ve orijinale dönme |

**Ücretsiz · Reklamsız · Filigransız · Hesap gerektirmez**

Tarayıcı dilinden bağımsız, tercihlerdeki **Dil** menüsünden seçilebilen ve cihazda saklanan Türkçe/İngilizce arayüz; açık/koyu sistem temasına uyum. Uzun sayfalarda görüntüleri bölümlere ayırarak birleştirir; tarayıcı ve sayfa yapısına bağlı sınırlar aşağıdadır.

### Kurulum

FullSnap açık kaynaklı, Manifest V3 kullanan Chrome eklentisidir. Chromium tabanlı tarayıcılar için tasarlanmıştır.

1. [Kaynak ZIP'i indir](https://github.com/cisey/fullsnap/archive/refs/heads/main.zip) ve ayrı bir klasöre çıkar.
2. Chrome'da `chrome://extensions/` sayfasını aç.
3. **Geliştirici modu**'nu etkinleştir; **Paketi açılmış öğe yükle** seçeneğiyle `manifest.json` bulunan klasörü seç.
4. FullSnap'i araç çubuğuna sabitle.

Edge'de benzer kurulum ekranı `edge://extensions/` adresindedir. Diğer Chromium tarayıcılarının desteği sürümlerine göre değişebilir. Chrome Web Mağazası'nda yayımlandığı iddia edilmemektedir.

### Kullanım

1. Yakalayacağın web sayfasını aç.
2. FullSnap simgesine tıkla veya **Alt + Shift + S** kısayolunu kullan.
3. Dosya biçimini seç ve tam sayfa/görünür alan/seçili alan/HTML öğesi modlarından birini başlat.
4. Önizlemede görüntüyü incele, gerektiğinde düzenle, kaydet veya panoya kopyala.

Dil tercihini yakalama menüsünde **Dil** alanından değiştir. Önizleme, sağ tıklama menüsü ve yakalama mesajları aynı dili kullanır.

Uzun yakalamayı bırakmak için **Yakalamayı İptal Et**, o ana kadar alınan görüntüyü kaydetmek için **Burada Bitir ve Kaydet** seçeneklerini kullan.

### Gizlilik ve izinler

Yakalama, birleştirme, düzenleme ve PDF üretimi tarayıcıda gerçekleşir. Uygulamada hesap açma, reklam veya ekran görüntülerini bir sunucuya gönderme özelliği bulunmaz. Yakalama geçmişi IndexedDB'de, tercihler tarayıcının yerel depolamasında saklanır.

| İzin | Neden? |
| --- | --- |
| `activeTab` | Kullanıcının seçtiği aktif sekmeyi yakalamak |
| `scripting` | Sayfayı kaydırmak, alan/öğe seçmek ve geçici görsel değişiklikler yapmak |
| `downloads` | PNG, JPEG, WebP veya PDF dosyasını kaydetmek |
| `storage` | Dil, biçim, kalite ve diğer kullanıcı tercihlerini hatırlamak |
| `contextMenus` | Sağ tıklama menüsünden yakalamayı başlatmak |

Otomatik maskeleme her hassas bilgiyi algılayamayabilir. Otomatik maskelemede PDF bağlantıları kapatılır; düzenleyicide bulanıklaştırılan veya kısmen kırpılan bağlantılar tamamen çıkarılır. 1.6.3 öncesi kayıtlarda maskeleme geçmişi bilinmediğinden PDF bağlantıları kapalıdır; yeniden yakalayarak bağlantıları kullanabilirsin. PDF bağlantıları seçeneğini kaldırarak yalnız görsel içeren bir PDF üretebilirsin. Adres damgasından ve yeni çerçeve adreslerinden sorgu, parça ve kimlik bilgileri çıkarılır; yol kısmı yine hassas olabilir. Pikselleştirme kesin redaksiyon değildir: paylaşmadan önce çıktıyı incele. Önceki dışa aktarımlar değişmez; orijinal yakalama yerel geçmişte saklanabilir ve Orijinale Dön ile eski içerik geri gelir.

### Sınırlamalar

- Chrome güvenlik kuralları nedeniyle sistem sayfaları ve Chrome Web Mağazası gibi bazı sayfalar yakalanamaz.
- Toplam yakalama yüksekliği yaklaşık 160.000 piksel ile sınırlıdır. Çok büyük görüntüler parçalı olabilir; bu görüntülerde düzenleme ve kopyalama sınırlamaları vardır.
- Dinamik, sonsuz kaydırmalı ya da karmaşık iç kaydırma alanı olan sayfalarda sonuçlar değişebilir.
- Sürüm 1.6.1, gerçek kullanımda olan v1.6 kaynaklarına dil seçimi ekler; her Chromium tarayıcısında ayrı kabul testi yapıldığı anlamına gelmez. Tarayıcının yönettiği eklenti adı ve kısayol ayarları manifestin tarayıcı dilini izler.

### Kaynak yapısı

```text
manifest.json        Manifest V3 ve izinler
background.js        Yakalama ve görüntü birleştirme
popup.*              Yakalama menüsü ve tercihler
viewer.*             Önizleme, düzenleme ve dışa aktarma
pdf.js               Yerel PDF oluşturucu
db.js                IndexedDB yakalama geçmişi
i18n.js              Dil tercihi ve çeviri yükleyicisi
_locales/            Türkçe ve İngilizce çeviriler
icons/               Eklenti simgeleri
```

### Lisans

[MIT](LICENSE) · © 2026 cisey

---

<a id="en"></a>

## English

**See more than just the visible screen.**

Full-page screenshot, selected area, HTML element and PDF capture extension.

<div align="center">
  <img src="docs/popup-en.png" alt="FullSnap 1.6.1 real English capture menu" width="320">
</div>

### Features

| Capture | Editing and export |
| --- | --- |
| Full page, visible area, selected region or HTML element | PNG, JPEG, WebP and PDF (A4 or single page) |
| Manage scrolling content and fixed menus | Clickable links in PDFs and optional date/URL |
| Capture with a 3- or 5-second delay; cancel or finish early | Crop, blur, arrows, boxes, highlights, magnifier, text and step numbers |
| Optional cookie-banner hiding and form-field masking | Copy to clipboard, frame, last 10 captures and restore original |

**Free · No ads · No watermark · No account required**

Turkish/English interface selectable from **Language** in preferences, independent of the browser language and stored on the device; supports light/dark system themes. Long pages are stitched from image sections, subject to limits imposed by the browser and page structure.

### Installation

FullSnap is an open-source Chrome extension using Manifest V3. It is designed for Chromium-based browsers.

1. [Download source ZIP](https://github.com/cisey/fullsnap/archive/refs/heads/main.zip) and extract it to a separate folder.
2. Open `chrome://extensions/` in Chrome.
3. Enable **Developer mode**; select **Load unpacked**, then choose the folder containing `manifest.json`.
4. Pin FullSnap to the toolbar.

Edge has a similar installation screen at `edge://extensions/`. Support in other Chromium browsers can vary by version. No claim is made that FullSnap is published in the Chrome Web Store.

### Usage

1. Open the web page to capture.
2. Click the FullSnap icon or use **Alt + Shift + S**.
3. Select the file format and start one of the full-page/visible-area/selected-area/HTML-element modes.
4. Inspect the preview, edit if needed, save or copy to clipboard.

Change the language preference in the capture menu under **Language**. The preview, context menu and capture messages use the same language.

Use **Cancel Capture** to stop a long capture, or **Finish Here & Save** to save the image captured so far.

### Privacy and permissions

Capture, stitching, editing and PDF generation take place in the browser. The extension does not require accounts, display advertisements or upload screenshots to a server. Capture history is stored in IndexedDB; preferences are stored in the browser's local storage.

| Permission | Why? |
| --- | --- |
| `activeTab` | Capture the active tab selected by the user |
| `scripting` | Scroll pages, select regions/elements and make temporary visual changes |
| `downloads` | Save PNG, JPEG, WebP or PDF files |
| `storage` | Remember language, format, quality and other user preferences |
| `contextMenus` | Start a capture from the right-click menu |

Automatic masking may not detect all sensitive information. Automatic masking disables PDF links; editor blurring or partial cropping removes the affected link completely. Pre-1.6.3 captures have unknown masking history, so PDF links are disabled; capture again to use links. Uncheck PDF links for an image-only PDF. Query strings, fragments and credentials are removed from the optional address footer and newly drawn frame addresses, but paths can still be sensitive. Pixelation is not irreversible redaction: check the output before sharing. Previously exported files are unchanged; the original capture may remain in local history and Restore Original brings back the original content.

### Limitations

- Chrome security rules prohibit captures of some pages, such as system pages and the Chrome Web Store.
- Total capture height is limited to approximately 160,000 pixels. Very large images may be split into parts with editing and copying limitations.
- Results vary for dynamic, infinite-scroll or complex nested-scroll pages.
- Version 1.6.1 adds language selection to the v1.6 sources in real use; this does not mean that every Chromium browser has been independently acceptance-tested. The browser-managed extension name and shortcut settings follow the manifest's browser locale.

### Source layout

```text
manifest.json        Manifest V3 and permissions
background.js        Capture and stitching
popup.*              Capture menu and preferences
viewer.*             Preview, editing and export
pdf.js               Local PDF generator
db.js                IndexedDB capture history
i18n.js              Language preference and catalogue loader
_locales/            Turkish and English translations
icons/               Extension icons
```

### License

[MIT](LICENSE) · © 2026 cisey
