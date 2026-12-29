# SkyTrack

Ekip görevlerini Excel yerine tarayıcıda takip etmek için tek sayfalık, kurulum gerektirmeyen bir HTML uygulaması. Ekip üyeleri kendi e-posta ve şifreleriyle giriş yapar.

🔗 **Canlı sayfa:** https://muratelmastr.github.io/task-manager/

## Özellikler

- **Organizasyon → Çalışma Alanı (Workspace) → Board hiyerarşisi (çoklu organizasyon destekli):**
  - Uygulama **Organizasyon (Şirket) → Çalışma Alanı (Workspace) → Board** şeklinde üç katmanlı yapıda çalışır (ör. `Logosoft` → `AI & Digital Solutions` / `Modernwork` / `AWS` → `Ana Board` / `Proje 1` / `Proje 2`). Birden fazla organizasyon tamamen izole biçimde yönetilebilir.
  - **Otomatik kayıpsız geçiş (v1 → v2 migration):** Mevcut tek-board `db.json` verisi ilk erişimde otomatik ve atomik olarak `Logosoft / AI & Digital Solutions / Ana Board` altına taşınır; tüm görevler, numaralar (`#1, #2…`), açıklamalar, ek blob parçaları, yorumlar, log kayıtları, hatırlatıcılar ve aktiviteler (zaman girişleri) bozulmadan korunur. Mevcut yöneticiler Sistem + Organizasyon Yöneticisi, mevcut üyeler ise `Ana Board` üzerinde tam yetkili kalır.
  - **Hızlı geçiş (Sidebar seçicisi):** Sol menünün üstündeki seçiciden organizasyon, çalışma alanı ve board'lar arasında anında arama yaparak geçiş yapılır. `?gorev=No` bağlantıları görevin bulunduğu çalışma alanı ve board'u otomatik açar.
- **İnce taneli yetki yönetimi (sunucu tarafında zorunlu):**
  - **Sistem Yöneticisi:** Yeni organizasyon oluşturabilir/silebilir ve tüm organizasyonları yönetebilir.
  - **Organizasyon Yöneticisi:** Kendi organizasyonundaki tüm çalışma alanlarını ve board'ları otomatik görür ve yönetir; kullanıcı ve parametrik alan kapsam ayarlarını düzenler.
  - **Çalışma Alanı (Workspace) Yöneticisi:** Yalnızca yetkili olduğu çalışma alanını yönetir, o çalışma alanında yeni board oluşturabilir/düzenleyebilir/silebilir ve çalışma alanı/board yetkilerini atayabilir.
  - **Board Yöneticisi:** Yalnızca yetkili olduğu board'un ayarlarını, board listelerini ve board yetkilerini yönetebilir.
  - **İnce taneli (granular) izin kombinasyonları ve istisnalar:** Çalışma alanı veya board seviyesinde her kullanıcı için `Görüntüle`, `Oluştur`, `Düzenle`, `Sil`, `Yorum`, `Zaman`, `Listeler` bayrakları ayrı ayrı kombinasyonlarla (veya hızlı şablonlarla) atanabilir. Çalışma alanı yetkileri altındaki board'lara miras geçer; belirli bir board'da kullanıcıya özel izin istisnası veya **Board'u Gizle** (`view: false`) engeli tanımlanabilir. Yetkiler yalnızca arayüzde değil, sunucu tarafında (`/api/db`, `/api/structure`, bildirim mailleri, hatırlatıcılar ve gecikme mailleri) doğrudan uygulanır.
