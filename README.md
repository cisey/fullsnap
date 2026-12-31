<div align="center">

<img src="icons/icon128.png" width="88" height="88" alt="FullSnap logo">

# FullSnap

**Ekranın görünen kısmıyla yetinmeyin.**

Tam sayfa ekran görüntüsü, seçili alan, HTML öğesi ve PDF yakalama eklentisi.

![Version](https://img.shields.io/badge/version-1.6.0-2563eb)
![Manifest](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4)
![License](https://img.shields.io/badge/license-MIT-16a34a)
![Local processing](https://img.shields.io/badge/processing-local-0f766e)

[Özellikler](#özellikler) · [Kurulum](#kurulum) · [Gizlilik](#gizlilik-ve-izinler) · [English](#english)

</div>

<div align="center">
  <img src="docs/popup.png" alt="FullSnap 1.6 gerçek yakalama menüsü" width="320">
</div>

## Özellikler

| Yakalama | Düzenleme ve çıktı |
| --- | --- |
| Tam sayfa, görünür alan, seçili bölge veya HTML öğesi | PNG, JPEG, WebP ve PDF (A4 veya tek sayfa) |
| Kaydırılan içerikleri ve sabit menüleri yönetme | PDF'e tıklanabilir bağlantılar ve isteğe bağlı tarih/adres |
| 3 veya 5 saniye gecikmeli yakalama; iptal veya erken bitir | Kırpma, bulanıklaştırma, ok, kutu, fosforlu vurgulama, büyüteç, metin ve adım numarası |
| İsteğe bağlı çerez uyarısı gizleme ve form alanı maskeleme | Panoya kopyalama, çerçeve, son 10 yakalama ve orijinale dönme |

**Ücretsiz · Reklamsız · Filigransız · Hesap gerektirmez**

Türkçe ve İngilizce arayüz; açık/koyu sistem temasına uyum. Uzun sayfalarda görüntüleri bölümlere ayırarak birleştirir; tarayıcı ve sayfa yapısına bağlı sınırlar aşağıdadır.

## Kurulum

FullSnap açık kaynaklı, Manifest V3 kullanan Chrome eklentisidir. Chromium tabanlı tarayıcılar için tasarlanmıştır.

1. [Kaynak ZIP'i indir](https://github.com/cisey/fullsnap/archive/refs/heads/main.zip) ve ayrı bir klasöre çıkar.
2. Chrome'da `chrome://extensions/` sayfasını aç.
3. **Geliştirici modu**'nu etkinleştir; **Paketi açılmış öğe yükle** seçeneğiyle `manifest.json` bulunan klasörü seç.
4. FullSnap'i araç çubuğuna sabitle.

Edge'de benzer kurulum ekranı `edge://extensions/` adresindedir. Diğer Chromium tarayıcılarının desteği sürümlerine göre değişebilir. Chrome Web Mağazası'nda yayımlandığı iddia edilmemektedir.

## Kullanım

1. Yakalayacağın web sayfasını aç.
2. FullSnap simgesine tıkla veya **Alt + Shift + S** kısayolunu kullan.
3. Dosya biçimini seç ve tam sayfa/görünür alan/seçili alan/HTML öğesi modlarından birini başlat.
4. Önizlemede görüntüyü incele, gerektiğinde düzenle, kaydet veya panoya kopyala.

Uzun yakalamayı bırakmak için **Yakalamayı İptal Et**, o ana kadar alınan görüntüyü kaydetmek için **Burada Bitir ve Kaydet** seçeneklerini kullan.

## Gizlilik ve izinler

Yakalama, birleştirme, düzenleme ve PDF üretimi tarayıcıda gerçekleşir. Uygulamada hesap açma, reklam veya ekran görüntülerini bir sunucuya gönderme özelliği bulunmaz. Yakalama geçmişi IndexedDB'de, tercihler tarayıcının yerel depolamasında saklanır.

| İzin | Neden? |
| --- | --- |
| `activeTab` | Kullanıcının seçtiği aktif sekmeyi yakalamak |
| `scripting` | Sayfayı kaydırmak, alan/öğe seçmek ve geçici görsel değişiklikler yapmak |
| `downloads` | PNG, JPEG, WebP veya PDF dosyasını kaydetmek |
| `storage` | Biçim, kalite ve diğer kullanıcı tercihlerini hatırlamak |
| `contextMenus` | Sağ tıklama menüsünden yakalamayı başlatmak |

Otomatik maskeleme her hassas bilgiyi algılayamayabilir. Paylaşmadan önce çıktıdaki kişisel bilgileri ve PDF'ye eklenen bağlantı/adresi kontrol et. Orijinal yakalama yerel geçmişte saklanabilir.

## Sınırlamalar

- Chrome güvenlik kuralları nedeniyle sistem sayfaları ve Chrome Web Mağazası gibi bazı sayfalar yakalanamaz.
- Toplam yakalama yüksekliği yaklaşık 160.000 piksel ile sınırlıdır. Çok büyük görüntüler parçalı olabilir; bu görüntülerde düzenleme ve kopyalama sınırlamaları vardır.
- Dinamik, sonsuz kaydırmalı ya da karmaşık iç kaydırma alanı olan sayfalarda sonuçlar değişebilir.
- Bu depo, gerçek kullanımda olan v1.6 kaynaklarının taşınmasıdır; her Chromium tarayıcısında ayrı kabul testi yapıldığı anlamına gelmez.

## Kaynak yapısı

```text
manifest.json        Manifest V3 ve izinler
background.js        Yakalama ve görüntü birleştirme
popup.*              Yakalama menüsü ve tercihler
viewer.*             Önizleme, düzenleme ve dışa aktarma
pdf.js               Yerel PDF oluşturucu
db.js                IndexedDB yakalama geçmişi
_locales/            Türkçe ve İngilizce çeviriler
icons/               Eklenti simgeleri
```

## English

**FullSnap** is a free, open-source Chromium extension for full-page, visible-area, region and HTML-element screenshots. Capture and edit images locally, export PNG / JPEG / WebP or A4 / single-page PDF, and use the optional privacy masking and capture controls. No account, ads or watermark.

Install by downloading and extracting the source ZIP, opening `chrome://extensions/`, enabling Developer mode, then selecting **Load unpacked** and the folder containing `manifest.json`. The software is provided under the MIT license. Restricted browser pages and exceptionally long or dynamic pages may have capture limitations.

## Lisans / License

[MIT](LICENSE) · © 2026 cisey