- **Kapsam bazlı parametrik alanlar ve listeler (`Alan`, `Durum`, `Ortam`):**
  - **Ayarlar** ekranından `Alan` ve `Ortam` alanlarının hangi kapsamda geçerli olacağı (**Tüm şirket**, **Seçili çalışma alanları**, **Seçili board'lar** veya **Kapalı**) belirlenebilir (ör. `Ortam` yalnızca belirli yazılım board'larında görünür, diğer board'larda kartlardan, filtrelerden ve görev penceresinden gizlenir).
  - Her parametrik alanın liste yönetim seviyesi (**Tüm şirket ortak**, **Workspace bazlı**, **Board bazlı** veya **Esnek miras + özelleştirme**) seçilebilir; yeniden adlandırmalar yalnızca o listeyi kullanan board'lardaki görevlere atomik olarak yansıtılır.
- **Sol menü (sidebar):** Tüm gezinme soldaki menüde toplanır: üstte **Organizasyon / Workspace / Board seçicisi**, ardından **Görevler** (Liste, Board, Rapor), **Aktiviteler** (Girişler, Rapor – yalnızca kullanıcı girişli modda), altta **Veri** (Excel'e Aktar / Yedek Al / Yedekten Yükle), **Ayarlar** sayfası, eşitleme durumu ve profil (Şifre değiştir, Çıkış yap). Seçilen sayfa ve aktif board hatırlanır. Masaüstünde menü ⊟ düğmesiyle yalnızca ikonlara daraltılabilir (seçim hatırlanır; 1400 px'ten dar ekranlarda varsayılan olarak daraltılmış açılır). Mobilde sol üstteki **☰** ile açılır. Sayfanın üstünde aktif çalışma alanı / board bağlamı, sayfa başlığı ve **Yeni Görev** / **Zaman gir** düğmesi yer alır.
  - **Liste:** Excel benzeri satır içi düzenleme; Alan, Görev, Sahip, Durum, Öncelik ve Tamamlanma Tarihi doğrudan tabloda düzenlenir. **No** sütunundaki görev numarasına veya satır sonundaki ↗ düğmesine tıklayınca görev detayı açılır.
  - **Board:** Görevler Durum sütunlarında kart olarak görünür. Kartı başka sütuna **sürükleyerek** durumunu değiştirebilir, kartın boş bir yerine **tıklayarak** detayını açabilirsiniz. Kartı açmadan hızlı düzenleme: **Sahip**, **Öncelik**, **Alan** ve **Ortam**'a tıklayınca seçenekler açılır menüde gelir; **Tamamlanma Tarihi**'ne tıklayınca takvim açılır; **görev ismine** tıklayınca kart üstünde düzenlenir (Enter kaydeder, Esc vazgeçer). Boş öncelik/tarih/alan, kartın üzerine gelince silik "+ Öncelik / + Tarih / + Alan" olarak görünür. Filtreler (Durum hariç), arama ve renklendirme board'da da geçerlidir; gizlenen tamamlanan görev sayısı "Tamamlandı" sütununun başlığında gösterilir. Sütunlardaki kartlar görev numarasına göre sıralanır: en küçük numara en üstte; yalnızca "Tamamlandı" sütununda en büyük (en son açılan) numara en üstte.
  - **Sağ tık menüsü:** Listede satıra, Board'da karta **sağ tıklayınca** (veya odaktayken Shift+F10 / Menü tuşu) görev menüsü açılır (Görev metin kutusunda tarayıcının kendi kopyala/yapıştır menüsü kalır):
    - **Kopya Oluştur:** Görevin bire bir kopyasını oluşturur ve detayını açar: Görev, Alan, Durum, Öncelik, Ortam, Tamamlanma Tarihi, açıklama, ekler ve yorumlar kopyalanır; **Sahip boş** bırakılır. Kopya yeni bir numara alır, "Oluşturan" kopyayı oluşturan kişidir; tamamlanmış bir görevin kopyası ilk açık durumla açılır. Ekler ve yorumlar arka planda kopyalanır; sunucu kuralları gereği kopyadaki eklerin yükleyeni ve yorumların yazanı kopyayı oluşturan kişi olur (yorum metni ve tarihi korunur), kopyalanan yorumlar için mail gitmez. Zaman girişleri kopyalanmaz.
    - **Zaman Gir:** Görevi açmadan zaman girişi penceresini o görev seçili olarak açar (yalnızca kullanıcı girişli modda; 30 günden önce tamamlanan görevlerde pasiftir).
    - **Hatırlatıcı Ekle:** Seçtiğiniz **tarih ve saatte** bu görevle ilgili size (yalnızca size, hesabınızın e-posta adresine) bir hatırlatma maili gönderilir. Pencerede tarih ve saat seçilir (hızlı seçim: *1 saat sonra*, *Yarın 09:00*, *Pazartesi 09:00*) ve isteğe bağlı en fazla 200 karakterlik bir **not** yazılabilir; zaman gelecekte ve en fazla 1 yıl sonrası olmalıdır. Aynı pencerede o görevdeki bekleyen hatırlatıcılarınız listelenir ve silinebilir; başkalarının hatırlatıcıları görünmez. Bekleyen hatırlatıcınız olan görevlerde kartta ve satırda (ek/yorum simgelerinin yanında) 🔔 simgesi ve sayısı görünür; üzerine gelince hatırlatıcıların tarih-saati ve notları listelenir. Görev detayında sağdaki **Hatırlatıcılarım** bölümünde de hatırlatıcılarınız görünür, buradan silinebilir veya **Hatırlatıcı ekle** ile yenisi kurulabilir. Ayrıntılar: [Hatırlatıcılar](#hatırlatıcılar).
    - **Sil:** Satırdaki 🗑 düğmesiyle aynıdır (onay sorulur; tamamlanan ve zaman girişi olan görevler silinemez).
    - **Yeni Görev:** Board'da bir sütunun boş (gri) alanına sağ tıklayınca açılır; yeni görev penceresi Durum o sütunun durumu seçili olarak gelir.
  - **Rapor:** Seçili dönemde kimin kaç görev üzerinde çalıştığını, kaçını kapattığını ve kaçının devam ettiğini özetler. **Kapsam** (Aktif Board – varsayılan, Aktif Workspace, Tüm Erişilebilir Board'lar), dönem (Bu ay – varsayılan, Geçen ay, Bu hafta, Son 30 gün, Özel aralık), kişi (Sahip, "(Atanmamış)" dahil) ve alan filtreleri; **Çalışılan / Kapatılan / Devam eden / Yeni açılan / Geciken** özet kartları; **kişi**, **alan** ve çoklu board kapsamında **board** bazında aynı sayılar ve kapanma oranı çubuğu; **kişi × alan** tablosu (`kapatılan / çalışılan`) ve **Excel'e Aktar** (Görevler – Board sütunu dahil –, Kişi, Alan, Board, Kişi x Alan sayfaları). Tüm modlarda çalışır.
    - **Çalışılan:** Sahibi o kişi olan ve dönem içinde açık olan görev (dönem bitmeden oluşturulmuş ve dönem başlamadan kapanmamış). **Kapatılan:** Dönem içinde Tamamlandı'ya alınan. **Devam eden:** Dönem sonunda hâlâ açık olan (geçmiş dönemler o günkü hâliyle görünür). Çalışılan = Kapatılan + Devam eden. **Yeni açılan:** Dönem içinde oluşturulan. **Geciken:** Devam edenlerden tamamlanma tarihi dönem sonundan (dönem sürüyorsa bugünden) önce olan.
    - Sınırlar: Sahip ve durum geçmişi tutulmadığından görev, **şu anki sahibine** sayılır; yeniden açılan görevin önceki kapanışı rapora yansımaz; tamamlanma anı bilinmeyen eski tamamlanmış görevler rapora dahil edilmez.
- **Tema (açık/koyu):** **Ayarlar → Görünüm** bölümünden **Sistem** (varsayılan; cihazın açık/koyu ayarını izler ve değiştiğinde anında uyar), **Açık** veya **Koyu** seçilir. Seçim kişiseldir ve bu tarayıcıda saklanır (`localStorage` → `taskManager.theme`); açık diğer sekmelere de hemen yansır.
- **Parametrik listeler:** Alan, Sahip, Durum ve Ortam değerleri listeden seçilir; sol menüdeki **Ayarlar** sayfasından eklenip yeniden adlandırılabilir, sıralanabilir ve silinebilir (girişli modda Sahip satırı yerine **Kullanıcılar** satırı görünür: sahip değerleri kullanıcı hesaplarından gelir; görevlerdeki sahip atamaları aynen kalır). Ayarlar sayfası her listeyi değerlerinin önizlemesiyle bir satırda gösterir; satıra tıklayınca ayrıntılar ekranın sağındaki panelde açılır (Esc veya ✕ ile kapanır; dar ekranlarda panel listenin yerine geçer). Panelde değer adına tıklayıp düzenleyerek yeniden adlandırma (Enter kaydeder, Esc vazgeçer), oklarla sıralama, silme ve alttaki kutudan ekleme yapılır. Her değerin kaç görevde kullanıldığı gösterilir; Alan/Sahip/Durum için bu sayıya tıklayınca o görevler (tamamlananlar dahil) Liste'de filtrelenmiş olarak açılır.
- **Yeni görev:** **Yeni Görev** düğmesi (Liste ve Board'da) görev penceresini açar. **Görev** başlığı ve **Alan** zorunludur; Alan seçilmeden görev oluşturulamaz. Alan/Sahip filtresinde seçili ilk değer pencerede hazır gelir. (Alanı boş olan eski görevler düzenlenip kaydedilebilir.)
  - Yeniden adlandırma mevcut görevlere de yansır.
  - Görevlerde kullanılan değerler silinemez.
  - `Tamamlandı` durumu sabittir; değiştirilemez/silinemez.
  - `N/A` ortamı varsayılandır ve listenin başında sabittir; değiştirilemez/silinemez.
- **Öncelik:** Her görevin önceliği **Yüksek / Orta / Düşük** olarak seçilir (sabit liste). Yeni görevler varsayılan olarak **Orta** ile açılır; zorunlu değildir, "Belirtilmemiş" bırakılabilir. Board'da kartın sağ üst köşesinde, listede ayrı bir sütunda gösterilir ve sütun başlığından sıralanabilir.
- **Ortam:** Görevin ilgili olduğu ortam: **N/A / Test / Pre-Prod / Prod** (Ayarlar'dan değer eklenip çıkarılabilir). Zorunlu değildir; yeni görevler ve ortamı seçilmemiş eski görevler **N/A** kabul edilir. Board'da kartın üst satırında, önceliğin solunda gösterilir ve tıklanarak değiştirilir; görev detayında da seçilebilir. Excel'e aktarımda ayrı sütundur.
- **Oluşturma Tarihi:** Görev oluşturulduğu anda tarih ve saat otomatik kaydedilir; değiştirilemez. Listede ve kart üzerinde gösterilmez, görev detayında görüntülenir.
- **Görev numarası:** Her görev kalıcı bir numara alır (`#1, #2…`); mevcut görevler oluşturma tarihine göre numaralanır. Numara kartın sol üstünde, listede **No** sütununda ve detay penceresinin başlığında görev adıyla birlikte görünür (görev adı başlıkta doğrudan düzenlenebilir); aranabilir (`#12`) ve sıralanabilir. Numaralar değişmez, silinen görevin numarası tekrar kullanılmaz ve aynı anda görev açan iki kişi aynı numarayı alamaz.
- **Görev detayı:** Başlığın altında **Genel**, **Süre Girişleri**, **Yorumlar** ve **Log** sekmeleri yer alır (kullanıcı girişli modda, kaydedilmiş görevlerde; sekme adının yanında giriş/yorum sayısı görünür, ←/→ tuşlarıyla sekmeler arasında geçilir). Pencere her açılışta **Genel** sekmesiyle açılır; Genel'de geniş pencerede solda açıklama ve ekler, sağda alanlar (Alan, Sahip, Durum, Öncelik, Ortam, tarihler, Hatırlatıcılarım, Oluşturan) yer alır; mobilde tek sütundur.
- **Açıklama (zengin metin):** Kalın, italik, altı/üstü çizili, başlık, madde/numaralı liste, alıntı, kod bloğu, bağlantı (Ctrl+K) ve biçimi temizle. Açıklamaya yazılan veya yapıştırılan web adresleri (`https://…`, `www.…`) otomatik bağlantıya dönüşür; bağlantıya tıklayınca yeni sekmede açılır. Word/e-postadan yapıştırılan metin güvenli biçimde temizlenir (yalnızca bu biçimler korunur). Aynı açıklamayı iki kişi aynı anda düzenlerse kaydederken uyarı çıkar. Açıklaması olan görevlerde kart ve satırda ≡ simgesi görünür.
  - **Resimler:** Ekran görüntüsü veya kopyalanan resim açıklamaya **yapıştırılabilir** (Ctrl+V), editöre **sürüklenebilir** ya da araç çubuğundaki **Resim ekle** düğmesiyle seçilebilir. Resim açıklamanın içinde görünür ve görevle birlikte **Kaydet** ile saklanır (yeni görevde de çalışır). Büyük resimler en uzun kenarı 1920 px olacak şekilde otomatik küçültülür; sıkıştırıldıktan sonra resim başına **en fazla 1 MB**, açıklama başına toplam yaklaşık **3 MB** olabilir (daha büyük dosyalar için Ekler'i kullanın). Resme tıklayınca büyük görünür; buradan **İndir** veya **Açıklamadan kaldır** seçilebilir. Yalnızca kullanıcı girişli ortak veritabanı modunda kullanılabilir. Resimler JSON yedeğine dahildir, Excel'de `[Resim]` olarak görünür.
- **Ekler:** Görev detayında **Dosya ekle** veya sürükle-bırak ile dosya eklenir (dosya başına **en fazla 10 MB**). Tüm kullanıcılar indirebilir; ekleri yalnızca **yükleyen kişi** silebilir. Ek sayısı kart ve satırda 📎 ile gösterilir. Görev silinirse açıklaması ve ekleri de silinir. Ekler kullanıcı girişli ortak veritabanı modunda kullanılabilir.
- **Yorumlar:** Görev detayının **Yorumlar** sekmesinde toplanır (yorum mailindeki bağlantı görevi doğrudan bu sekmede açar). Yorum en fazla **600 karakter** olabilir (kalan karakter sayacı görünür); **Yorum yap** düğmesi veya **Ctrl+Enter** ile görevi kaydetmeden anında kaydedilir. Yorumlar en yeni üstte listelenir; her yorumun üstünde yazan kişi ve tarih-saat yer alır.
  - **Etiketleme:** `@` yazınca ekip listesi açılır (ad, soyad veya kullanıcı adıyla süzülür; ↑/↓, Enter/Tab ile seçilir, Esc kapatır) ve `@KullaniciAdi` eklenir. Etiketler yorumda vurgulu görünür.
  - **Mail:** Yorumda etiketlenen herkese ve görevin sahibine mail gider (yazan hariç; aynı yorum için kimseye iki kez gitmez). Mailde görev, yorum metni ve yazan yer alır; **Yorumu görüntüle** bağlantısı görevi açar ve yorumu vurgular. Yorum düzenlenirse yalnızca **yeni eklenen** etiketlere mail gider. Mail gönderilemezse atama mailindeki gibi yeniden denenir.
  - **Düzenleme/silme:** Herkes yalnızca **kendi** yorumunu düzenleyip silebilir (silmeden önce onay sorulur); düzenlenen yorumda "düzenlendi" notu görünür.
  - Yorum sayısı kart ve satırda 💬 ile gösterilir. Görev silinirse yorumları da silinir. Kaydedilmemiş yeni görevde yorum yapılamaz; gönderilmemiş bir yorum varken pencere kapatılırsa onay sorulur. Yorumlar Azure'daki günlük yedeğe dahildir; uygulamadaki JSON/Excel yedeğine dahil değildir.
- **Log:** Görev detayının **Log** sekmesinde görev üzerinde yapılan her değişiklik kimin yaptığı ve tarih-saatiyle, en yeni üstte listelenir: görevin oluşturulması; başlık, Alan, Sahip, Durum, Öncelik, Ortam ve Tamamlanma Tarihi değişiklikleri (eski → yeni değer); açıklamanın eklenmesi/güncellenmesi/kaldırılması; yorum ekleme/düzenleme/silme; dosya ekleme/silme; zaman girişi ekleme/güncelleme/silme (süre, efor tarihi, not). Kayıtları sunucu (Azure API, `api/src/lib/logs.js`) her değişiklikle aynı anda, giriş yapan kullanıcı ve sunucu saatiyle yazar; kullanıcılar log'u değiştiremez veya silemez. Görev silinirse log'u da silinir; görev başına en yeni 1000 kayıt tutulur. Bu özellikten önceki değişiklikler görünmez (yalnızca oluşturan ve oluşturma tarihi gösterilir). Hatırlatıcılar kişiye özel olduğundan log'a yazılmaz. Kullanıcı girişli Azure API modunda kullanılabilir.
- **Tamamlanan görevler silinmez:** Sayfa açıldığında tamamlanan görevler de görünür. **Tamamlananları göster** seçeneği kapatılarak gizlenebilir (gizliyken Durum filtresinde `Tamamlandı` seçilirse yine görünür); Board'da bu seçenek yerine "Tamamlandı" sütun başlığındaki **Gizle / Göster** düğmesi kullanılır. Tamamlanan görevlerin silme butonu kapalıdır; açık görevler onay ile silinebilir.
- **Tarih uyarıları** (yalnızca tamamlanmamış görevler için):
  - 🔴 Kırmızı: Tamamlanma tarihine **3 günden az** kaldı veya tarih **geçti**
  - 🟡 Sarı: Tamamlanma tarihine **1 haftadan az** kaldı
  - Board kartlarında kalan/geciken gün yazılmaz; tarih **kalın** gösterilir: tarihi geçmişse **kırmızı**, 1 haftadan az kaldıysa (bugün dahil) **turuncu**.
- **Gecikme maili:** Her gün saat **10:00**'da (Türkiye saati) her görev sahibine, tamamlanmamış ve tarihi **geçmiş** görevleri ile **bugün dolan** görevlerini listeleyen tek bir mail gider. Tabloda görev adı (tıklanınca görev detayı açılır), tamamlanma tarihi ve kaç gün geciktiği yer alır; en çok geciken üstte, bugün dolanlar ("Bugün doluyor") en altta. Böyle görevi olmayana mail gitmez. Ayrıntılar: [Gecikme maili](#gecikme-maili).
- **Filtreleme ve sıralama:** Alan/Sahip/Durum filtrelerinde **birden fazla değer** işaretlenebilir (aynı filtrede seçilenlerden herhangi biri, farklı filtreler birlikte uygulanır; hiçbiri seçili değilse "Tümü"; Sahip filtresindeki **Atanmamış** seçeneğiyle sahibi olmayan görevler de filtrelenebilir). Metin arama (görev başlığı, numara, Alan, Sahip, Durum, Öncelik, Ortam ile girişli ortak veritabanı modunda eklenmiş dosya adları ve yorumlar; eşleşen 📎/💬 simgeleri vurgulanır ve üzerine gelince eşleşen dosya adları/yorum önizlemesi görünür) ve sütun başlığına tıklayarak sıralama (varsayılan: en son eklenen görev, yani en büyük **No** en üstte). Board'da sütunlar zaten durumları gösterdiği için Durum filtresi ve özet sayaçları (kritik/yaklaşan dahil) gizlenir; listede seçilen Durum ve kritik/yaklaşan filtreleri board'da uygulanmaz, listeye dönünce korunur.
- **Kritik / yaklaşan kısayolu:** Filtrelerin altındaki **kritik** (kırmızı) veya **yaklaşan** (sarı) etiketine tıklayınca yalnızca o gruptaki açık görevler gösterilir; diğer filtrelerle birlikte çalışır. Tekrar tıklamak veya "Filtreleri temizle" filtreyi kaldırır.
- **Aktiviteler (zaman girişi):** Kullanıcılar bir göreve harcadıkları süreyi girer.
  - **Giriş:** Görev (aranabilir liste – numara, ad veya alan; kendi görevleriniz üstte; açık görevler ve son 30 günde tamamlananlar), **Süre** (saat; `0,5`, `2`, `1,75` gibi – 0,25 saatlik adımlarla, giriş başına ve kişi başına günde en fazla 24 saat), **Tarih** (varsayılan bugün; en fazla 30 gün geriye, gelecek tarih seçilemez) ve **Not** (en fazla 200 karakter).
  - **Girişler sekmesi:** Seçili dönemin tüm girişleri günlere göre gruplu, gün ve dönem toplamlarıyla listelenir. Kişi ve alan filtreleriyle daraltılabilir; **Benim girişlerim** düğmesiyle yalnızca kendi girişleriniz gösterilebilir.
  - **Düzenleme:** Herkes yalnızca **kendi** girişlerini, tarihi son 30 gün içindeyse düzenleyip silebilir.
  - **Rapor sekmesi:** Dönem (Bu ay – varsayılan, Geçen ay, Bu hafta, Bugün, Özel aralık), kişi ve alan filtreleri; toplam süre/giriş/kişi/görev özeti; **kişi**, **alan** ve **görev** bazında toplam saat ve pay çubuğu; **kişi × alan** çapraz tablosu; **gün bazında** tablo (satırlarda dönemin her günü – bugünden sonrası hariç, sütunlarda tüm kullanıcılar; giriş olmayan günler "–", hafta sonları soluk, bugün vurgulu) ve **Excel'e Aktar** (Girişler, Kişi, Alan, Görev, Kişi x Alan, Gün sayfaları). Görev bazında ve Gün bazında bölümleri başlıklarının sağındaki ok ikonuyla daraltılıp genişletilebilir; seçim hatırlanır.
  - **Görev detayı:** **Süre Girişleri** sekmesinde görevin tüm zaman girişleri listelenir: kişi, efor tarihi, süre, not ve kayıt tarihi (düzenlenen girişte "düzenlendi" notu). Üstte toplam süre, giriş sayısı ve kişi bazında toplamlar yer alır. Kendi girişlerinizin (son 30 gün) yanında düzenle/sil düğmeleri bulunur; daha eski girişleriniz kilitlidir. **Zaman gir** ile doğrudan o göreve giriş yapılır. Zaman girişi olan görevler silinemez.
- **Yedekleme:** **Yedek Al (JSON)** / **Yedekten Yükle** ve **Excel'e Aktar** (.xlsx – "Görevler" ve "Listeler" sayfaları; No ve düz metin Açıklama sütunlarıyla). JSON yedeği açıklamaları içerir; **ekler yedeğe dahil değildir**.


## Veri saklama

Uygulamanın çalışma modu `config.js` dosyasındaki değerlere göre belirlenir:

| `config.js` | Mod |
|---|---|
| `apiUrl` | ☁ Ortak veritabanı (**Azure**), kullanıcı girişi ile – **şu anki kurulum** |
| `databaseUrl` + `apiKey` | ☁ Ortak veritabanı (Firebase), kullanıcı girişi ile – yalnızca geri dönüş için |
| yalnızca `databaseUrl` | ☁ Firebase, girişsiz (eski kurulumlar) |
| boş | 💻 Yerel mod (yalnızca bu tarayıcı) |

### ☁ Ortak veritabanı modu (Azure, kullanıcı girişi ile)

Veriler ve kullanıcı girişi **Azure** üzerindedir (bkz. [Azure kurulumu](#azure-kurulumu)). Sayfa GitHub Pages'te kalır.

- **Giriş:** Sayfa açıldığında giriş ekranı gelir; her ekip üyesi kendi **e-posta adresi ve şifresi** ile giriş yapar. Oturum, **Çıkış yap** denilene kadar açık kalır. Üst üste 5 hatalı denemede hesap 15 dakika kilitlenir.
  - **Şifremi unuttum:** E-posta adresine **Yeni şifre belirle** bağlantısı gönderilir (1 saat geçerli, tek kullanımlık). Bağlantı uygulamayı açar ve yeni şifre (en az 6 karakter) orada belirlenir; şifre değişince diğer cihazlardaki oturumlar kapanır.
  - **Şifre değiştir:** Sol menünün altındaki profil menüsünden kendi adresinize aynı bağlantı gönderilir.
  - **Çıkış yap:** Oturum ve tarayıcıdaki görev kopyası silinir.
  - **Firebase'den taşınan hesaplar:** Herkes Azure'a ilk girişte **eski şifresiyle** girer; şifre bir kez Firebase'e doğrulatılır ve Azure'a (scrypt özeti olarak) taşınır. Sonraki girişler yalnızca Azure'u kullanır.
- **Erişim:** Yalnızca `/users` listesinde e-postası bulunan kullanıcılar giriş yapabilir ve veriyi görebilir. Listeden çıkarılan biri bir sonraki eşitlemede "erişimi yok" uyarısıyla oturumdan çıkarılır.
- **Sahip listesi = kullanıcılar:** Sahip değerleri `/users` listesindeki **Atama yapılabilir** kullanıcılarından (sıra alanına göre) otomatik oluşur; Ayarlar'da ayrı bir Sahip satırı yoktur, kullanıcılar **Ayarlar → Kullanıcılar** panelinde (her kullanıcının kaç görevin sahibi olduğuyla birlikte) listelenir ve yöneticilerce eklenir, düzenlenir ve silinir; bkz. [Ekip üyeleri](#ekip-üyeleri). Kullanıcı eklemeden önceki isimler ("Murat E.", "Murat Elmas" gibi) tek bir kullanıcıya açıkça uyuyorsa otomatik olarak kullanıcı adına çevrilir.
- **Oluşturan:** Yeni görevlerde görevi oluşturan kullanıcı kaydedilir ve görev penceresinde "Oluşturan" olarak gösterilir (sonradan değiştirilemez). Liste ve kartlarda gösterilmez.
- **Benim görevlerim:** Araç çubuğundaki kişi ikonlu düğme, Sahip filtresini giriş yapan kullanıcıya ayarlar; tekrar tıklayınca kaldırır.
- **Atama maili:** Bir görev bir ekip üyesine atandığında (sahibi olarak yeni görev oluşturulduğunda veya Sahip değiştirildiğinde) o kişiye mail gider. Mailde görev no, başlık, Alan, Öncelik, Durum, Tamamlanma Tarihi, atayan kişi ve görevi doğrudan açan **Görevi aç** bağlantısı (`?gorev=No`) bulunur. Kişi kendini atarsa veya görev Sahip değişmeden kaydedilirse mail gitmez. Çevrimdışıyken yapılan atamalar bağlantı gelince bildirilir.
- Her değişiklik **otomatik olarak** kaydedilir; tüm ekip aynı listeyi görür. Başkalarının değişiklikleri 30 saniyede bir ve sayfaya dönüldüğünde çekilir.
- Bağlantı koparsa değişiklikler tarayıcıda bekletilir ("Çevrimdışı") ve bağlantı gelince gönderilir. Sol menünün altında eşitleme durumu görünür.
- **Sunucu kuralları** (`api/src/lib/rules.js`, `database.rules.json` ile aynı) şunları engeller: tüm verinin tek seferde silinmesi, **Tamamlandı** görevlerin silinmesi, listelerin silinmesi, "Oluşturan" bilgisinin veya görev numarasının değiştirilmesi, aynı numaranın iki göreve verilmesi, başkasının yüklediği ekin silinmesi, başkası adına zaman girişi yapılması, başkasının veya 30 günden eski girişlerin değiştirilmesi, 0,25 adımına uymayan ya da 24 saati aşan süreler ve hatalı biçimli kayıtlar. Birden çok yolu değiştiren istekler bütün olarak uygulanır ya da hiç uygulanmaz.

> Zaman girişlerinde `gorevNo`, `gorevAdi` ve `alan` görevin o anki kopyasıdır; görev sonradan değişse de rapor okunabilir kalır. Günlük 24 saat toplam sınırı uygulama tarafından denetlenir.

Veri yapısı (Firebase'deki ile aynı):

| Yol | İçerik |
|---|---|
| `/tasks/{id}` | `id, gorev, alan, sahip, durum, oncelik, ortam, tamamlanmaTarihi (YYYY-MM-DD), completedAt, createdAt, updatedAt, createdBy, no, aciklamaVar, ekSayisi` |
| `/lists/{alan\|sahip\|durum\|ortam}` | Değerler, her satırda bir değer olacak şekilde metin |
| `/users/{e-posta anahtarı}` | `ad, soyad, kullaniciAdi, email, sira, yonetici?, atanabilir?` – Ayarlar → Kullanıcılar (yöneticiler) veya `api/tools/users.js` ile düzenlenir (`atanabilir` varsayılan olarak `true`; `false` ise görevlerde sahip olarak seçilemez) |
| `/taskNumbers/{no}` | Numarayı alan görevin anahtarı. Yalnızca bir kez yazılabilir; numaraların benzersiz olmasını sağlar. |
| `/details/{id}` | `aciklama` (temizlenmiş HTML; resimler `data:image/…;base64` olarak gömülü – toplam en fazla 3.000.000, resimler hariç metin en fazla 100.000 karakter), `updatedAt`, `updatedBy` – yalnızca detay açılınca okunur |
| `/attachments/{id}/{dosyaId}` | `ad, boyut, tur, yukleyen, yuklenmeTarihi, parca` |
| `/files/{id}/{dosyaId}` | `yukleyen`, `p` – dosyanın 384 KB'lık parçaları (base64; Azure'da her parça ayrı blob) |
| `/timesheets/{girişId}` | `gorevId, kullanici, tarih (YYYY-MM-DD), gun, saat, not, gorevNo, gorevAdi, alan, createdAt, updatedAt` – yalnızca seçili dönem veya görev için sorgulanır |
| `/assignmentMails/{id}` | `sahip, at` – görev için en son atama maili gönderilen kişi (aynı atamaya ikinci mail gitmemesi için) |

> `oncelik` alanı yalnızca **Orta** dışındaki değerler için yazılır (`Yüksek`, `Düşük` veya boş = belirtilmemiş); alan yoksa öncelik **Orta** kabul edilir. `ortam` da yalnızca **N/A** dışındaki değerler için yazılır; alan yoksa ortam **N/A** kabul edilir. `createdBy` giriş özelliğinden önce oluşturulan görevlerde yoktur.

> `/users` anahtarı küçük harfe çevrilmiş e-postadır ve içindeki noktalar `%2E` olarak yazılır (ör. `murate@logosoft%2Ecom%2Etr`).

> Bu tarayıcıda daha önce yerel olarak girilmiş görevler varsa, ilk açılışta "ortak listeye aktarılsın mı?" diye sorulur.

### 💻 Yerel mod

`config.js` boşsa veriler yalnızca kullandığınız tarayıcının `localStorage` alanında saklanır (sunucuya gönderilmez, giriş yoktur). Farklı tarayıcıda görünmez ve tarayıcı verileri temizlenirse kaybolur; bu modda **Yedek Al (JSON)** ile düzenli yedek alın.

## Azure kurulumu

Tüm sunucu tarafı `api/` klasöründeki **Azure Functions** uygulamasıdır (Node.js). GitHub Pages yalnızca statik dosya sunar ve depo herkese açıktır; bu yüzden şifreler, anahtarlar ve kurallar sunucudadır.

```
GitHub Pages (index.html, app.js …)
   │  HTTPS, Authorization: Bearer <oturum token'ı>
   ▼
Azure Function App  task-manager-notify-wf3n2h
   ├─ /api/db/<yol>.json      Firebase REST ile uyumlu veri API'si (GET/PUT/PATCH/DELETE, sorgular) + kurallar
   ├─ /api/auth/*             giriş, oturum yenileme, şifre belirleme
   ├─ /api/login-notify       giriş bildirimi maili (kayıtlı oturumla uygulama açılışı)
   ├─ /api/assignment-notify  atama maili
   ├─ /api/comment-notify     yorum maili (etiketlenenler + görev sahibi)
   ├─ /api/reminders          kişisel görev hatırlatıcıları (listele / ekle / sil)
   ├─ /api/users              kullanıcı yönetimi (yalnızca yöneticiler: ekle / düzenle / sil)
   ├─ overdueDigest           her gün 10:00 (TR) gecikme maili
   ├─ taskReminders           her dakika, zamanı gelen hatırlatıcıların maili
   └─ dailyBackup             her gece 01:30 (UTC) yedek
   ▼
Depolama hesabı  taskmgrdatawf3n2h
   ├─ data/db.json            tüm veriler (ekler hariç) – eşzamanlı yazmalar ETag ile korunur
   ├─ data/auth.json          şifre özetleri (scrypt), oturum sürümleri, şifre belirleme bağlantıları
   ├─ data/jobs.json          gecikme maili kayıtları (kime hangi gün gönderildi)
   ├─ data/reminders.json     bekleyen hatırlatıcılar (gönderilince silinir)
   ├─ data/files/<görev>/<dosya>/<parça>   ek parçaları
   └─ backups/                günlük db/auth kopyaları (30 gün saklanır)
```

| Kaynak (`rg-MURAT`, abonelik 14K Azure Subscription 2026 -LG, West Europe) | |
|---|---|
| Function App | `task-manager-notify-wf3n2h` (Flex Consumption, Node 24) – uç nokta `https://task-manager-notify-wf3n2h.azurewebsites.net/api` |
| Veri depolama | `taskmgrdatawf3n2h` – silinen blob'lar ve kapsayıcılar **30 gün** geri alınabilir, sürüm geçmişi açık (eski sürümler 30 gün sonra silinir) |
| Çalışma zamanı depolama | `taskmgrnotifywf3n2h` (Functions'ın kendi depolaması) |

CORS yalnızca `https://muratelmastr.github.io` adresine izin verir. Maliyet bu hacimde fiilen sıfırdır (Functions ücretsiz kotası + birkaç MB depolama).

### Function App ayarları (Ortam değişkenleri)

| Ayar | Değer |
|---|---|
| `DATA_CONNECTION` | Veri depolama hesabının bağlantı dizesi. **Depoya yazılmaz.** |
| `JWT_SECRET` | Oturum token'larını imzalayan rastgele anahtar (değiştirilirse herkes yeniden giriş yapar). **Depoya yazılmaz.** |
| `APP_URL` | `https://muratelmastr.github.io/task-manager/` (mail bağlantıları) |
| `FIREBASE_API_KEY` | Geçiş dönemi: henüz Azure'a giriş yapmamış hesapların eski şifresini Firebase'e doğrulatmak için |
| `FIREBASE_DB_URL` | Geçiş dönemi: eski (Firebase) sürümü açık kalan tarayıcıların atama maili isteği için |
| `SMTP_USER` / `SMTP_PASS` | Mail gönderimi: Gmail adresi ve **uygulama şifresi**. **Şifre depoya yazılmaz.** |
| `SMTP_HOST` / `SMTP_PORT` | *(isteğe bağlı)* Varsayılan `smtp.gmail.com` / `465` |
| `ACS_CONNECTION_STRING` | *(isteğe bağlı)* Azure Communication Services; doluysa SMTP yerine kullanılır (`api/setup-acs.ps1`) |
| `RESEND_API_KEY` | *(isteğe bağlı)* ACS ve SMTP yoksa Resend kullanılır |
| `MAIL_FROM` | Gönderen, ör. `SkyTrack <mrtlms@gmail.com>` (SMTP hesabıyla aynı adres olmalı) |
| `MAIL_REDIRECT_TO` | *(isteğe bağlı)* Doluysa tüm mailler bu adrese gider ve konuda asıl alıcı yazar (test modu) |
| `LOGIN_NOTIFY_RULES` | *(isteğe bağlı)* Belirli kullanıcılar uygulamaya girdiğinde bilgilendirme maili gönderme kuralları, ör. `izlenen@ornek.com:alici@ornek.com` (**Depoya yazılmaz.**) |

Bir ayarı değiştirmek (ör. Gmail uygulama şifresi):

```powershell
az functionapp config appsettings set -g rg-MURAT -n task-manager-notify-wf3n2h --settings SMTP_PASS=<yeni uygulama şifresi>
```

### Ekip üyeleri

**Yöneticiler** (`/users/…/yonetici = true`) kullanıcıları uygulamadan yönetir: **Ayarlar → Kullanıcılar** panelinde **Kullanıcı ekle** ile e-posta, ad, soyad, kullanıcı adı, **Atama yapılabilir** (varsayılan işaretli; kaldırılırsa görevlerde Sahip listesinde görünmez) ve yöneticilik girilir; şifre için iki seçenekten biri seçilir:

- **Davet maili gönder:** Kullanıcıya şifresini belirleyeceği bir bağlantı gönderilir (7 gün geçerli, tek kullanımlık).
- **Şifreyi ben belirleyeceğim:** Yönetici ilk şifreyi girer ve kullanıcıya kendisi iletir.

Aynı panelde kullanıcı düzenlenebilir (ad, soyad, atama yapılabilirlik, yöneticilik; şifre aynen bırakılabilir, şifre belirleme maili gönderilebilir veya yeni şifre girilebilir – yeni şifre açık oturumları kapatır) ve silinebilir. E-posta ve kullanıcı adı görevlerde/kayıtlarda kullanıldığı için değiştirilemez; yönetici kendi hesabını silemez ve kendi yöneticiliğini kaldıramaz. Yönetici olmayanlar listeyi yalnızca görür. Uygulama `/api/users` uç noktasını kullanır (`/users` veri API'si üzerinden yazmaya kapalı kalır).

İlk yönetici ve toplu işler için araçlar yerel bilgisayarda, `api` klasöründe çalıştırılır (`npm install` sonrası). Bağlantı dizesi:

```powershell
$env:DATA_CONNECTION = az storage account show-connection-string -g rg-MURAT -n taskmgrdatawf3n2h --query connectionString -o tsv
node tools/users.js list
node tools/users.js set-admin --email murate@logosoft.com.tr          # yönetici yap (--off ile kaldır)
node tools/users.js set-assignable --email murate@logosoft.com.tr     # atama yapılabilir yap (--off ile kaldır)
node tools/users.js add --email ayse@logosoft.com.tr --ad Ayşe --soyad Yılmaz --kullanici Ayse [--yonetici] [--atama-yok]
node tools/users.js remove --email ayse@logosoft.com.tr
```

Araçla eklenen üye giriş ekranındaki **Şifremi unuttum** ile şifresini belirler (veya `NEW_PASSWORD` ortam değişkeniyle `node tools/users.js set-password --email …`). Listeden çıkarılan üyenin görevleri ve zaman girişleri korunur.

### Yedekleme ve geri yükleme

- **Otomatik:** Her gece `backups/db-YYYY-MM-DD.json` ve `auth-…json` alınır (30 gün). Ayrıca `db.json`'un her değişikliği 30 gün boyunca sürüm olarak saklanır; ekler silinse de 30 gün geri alınabilir (Azure portalı → depolama hesabı → **Kapsayıcılar → data** → blob → **Sürümler / Silinenleri göster**).
- **Tam dışa aktarım** (ekler dahil, Firebase ile uyumlu tek JSON): `node tools/export-azure.js --out yedek.json`
- **Bir yedeğe dönmek:** `db.json`'un istenen sürümünü portalda **Geçerli sürüm yap** ile geri alın veya `backups/` altındaki kopyayı `data/db.json` üzerine kopyalayın.

### Firebase'den aktarım (yapıldığı gibi)

1. Firebase konsolu → **Realtime Database → ⋮ → JSON'u dışa aktar**.
2. `node tools/import-firebase.js --export <dosya>.json` – tüm veriyi (ekler dahil) aktarır, ardından Azure'dan geri okuyup her koleksiyonun sayısını ve içerik özetini karşılaştırır (`SONUÇ: TAMAM`). Azure'da veri varsa durur.
3. Uygulama `config.js` → `apiUrl` ile Azure'a geçer; herkes bir kez yeniden giriş yapar (eski şifreyle).
4. Geçiş sırasında Firebase'de yapılan değişiklikler için yeniden dışa aktarıp `--mode merge` ile aktarın (eksik ve daha yeni kayıtları alır, hiçbir şeyi silmez).
5. Firebase 30 gün yedek olarak kalır: **Kurallar** sekmesine `database.rules.readonly.json` yapıştırılıp yayınlanınca salt okunur olur.

### Fonksiyonu güncellemek

```powershell
cd api
npm install --omit=dev
tar -a -c -f ..\api.zip host.json package.json src node_modules
az functionapp deployment source config-zip -g rg-MURAT -n task-manager-notify-wf3n2h --src ..\api.zip
```

### Geri dönüş (Firebase'e)

`config.js` dosyasını eski değerlerle değiştirin ve Firebase kurallarını tekrar `database.rules.json` yapın:

```js
window.TASK_MANAGER_CONFIG = {
  databaseUrl: 'https://task-manager-b3cea-default-rtdb.europe-west1.firebasedatabase.app',
  apiKey: 'AIzaSyBGMMyR2RQOhtW2KxZvnDTmoeBXx5_yqMY',
  notifyUrl: 'https://task-manager-notify-wf3n2h.azurewebsites.net/api/assignment-notify',
};
```

Azure'da geçişten sonra yapılan değişiklikleri taşımak için `node tools/export-azure.js` çıktısını Firebase konsolunda **JSON'u içe aktar** ile yükleyin.

### Mail servisleri

Mail üç servisten biriyle gönderilir: `ACS_CONNECTION_STRING` varsa **Azure Communication Services**, yoksa `SMTP_USER`/`SMTP_PASS` varsa **SMTP (Gmail – şu an)**, ikisi de yoksa **Resend**.

| | Gmail SMTP (şu an) | Azure Communication Services | Resend |
|---|---|---|---|
| Domain | Gerekmez – `mrtlms@gmail.com` adresinden gider | Gerekmez – Azure'un ücretsiz domaini (`DoNotReply@….azurecomm.net`) | Doğrulanmış domain gerekir |
| Sınır | Günde 500 mail | Dakikada 5, saatte 10 mail | Günde 100 mail |
| Önkoşul | Gmail'de 2 adımlı doğrulama + uygulama şifresi | Abonelikte `Microsoft.Communication` kaydı (abonelik yöneticisi), sonra `api/setup-acs.ps1` | DNS ile domain doğrulama |

Mail servisi geçici olarak reddederse (ör. saatlik sınır) uygulama atama ve yorum maillerini 1, 5, 10 ve 15'er dakika arayla (toplam yaklaşık 1,5 saat) yeniden dener. Yorum maillerinde kime gönderildiği `commentMails` altında tutulur; yeniden denemede yalnızca henüz mail almamış kişilere gönderilir.

### Gecikme maili

`overdueDigest` zamanlayıcısı **hafta içi (Pazartesi–Cuma) 07:00 UTC = 10:00 Türkiye saati** çalışır; Cumartesi ve Pazar mail gitmez. Hafta sonu dolan görevler Pazartesi maili ile gecikmiş olarak gelir.

- **Seçim:** Durumu `Tamamlandı` olmayan, Sahibi bir kullanıcı hesabına karşılık gelen ve tamamlanma tarihi **dün veya daha önce** (gecikmiş) ya da **bugün** olan görevler. Tarihi boş, sahibi boş veya listede olmayan görevler dahil edilmez. "Bugün" İstanbul saatine göre hesaplanır.
- **Mail:** Kişi başına tek mail; konu `Geciken görevleriniz: N görev · M görev bugün doluyor` (yalnızca bugün dolan varsa `Bugün dolan görevleriniz: M görev`). Görev bağlantıları `APP_URL?gorev=<No>` ile görevi açar.
- **Tekrar gönderim yok:** Gönderilen kişi `data/jobs.json`'a o günün tarihiyle yazılır; aynı gün ikinci çalıştırma (ör. yeniden deneme) aynı kişiye tekrar göndermez. Gönderimi başarısız olan kişi kaydedilmez, bir sonraki çalıştırmada yeniden denenir. `MAIL_REDIRECT_TO` doluysa tüm gecikme mailleri de o adrese gider.
- **Elle çalıştırma / önizleme** (`api` klasöründe, `DATA_CONNECTION` ayarlıyken). Elle gönderim günün kaydını değiştirmez; saat 10:00 gönderimi yine yapılır. Elle çalıştırma hafta sonu da çalışır.

```powershell
node tools/overdue.js --dry-run                        # bugün kime hangi görevler gidecek (göndermez)
$env:SMTP_USER='…'; $env:SMTP_PASS='…'; $env:MAIL_FROM='…'
node tools/overdue.js --to kisi@logosoft.com.tr        # yalnızca bu kişinin mailini şimdi gönderir
$env:MAIL_REDIRECT_TO='murate@logosoft.com.tr'         # (ek olarak) maili kişi yerine bu adrese gönderir – önizleme
```

### Hatırlatıcılar

Görev sağ tık menüsündeki **Hatırlatıcı Ekle** ile kurulan hatırlatıcılar `data/reminders.json`'da tutulur (`db.json`'dan ayrı; böylece dakikalık zamanlayıcı yalnızca bu küçük dosyayı okur). Uygulama `/api/reminders` uç noktasını kullanır: herkes yalnızca **kendi** hatırlatıcılarını görür, ekler ve siler.

- **Gönderim:** `taskReminders` zamanlayıcısı **her dakika** çalışır; zamanı gelen hatırlatıcının maili kurulan kişiye gider (hafta sonu dahil). Konu `Hatırlatma: #No Görev adı`; mailde not, görevin Alan, Sahip, Durum, Öncelik ve Tamamlanma Tarihi ile **Görevi aç** bağlantısı yer alır. Görev tamamlanmış olsa da mail gider (durum mailde yazar). `MAIL_REDIRECT_TO` doluysa bu mailler de o adrese gider.
- **Gösterim:** Uygulama kişinin bekleyen hatırlatıcılarını açılışta ve 30 saniyede bir (veri eşitlemesiyle aynı aralıkta) yükler; kart/satırdaki 🔔 simgesi zamanı gelen hatırlatıcı gönderilince kendiliğinden kalkar.
- **Sonrası:** Gönderilen hatırlatıcı silinir. Gönderim başarısız olursa 1, 5, 10, 15, 30 ve 60'ar dakika arayla yeniden denenir; 24 saat içinde gönderilemezse silinir. Görev veya kullanıcı silinmişse hatırlatıcı mail gönderilmeden silinir.
- **Sınırlar:** Zaman gelecekte ve en fazla 1 yıl sonrası olmalı; not en fazla 200 karakter; kişi başına en fazla 100 bekleyen hatırlatıcı. Saat tarayıcının saat dilimine göre seçilir, mailde İstanbul saatiyle yazılır.

### Giriş bildirimi

Belirli kullanıcılar SkyTrack uygulamasına her giriş yaptığında (e-posta/şifre girişi, şifre belirleme bağlantısıyla giriş veya kayıtlı oturumla uygulama açılışı; 30 saniyelik arka plan yenilemeleri hariç) belirlenen e-posta adreslerine bilgilendirme maili gönderilebilir. Kurallar yalnızca Azure Function App ortam değişkeninde (`LOGIN_NOTIFY_RULES`) tutulur; depoda veya tarayıcı kodunda yer almaz.

- **Biçim:** `izlenen@ornek.com:alici@ornek.com` (`:` yerine `=` de kabul edilir). Bir kullanıcı için birden fazla alıcı `,` ile, birden fazla kural `;` ile ayrılır: `u1@ornek.com:a@ornek.com,b@ornek.com;u2@ornek.com:a@ornek.com`.
- **Tanımlama:**

```powershell
az functionapp config appsettings set -g rg-MURAT -n task-manager-notify-wf3n2h --settings "LOGIN_NOTIFY_RULES=izlenen@ornek.com:alici@ornek.com"
```

- **Mail:** Konu `SkyTrack giriş bildirimi: Ad Soyad`; mailde kullanıcı adı, e-posta, İstanbul saatine göre tarih/saat ve giriş türü yer alır. Mail gönderimi başarısız olursa kullanıcının girişi engellenmez. `MAIL_REDIRECT_TO` doluysa bu mailler de o adrese yönlendirilir.

## Yerel kullanım

Depoyu indirip `index.html` dosyasını tarayıcıda açmanız yeterlidir. Excel'e aktarma için internet bağlantısı gerekir (SheetJS kütüphanesi CDN'den yüklenir).

## Dosyalar

| Dosya | Açıklama |
|---|---|
| `index.html` | Sayfa yapısı |
| `styles.css` | Görünüm (renkler `:root` değişkenlerinde; koyu tema `:root[data-theme="dark"]` altında) |
| `theme.js` | Açık/koyu tema seçimi (`<head>` içinde yüklenir; sayfa çizilmeden temayı uygular) |
| `assets/` | SkyTrack marka dosyaları: favicon seti, `site.webmanifest`, `logo/` altında yatay logo ve işaret (SVG) |
| `app.js` | Uygulama mantığı (veri, tablo, filtreler, ayarlar, içe/dışa aktarma, bulut eşitleme, giriş akışı) |
| `auth.js` | Giriş istemcisi (e-posta/şifre girişi, şifre belirleme, oturum yenileme): Azure API veya Firebase Authentication |
| `cloud.js` | Veri istemcisi (Firebase REST biçimi; Azure API veya Firebase Realtime Database) |
| `timesheet.js` | Aktiviteler: zaman girişleri, giriş penceresi ve raporlar |
| `report.js` | Görevler → Rapor: dönemlik kişi/alan bazında çalışılan, kapatılan ve devam eden görev özeti |
| `config.js` | Sunucu adresi (`apiUrl`); Firebase'e geri dönüş için `databaseUrl`/`apiKey`/`notifyUrl` |
| `api/` | Azure Functions sunucusu: veri API'si ve kuralları (`src/lib/rules.js`), giriş, atama maili, günlük yedek; `tools/` altında aktarım, dışa aktarım ve kullanıcı araçları; ACS kurulum betiği `setup-acs.ps1` |
| `database.rules.json` | Firebase kuralları (geri dönüş için; sunucu kurallarıyla aynı) |
| `database.rules.readonly.json` | Geçişten sonra Firebase'i salt okunur yapan kurallar |